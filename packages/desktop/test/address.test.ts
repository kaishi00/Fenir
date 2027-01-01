import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { find, leads, places, startOf, Untrusted } from "../src/address.ts"
import { openKept } from "../src/kept.ts"
import { folder } from "../../runner/test/helpers.ts"

test("what someone types becomes where to look", () => {
  assert.deepEqual(places(" fenir.local:8420 "), ["https://fenir.local:8420", "http://fenir.local:8420"])
  assert.deepEqual(places("localhost:8420"), ["https://localhost:8420", "http://localhost:8420"])
  assert.deepEqual(places("192.168.1.20:8420/chats"), ["https://192.168.1.20:8420", "http://192.168.1.20:8420"])
  assert.deepEqual(places("https://fenir.example/chat/1"), ["https://fenir.example"])
  for (const no of ["", "  ", "file:///etc/passwd", "javascript:alert(1)", "https://me:word@fenir.example", "a b"]) assert.deepEqual(places(no), [], no)
})

test("only a Fenir that says so is one", async () => {
  const asked: string[] = []
  const web = (answers: Record<string, () => Response>) => (async (u: string) => { asked.push(u); return answers[u]?.() ?? Promise.reject(new TypeError("fetch failed")) }) as unknown as typeof fetch
  const house = () => Response.json({ setUp: true }), page = () => new Response("<h1>Fenir</h1>")
  assert.equal(await find("home:1", web({ "http://home:1/v1/house": house, "http://home:1/": page })), "http://home:1")
  assert.deepEqual(asked, ["https://home:1/v1/house", "http://home:1/v1/house", "http://home:1/"])
  assert.equal(await find("home:1", web({ "https://home:1/v1/house": house, "https://home:1/": page, "http://home:1/v1/house": house })), "https://home:1")
  for (const other of [() => new Response("<h1>Router</h1>"), () => Response.json({}), () => Response.json(null), () => Response.json({ setUp: true }, { status: 500 })])
    assert.equal(await find("http://home", web({ "http://home/v1/house": other, "http://home/": page })), undefined)
  assert.equal(await find("http://home", web({ "http://home/v1/house": house, "http://home/": () => new Response("", { status: 404 }) })), undefined, "without its pages there is nothing to show")
  // A certificate that nobody vouches for is said, not stepped around.
  for (const e of [new Error("net::ERR_CERT_AUTHORITY_INVALID"), new TypeError("fetch failed", { cause: { code: "DEPTH_ZERO_SELF_SIGNED_CERT" } })])
    await assert.rejects(find("home", (async (u: string) => { if (u.startsWith("https:")) throw e; return house() }) as unknown as typeof fetch), Untrusted)
})

test("a link to a page of Fenir that was pasted opens that page", () => {
  assert.equal(startOf(" https://home/join#code ", "https://home"), "https://home/join#code")
  assert.equal(startOf("home:8420/join#code", "http://home:8420"), "http://home:8420/join#code")
  assert.equal(startOf("home:8420", "http://home:8420"), "http://home:8420/")
  assert.equal(startOf("https://elsewhere/x", "http://home:8420"), "http://home:8420")
})

test("only Fenir's own pages open in the app", () => {
  const at = "http://fenir.local:8420"
  assert.equal(leads(`${at}/chat/1`, at), "fenir")
  for (const out of ["https://fenir.local:8420/", "http://fenir.local/", "http://fenir.local.evil.example:8420/", "https://example.com", "mailto:ana@example.com"]) assert.equal(leads(out, at), "outside", out)
  for (const no of ["file:///etc/passwd", "javascript:alert(1)", "ms-settings:", "nothing"]) assert.equal(leads(no, at), "nowhere", no)
  assert.equal(leads(at, undefined), "outside")
})

test("what it keeps is there again, also after a file that was cut off", (t) => {
  const at = folder(t)
  openKept(at).set({ at: "http://home" })
  openKept(at).set({ told: true })
  assert.deepEqual(openKept(at).get(), { at: "http://home", told: true })
  fs.writeFileSync(path.join(at, "fenir.json"), "{\"at\"")
  assert.deepEqual(openKept(at).get(), {})
})

test("what can't be saved doesn't count", (t) => {
  const at = folder(t), k = openKept(at)
  k.set({ at: "http://home" })
  fs.mkdirSync(path.join(at, "fenir.json.new"))
  assert.throws(() => k.set({ at: "http://other" }))
  assert.deepEqual(k.get(), { at: "http://home" })
})

test("the app's own page has Fenir's colors", () => {
  const halves = (f: string, light: string) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8").split(light).map((css) => Object.fromEntries([...css.matchAll(/(--[\w-]+): (#\w+);/g)].map((m) => [m[1], m[2]])))
  const web = halves("../../web/src/look/colors.css", ':root[data-brightness="light"]'), own = halves("../src/first.css", "(prefers-color-scheme: light)")
  for (const i of [0, 1]) { assert.ok(Object.keys(own[i]!).length > 5); for (const [name, value] of Object.entries(own[i]!)) assert.equal(value, web[i]![name], name) }
})
