import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { folder, until } from "../../runner/test/helpers.ts"
import { announce, type Announced } from "../src/away/announce.ts"
import { binds, type Bind } from "../src/away/wire.ts"
import { app, type App, type Device } from "./app.ts"
import { phone } from "./phone.ts"

/** Relays that there aren't: it notes them, and is reached straight instead. `router`: whether what is open now may ask the router for a port. */
function relays() {
  const open: string[] = [], router: boolean[] = []
  const bind: Bind = async (o) => {
    const end = await binds({ ...o, relay: null, router: false })
    router.push(o.router)
    if (o.relay !== null) open.push(o.relay)
    return { ...end, close: async () => { await end.close(); if (o.relay !== null) open.splice(open.indexOf(o.relay), 1) } }
  }
  return { open, router, bind }
}
async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const s = await app(t, o), ana = s.person("Ana", "owner")
  await s.ok(ana, "PUT", "/v1/away", { way: "straight" })
  return { s, ana, to: () => where(s, ana) }
}
async function where(s: App, d: Device): Promise<{ key: string; at: string[] }> {
  let is: any
  await until("a way in", async () => { is = await s.ok(d, "GET", "/v1/away"); return is.at.length > 0 })
  // This computer's own address, which every one of them has.
  return { key: is.key, at: is.at.map((x: string) => x.replace(/^\d+\.\d+\.\d+\.\d+/, "127.0.0.1")).filter((x: string) => x.startsWith("127.")) }
}
const password = "a long password"
/** Gives them a password, which ends every device they had. */
async function joined(s: App, d: Device): Promise<void> { await s.people.join(s.people.reset(d.person), password, "Another one") }
const signIn = (name: string) => ({ name, password, device: `${name}'s phone`, keep: "secret" })

describe("from anywhere", { tags: ["away.reach"] }, () => {
  test("a phone signs in, writes and hears what is new", async (t) => {
    const { s, ana, to } = await home(t), at = await to()
    await joined(s, ana)
    const p = await phone(t, at), { body: me } = await p.call("POST", "/v1/sign-in", { body: signIn("Ana") })
    assert.equal(me.person, ana.person)
    const updates = await p.ask("GET", "/v1/updates", { secret: me.secret })
    let heard = ""
    updates.setEncoding("utf8").on("data", (x) => { heard += x }).on("error", () => {})
    const chat = randomUUID(), bot = (await p.call("GET", "/v1/bots", { secret: me.secret })).body.bots[0].id
    const long = "x".repeat(300_000)
    assert.equal((await p.call("POST", "/v1/chats", { secret: me.secret, body: { id: chat, bot, model: { account: "stand-in", model: "stand-in" } } })).status, 200)
    assert.equal((await p.call("POST", `/v1/chats/${chat}/messages`, { secret: me.secret, body: { id: randomUUID(), text: `say hello ${long}` } })).status, 200)
    await until("the update", () => heard.includes("say hello"))
    await until("the answer", async () => { const { messages } = (await p.call("GET", `/v1/chats/${chat}/messages`, { secret: me.secret })).body; return messages.at(-1).state === "done" && messages[0].text.length > long.length })
    // Many at once, over the one connection.
    const all = await Promise.all(Array.from({ length: 60 }, () => p.call("GET", "/v1/me", { secret: me.secret })))
    assert.ok(all.every((r) => r.status === 200 && r.body.person === ana.person))
    updates.destroy()
  })

  test("the server keeps its key, which isn't readable in its files", async (t) => {
    const { s, to } = await home(t), { key } = await to()
    const saved = s.server.db.prepare("SELECT value FROM settings WHERE name = 'away-key'").get()!.value as string
    assert.doesNotMatch(saved, /^[0-9a-f]{64}$|^[A-Za-z0-9+/]{43}=$/)
    await s.stop()
    await s.start()
    const again = await to()
    assert.equal(again.key, key)
    assert.equal((await (await phone(t, again)).call("GET", "/v1/house")).status, 200)
  })

  test("only the home reaches it until the owner chooses, and again once they turn it off", async (t) => {
    const r = relays(), s = await app(t, { away: { bind: r.bind } }), ana = s.person("Ana", "owner")
    const inside = await phone(t, await where(s, ana)), is = await s.ok(ana, "GET", "/v1/away")
    assert.deepEqual([is.way, is.up, r.open, r.router], [null, false, [], [false]])
    assert.equal((await inside.call("GET", "/v1/house")).status, 200)
    await s.ok(ana, "PUT", "/v1/away", { way: "relay", relay: "https://relay.example.org" })
    const p = await phone(t, await where(s, ana)), c = await p.connect()
    assert.deepEqual([r.open, r.router], [["https://relay.example.org/"], [false, true]])
    for (const next of [{ way: "home" }, { way: "address", address: "https://fenir.example.org" }]) {
      await s.ok(ana, "PUT", "/v1/away", next)
      await until("the relay to be left", () => r.open.length === 0)
      const now = await s.ok(ana, "GET", "/v1/away")
      assert.deepEqual([now.way, now.up, r.router.at(-1), now.key], [next.way, false, false, is.key])
    }
    await c.closed()
    assert.equal((await (await phone(t, await where(s, ana))).call("GET", "/v1/house")).status, 200)
  })

  test("without a way from outside, nobody from there gets in", async (t) => {
    const s = await app(t, { away: { near: () => false } }), ana = s.person("Ana", "owner"), p = await phone(t, await where(s, ana))
    await assert.rejects(p.connect())
    await s.ok(ana, "PUT", "/v1/away", { way: "straight" })
    await (await phone(t, await where(s, ana))).connect()
  })

  test("the home hears of it, also before anyone set it up", { tags: ["away.found"] }, async (t) => {
    const said: (Announced | "over")[] = []
    const s = await app(t, { away: { announce: (x) => { said.push(x); return () => { said.push("over") } } } })
    await until("the first word", () => said.length === 1)
    const first = said[0] as Announced
    assert.equal(first.fresh, true)
    const ana = await s.people.setUp(s.people.setUpCode()!, "Ana", password, "PC")
    await until("the next one", () => said.length === 3)
    assert.deepEqual(said.slice(1), ["over", { ...first, fresh: false }])
    const p = await phone(t, { key: first.key, at: [`127.0.0.1:${first.port}`] })
    assert.equal((await p.call("GET", "/v1/me", { secret: ana.secret })).status, 200)
    await s.stop()
    await until("the end", () => said.at(-1) === "over")
    await s.start()
  })

  test("another computer finds it by what it says", { tags: ["away.found"], skip: process.platform === "linux" ? false : "only tried on Linux" }, async (t) => {
    const key = "b".repeat(64), stop = announce({ key, port: 45871, fresh: true }, assert.fail), { Bonjour } = await import("bonjour-service"), looks = new Bonjour()
    t.after(() => { stop(); looks.destroy() })
    let found: any
    looks.find({ type: "fenir", protocol: "udp" }, (one) => { if (one.txt.key === key) found = one })
    await until("it", () => found)
    assert.deepEqual([found.port, found.txt.fresh, found.txt.name], [45871, "1", os.hostname().replace(/\.local$/, "")])
    // Apple's devices look for an address only at a name in .local.
    assert.match(found.host, /^[a-z0-9-]+\.local$/i)
    const mdns = (looks as any).server.mdns, has = new Promise<string[]>((r) => mdns.on("response", (said: any) => { const all = [...said.answers, ...said.additionals].filter((x) => x.type === "A" && x.name === found.host).map((x) => x.data); if (all.length) r(all) }))
    mdns.query({ questions: [{ name: found.host, type: "A" }] })
    assert.ok((await has).some((ip) => Object.values(os.networkInterfaces()).some((all) => all!.some((x) => x.address === ip))))
  })

  test("a server that is stopped is off the network's list at once, and one that a test starts never gets on it", { tags: ["away.found"], skip: process.platform === "linux" ? false : "only tried on Linux" }, async (t) => {
    const { Bonjour } = await import("bonjour-service"), looks = new Bonjour(), seen: string[] = [], list = looks.find({ type: "fenir", protocol: "udp" })
    t.after(() => looks.destroy())
    list.on("up", (one: any) => { seen.push(one.txt.key) })
    list.on("down", (one: any) => { seen.push(`${one.txt.key} left`) })
    const { NODE_TEST_CONTEXT: _, ...real } = process.env
    const start = async (env: NodeJS.ProcessEnv) => {
      const p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", folder(t), "--port", "0", "--no-downloads", "--no-runner"], { env, stdio: ["ignore", "pipe", "inherit"] })
      let out = ""
      p.stdout.on("data", (d) => { out += d })
      t.after(() => { p.kill("SIGKILL") })
      await until("the server", () => /Listening on \S+\s/.test(out))
      const house = `${/Listening on (\S+)/.exec(out)![1]}/v1/house`
      let key = ""
      await until("its key", async () => (key = (await (await fetch(house)).json()).key ?? ""))
      return { p, key }
    }
    const ours = await start(process.env), other = await start(real) // the test's comes first, so it would be there by then
    await until("the real one", () => seen.includes(other.key))
    assert.ok(!seen.includes(ours.key))
    other.p.kill("SIGTERM")
    await until("its leaving", () => seen.includes(`${other.key} left`))
  })

  test("only the owner chooses, and what can't be used is refused", async (t) => {
    const { s, ana } = await home(t), ben = s.person("Ben"), before = await s.ok(ana, "GET", "/v1/away")
    assert.equal((await s.call(ben, "PUT", "/v1/away", { way: "home" })).status, 409)
    for (const body of [{ way: "relay" }, { way: "relay", relay: "not one" }, { way: "relay", relay: "ftp://a.example.org" }, { way: "relay", relay: "https://a:b@example.org" }, { way: "address" }, { way: "address", address: "ftp://x" }, { way: "address", address: "https://fenir.example.org/under" }, { way: "fenir" }])
      assert.equal((await s.call(ana, "PUT", "/v1/away", body)).status, 409, JSON.stringify(body))
    assert.equal((await s.call(ana, "PUT", "/v1/away", { way: "other" })).status, 400)
    assert.deepEqual(await s.ok(ben, "GET", "/v1/away"), before)
  })

  test("the relay from before stays open until every phone knows the new one", async (t) => {
    const r = relays(), s = await app(t, { away: { bind: r.bind } }), ana = s.person("Ana", "owner"), ben = s.person("Ben")
    const [one, two] = ["https://one.example.org/", "https://two.example.org/"]
    await s.ok(ana, "PUT", "/v1/away", { way: "relay", relay: one })
    const phones = [await phone(t, await where(s, ana)), await phone(t, await where(s, ana))], of = [ana, ben]
    for (const [i, p] of phones.entries()) assert.equal((await p.call("GET", "/v1/away", { secret: of[i]!.secret })).body.relay, one)
    await s.ok(ana, "PUT", "/v1/away", { way: "relay", relay: two })
    assert.deepEqual(r.open.toSorted(), [one, two])
    assert.equal((await phones[0]!.call("GET", "/v1/away", { secret: ana.secret })).body.relay, two)
    // Ben's phone was off all the while, and the server started again.
    await s.stop()
    await s.start()
    await until("both", () => r.open.length === 2)
    phones[1] = await phone(t, await where(s, ana))
    s.server.db.prepare("UPDATE sessions SET phone = ? WHERE id = ?").run(phones[1].key, ben.session)
    assert.equal((await phones[1].call("GET", "/v1/away", { secret: ben.secret })).body.relay, two)
    await until("only the new one", () => r.open.join() === two)
  })

  test("the relay from before closes once nobody can look for it there any more", async (t) => {
    const r = relays(), s = await app(t, { away: { bind: r.bind } }), ana = s.person("Ana", "owner"), ben = s.person("Ben")
    const [one, two, three] = ["https://one.example.org/", "https://two.example.org/", "https://three.example.org/"]
    const use = (relay: string) => s.ok(ana, "PUT", "/v1/away", { way: "relay", relay })
    await use(one)
    const his = await phone(t, await where(s, ana))
    assert.equal((await his.call("GET", "/v1/away", { secret: ben.secret })).status, 200)
    await use(two)
    await s.ok(ana, "GET", "/v1/away")
    assert.deepEqual(r.open.toSorted(), [one, two])
    await s.ok(s.device(ben.person), "DELETE", `/v1/devices/${ben.session}`)
    await until("only the second", () => r.open.join() === two)
    // An invitation has the relay in it that there was when it was made.
    await s.ok(ana, "POST", "/v1/invites", { name: "Cleo", role: "member" })
    await use(three)
    await new Promise((f) => setTimeout(f, 700))
    assert.deepEqual(r.open.toSorted(), [three, two])
    s.server.db.prepare("UPDATE invites SET expires = ?").run(Date.now())
    await s.ok(ana, "GET", "/v1/away")
    await until("only the third", () => r.open.join() === three)
  })

  test("two choices at once happen one after the other, and each is answered with its own", async (t) => {
    const r = relays(), s = await app(t, { away: { bind: r.bind } }), ana = s.person("Ana", "owner"), all = ["https://one.example.org/", "https://two.example.org/", "https://three.example.org/"]
    const said = await Promise.all(all.map((relay) => s.ok(ana, "PUT", "/v1/away", { way: "relay", relay })))
    assert.deepEqual(said.map((x: any) => [x.relay, x.at.length > 0]), all.map((x) => [x, true]))
  })

  test("the port of the way that counts is the one that is kept", async (t) => {
    const r = relays(), s = await app(t, { away: { bind: r.bind } }), ana = s.person("Ana", "owner"), [one, two] = ["https://one.example.org/", "https://two.example.org/"]
    const use = async (relay: string) => { await s.ok(ana, "PUT", "/v1/away", { way: "relay", relay }); return (await where(s, ana)).at }
    await s.people.invite(ana.person, "Cleo", "member") // so that the one from before stays
    const first = await use(one)
    await use(two)
    assert.deepEqual(await use(one), first)
    // Iroh lets go of a port only when the program ends, so what it would have then is read here.
    assert.equal(`127.0.0.1:${JSON.parse(s.server.db.prepare("SELECT value FROM settings WHERE name = 'away'").get()!.value as string).port}`, first[0])
  })
})

describe("what goes wrong for a while", () => {
  test("what doesn't open is tried again, and so is saying that it is here", { tags: ["away.reach"] }, async (t) => {
    let opens = 0, says = 0
    const bind: Bind = (o) => (++opens < 3 ? Promise.reject(new Error("no network yet")) : binds(o))
    const s = await app(t, { away: { bind, againMs: 20, announce: (_, failed) => { if (++says < 3) setTimeout(() => failed(new Error("nor here")), 5); return () => {} } } }), ana = s.person("Ana", "owner")
    await until("the third try", async () => says === 3)
    assert.equal(opens, 3)
    assert.equal((await s.ok(ana, "GET", "/v1/away")).trouble, null)
  })

  test("whoever turns off the way they came by still hears that it worked", { tags: ["away.reach"] }, async (t) => {
    const { ana, to } = await home(t), p = await phone(t, await to())
    assert.deepEqual((({ status, body }) => [status, body.way])(await p.call("PUT", "/v1/away", { secret: ana.secret, body: { way: "address", address: "https://fenir.example.org" } })), [200, "address"])
    await p.connection!.closed()
  })

  test("also if another choice was made just before, and the next way takes long to open", { tags: ["away.reach"] }, async (t) => {
    let slow = false
    const r = relays(), bind: Bind = async (o) => { if (slow) await new Promise((f) => setTimeout(f, 1200)); return r.bind(o) }
    const s = await app(t, { away: { bind } }), ana = s.person("Ana", "owner")
    await where(s, ana)
    await s.ok(ana, "PUT", "/v1/away", { way: "relay", relay: "https://relay.example.org" }) // what was open before this goes half a second later
    const p = await phone(t, await where(s, ana))
    await p.connect()
    slow = true
    assert.deepEqual((({ status, body }) => [status, body.way])(await p.call("PUT", "/v1/away", { secret: ana.secret, body: { way: "address", address: "https://fenir.example.org" } })), [200, "address"])
    await until("the relay to be left", () => r.open.length === 0)
  })

  test("a phone that nobody signed in on has four requests at a time, and the others wait", { tags: ["away.keys"] }, async (t) => {
    const { to } = await home(t), p = await phone(t, await to()), c = await p.connect()
    const held = await Promise.all(Array.from({ length: 4 }, async () => { const s = await c.openBi(); await s.send.writeAll(Buffer.from("GET /v1/house HTTP/1.1\r\n")); return s }))
    let answered = false
    const fifth = p.call("GET", "/v1/house").then(() => { answered = true })
    await new Promise((f) => setTimeout(f, 300))
    assert.equal(answered, false)
    await held[0]!.send.reset(0n)
    await fifth
  })

  test("a request that doesn't get to its end ends, and others go on", async (t) => {
    const { to } = await home(t, { away: { headersMs: 400 } }), p = await phone(t, await to()), c = await p.connect()
    for (const start of ["GET /v1/house HTTP/1.1\r\nhost: fen", "POST /v1/sign-in HTTP/1.1\r\nhost: fenir\r\ncontent-length: 100\r\n\r\n{"]) {
      const s = await c.openBi()
      await s.send.writeAll(Buffer.from(start))
      await assert.rejects(s.recv.readToEnd(1000), /Reset/)
    }
    assert.equal((await p.call("GET", "/v1/house")).status, 200)
  })

  test("what says it on a Mac ends with Fenir, also when that is killed", { skip: process.platform === "win32" }, async (t) => {
    const file = path.join(folder(t), "pid"), at = new URL("../src/away/announce.ts", import.meta.url).href
    const fenir = spawn(process.execPath, ["--input-type=module", "-e", `import { withUs } from ${JSON.stringify(at)}; withUs("/bin/sh", ["-c", 'echo $$ > "$0"; exec sleep 600', ${JSON.stringify(file)}]); setInterval(() => {}, 1000)`])
    t.after(() => fenir.kill("SIGKILL"))
    const pid = () => Number(fs.existsSync(file) && fs.readFileSync(file, "utf8")), runs = () => { try { return process.kill(pid(), 0) } catch { return false } }
    await until("its start", () => pid() > 0)
    assert.ok(runs())
    fenir.kill("SIGKILL")
    await until("its end", () => !runs())
  })
})

describe("who gets in", { tags: ["away.keys", "household.isolation"] }, () => {
  test("a phone that nobody signed in on can only sign in, join or set up", async (t) => {
    const { s, ana, to } = await home(t), p = await phone(t, await to())
    assert.equal((await p.call("GET", "/v1/house")).body.setUp, false)
    assert.equal((await p.call("POST", "/v1/join/look", { body: { code: "made up" } })).status, 403)
    const { code } = await s.ok(ana, "POST", "/v1/runners/code"), runner = await s.call(undefined, "POST", "/v1/pair", { code, name: "PC", platform: "linux" })
    const another = (await s.ok(ana, "POST", "/v1/runners/code")).code
    for (const [method, at, secret, body] of [["GET", "/v1/me"], ["GET", "/v1/away"], ["GET", "/v1/updates"], ["GET", "/v1/me", "made-up"], ["GET", "/", undefined], ["GET", "/nowhere"],
      ["POST", "/v1/pair", undefined, { code: another, name: "Eve", platform: "linux" }], ["POST", "/v1/runner/sync", runner.body.secret, {}]] as const)
      assert.deepEqual(await p.call(method, at, { ...(secret ? { secret } : {}), body }), { status: 401, body: { error: "not signed in" } }, `${method} ${at}`)
  })

  test("a secret that was copied opens nothing from another phone", async (t) => {
    const { s, ana, to } = await home(t), ben = s.person("Ben"), at = await to()
    await joined(s, ana)
    const [hers, his] = [await phone(t, at), await phone(t, at)]
    const { body: me } = await hers.call("POST", "/v1/sign-in", { body: signIn("Ana") })
    assert.equal((await hers.call("GET", "/v1/me", { secret: me.secret })).status, 200)
    assert.equal((await his.call("GET", "/v1/me", { secret: ben.secret })).body.person, ben.person)
    for (const [method, at] of [["GET", "/v1/me"], ["GET", "/v1/updates"], ["GET", "/v1/chats"], ["DELETE", "/v1/sign-in"]] as const) assert.equal((await his.call(method, at, { secret: me.secret })).status, 401)
    // Nor by a cookie.
    assert.equal((await his.call("GET", "/v1/me", { headers: { cookie: `fenir=${me.secret}` } })).status, 401)
    assert.equal((await hers.call("GET", "/v1/me", { secret: me.secret })).status, 200)
  })

  test("a phone that signed in at an address of one's own goes on from anywhere, and is tied to its key from then on", async (t) => {
    const { s, ana, to } = await home(t), [hers, other] = [await phone(t, await to()), await phone(t, await to())]
    assert.equal((await hers.call("GET", "/v1/me", { secret: ana.secret })).body.person, ana.person)
    assert.equal((await other.call("GET", "/v1/me", { secret: ana.secret })).status, 401)
    assert.equal((await s.call(ana, "GET", "/v1/me")).status, 200)
    assert.ok(!JSON.stringify(await s.ok(ana, "GET", "/v1/devices")).includes(hers.key))
  })

  test("a phone that is signed out is cut off at once, and its key forgotten", async (t) => {
    const { s, ana, to } = await home(t), ben = s.person("Ben"), [hers, his] = [await phone(t, await to()), await phone(t, await to())]
    const updates = await hers.ask("GET", "/v1/updates", { secret: ana.secret })
    let over = false
    updates.on("error", () => { over = true }).on("close", () => { over = true }).resume()
    assert.equal((await his.call("GET", "/v1/me", { secret: ben.secret })).status, 200)
    const [first, second] = [hers.connection!, his.connection!], pc = s.device(ana.person)
    await s.ok(pc, "DELETE", `/v1/devices/${ana.session}`)
    assert.equal((await hers.call("GET", "/v1/me", { secret: ana.secret })).status, 401)
    await until("the end of the updates", () => over)
    await first.closed()
    assert.equal(second.closeReason(), null)
    assert.equal(s.server.db.prepare("SELECT 1 FROM sessions WHERE phone = ?").get(hers.key), undefined)
    // One that signs itself out still hears that it worked.
    assert.equal((await his.call("DELETE", "/v1/sign-in", { secret: ben.secret })).status, 200)
    await second.closed()
  })

  test("phones that nobody signed in on don't keep others out", async (t) => {
    const { ana, to } = await home(t, { away: { mostUnknown: 2 } }), at = await to(), hers = await phone(t, at)
    assert.equal((await hers.call("GET", "/v1/me", { secret: ana.secret })).status, 200)
    const strangers = []
    for (let i = 0; i < 4; i++) { const p = await phone(t, at); await p.call("GET", "/v1/house"); strangers.push(p.connection!) }
    await strangers[0]!.closed()
    await strangers[1]!.closed()
    assert.deepEqual([hers.connection!, strangers[2]!, strangers[3]!].map((c) => c.closeReason()), [null, null, null])
    assert.equal((await hers.call("GET", "/v1/me", { secret: ana.secret })).status, 200)
  })
})
