// The browsers in a process of their own, as they run inside a person's limits.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { PassThrough } from "node:stream"
import { describe, test, type TestContext } from "node:test"
import { joinBrowsers, NoBrowser, type Picture } from "../src/index.ts"
import { readLines } from "../src/lines.ts"
import { linux, person, ref, until } from "./rig.ts"

async function apart(t: TestContext, pages: Parameters<typeof person>[1], check: () => Promise<string | undefined> = async () => undefined) {
  const p = await person(t, pages)
  const ways = path.join(p.dir, "ways") // one for each bot
  fs.mkdirSync(ways)
  for (const bot of ["nova", "atlas"]) fs.symlinkSync(p.filter.at, path.join(ways, bot))
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "../src/main.ts"), p.dir, ways], { stdio: ["pipe", "pipe", "inherit"] })
  const gone = once(child, "exit"), b = joinBrowsers(child.stdin, child.stdout, check)
  t.after(async () => { b.close(); await gone })
  return { ...p, child, gone, b }
}

describe("browsers in their own process", { skip: !linux, concurrency: 3, timeout: 120_000 }, () => {
  test("a bot acts, a person watches, takes over and gives it back", { tags: ["browser.use", "browser.takeover"] }, async (t) => {
    const { b, web } = await apart(t, { "/": `<title>One</title><label>Name <input id=n></label><a href="/bought">Buy ☕</a>` })
    const first = await b.act("nova", "c1", { do: "open", address: "http://site.test/" }), { number: page, text } = first.page!
    assert.match(text, /Buy ☕/)
    const seen: Picture[] = [], stop = new AbortController()
    const watching = b.watch("nova", "c1", (p) => { seen.push(p) }, stop.signal)
    await until("a picture", () => seen.some((p) => p.jpeg?.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))))
    await b.takeOver("nova", "c1")
    assert.equal(await b.turn("nova", "c1"), "person")
    const waiting = b.act("nova", "c1", { do: "click", ref: ref(text, /Buy/), page })
    await until("the turn in a picture", () => seen.at(-1)?.turn === "person")
    assert.equal(await b.input("nova", "c1", { do: "key", key: "Tab" }), true)
    assert.equal(await b.input("nova", "c1", { do: "text", text: "hunter-2-secret" }), true)
    await b.handBack("nova", "c1")
    const after = await waiting
    assert.equal(after.done, "no")
    assert.ok(after.page!.number > page)
    assert.ok(!JSON.stringify(after).includes("hunter-2"))
    assert.ok(!web.seen.includes("/bought"))
    stop.abort()
    await watching
    assert.deepEqual(await b.running(), ["nova"])
  })

  test("it is asked before a start whether people are kept apart, and a no means no browser", { tags: ["browser.box"] }, async (t) => {
    const { b, web } = await apart(t, { "/": "x" }, async () => "The household's limits are missing.")
    await assert.rejects(b.act("nova", "c1", { do: "open", address: "http://site.test/" }), (e) => e instanceof NoBrowser && /limits are missing/.test(e.message))
    const failing = await apart(t, { "/": "x" }, async () => { throw new Error("broken") })
    await assert.rejects(failing.b.act("nova", "c1", { do: "open", address: "http://site.test/" }), NoBrowser)
    assert.deepEqual([web.seen, failing.web.seen], [[], []])
  })

  test("an action whose process was killed is unknown, and later ones are refused", { tags: ["browser.use"] }, async (t) => {
    const { b, web, child } = await apart(t, (q, r) => { if (q.url === "/") r.end("x") })
    await b.act("nova", "c1", { do: "open", address: "http://site.test/" }).then((d) => assert.equal(d.done, "yes"))
    const page = (await b.act("nova", "c1", { do: "read" })).page!.number
    const slow = b.act("nova", "c1", { do: "open", address: "http://site.test/slow", page })
    await until("the request", () => web.seen.includes("/slow"))
    const input = b.takeOver("nova", "c1")
    child.kill("SIGKILL")
    assert.equal((await slow).done, "unknown")
    await assert.rejects(input, (e) => !(e instanceof NoBrowser), "what a person did isn't known either")
    await b.ended
    await assert.rejects(b.act("nova", "c1", { do: "read" }), NoBrowser)
    await assert.rejects(b.takeOver("nova", "c1"), NoBrowser)
  })

  test("it gives up on what is stopped, and ends with its input", { tags: ["browser.use"] }, async (t) => {
    const { b, web, gone } = await apart(t, () => {}), stop = new AbortController()
    const slow = b.act("nova", "c1", { do: "open", address: "http://site.test/slow" }, stop.signal)
    await until("the request", () => web.seen.includes("/slow"))
    stop.abort()
    assert.equal((await slow).done, "unknown")
    b.close()
    assert.deepEqual(await gone, [0, null])
  })
})

test("what isn't JSON ends the connection", async () => {
  const to = new PassThrough(), from = new PassThrough(), b = joinBrowsers(to, from, async () => undefined), waiting = b.running()
  from.write("{nonsense\n")
  await assert.rejects(waiting, /ended/)
  await b.ended
  await assert.rejects(b.running(), NoBrowser)
})

test("a line that never ends is given up, also when it comes in small parts", async () => {
  const from = new PassThrough(), got: unknown[] = [], ended = Promise.withResolvers<void>()
  readLines(from, (x) => got.push(x), ended.resolve, 10)
  for (const part of ["[1]\n", "[2, ", "3]\n", '"1234', "5678", '90"\n', "[4]\n"]) from.write(part)
  await ended.promise
  assert.deepEqual(got, [[1], [2, 3]])
})

test("an answer in pieces is put together, letters cut in half too", async () => {
  const to = new PassThrough(), from = new PassThrough(), b = joinBrowsers(to, from, async () => undefined), waiting = b.running()
  const line = Buffer.from(`{"n":1,"result":["é☕"]}\n`)
  for (const byte of line) from.write(Buffer.from([byte]))
  assert.deepEqual(await waiting, ["é☕"])
})
