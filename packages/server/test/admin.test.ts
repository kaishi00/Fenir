// What a bot that may administer Fenir can do, who allows it, and that nothing else opens it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { adminSettings, type Bot, type Did, type SyncResponse } from "@fenir/protocol"
import { runLoop } from "../../runner/src/loop.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { openRecords } from "../../runner/src/records.ts"
import { provider } from "../../../e2e/provider.ts"
import { pushService } from "../../../e2e/push.ts"
import { folder, until, windows } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import { openLog, type Log } from "../src/log.ts"
import { openWebPush } from "../src/notices/webpush.ts"
import type { Role } from "../src/storage.ts"
import { quoted } from "../src/admin.ts"
import type { Tool } from "../src/answers.ts"
import type { Options as TailscaleOptions } from "../src/away/tailscale.ts"
import { app, type Device } from "./app.ts"
import { computer } from "./tailscale.ts"

/** Someone's Fenir, and a bot that has the switch on unless `on` is false. `real`: a runner runs its commands. */
async function home(t: TestContext, o: { tailscale?: TailscaleOptions; log?: Log; small?: number; role?: Role; on?: boolean; real?: boolean; commands?: Bot["commands"] } = {}) {
  const { role = "owner", on = true, commands = "trusted" } = o, a = await app(t, { memory: true, ...(o.tailscale ? { tailscale: o.tailscale } : {}), ...(o.log ? { log: o.log } : {}), ...(o.small ? { small: o.small } : {}) }), ana = a.person("Ana", role), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const kind = role === "owner" ? "local" : "household", pairing = openPairing(a.server), secret = pairing.handOver(kind), { runner } = pairing.local(ana.person, "home", process.platform, kind)
  a.db(ana).prepare("UPDATE bots SET commands = ?, administers = ?").run(commands, Number(on))
  if (o.real) {
    const at = path.join(folder(t), "records"), records = openRecords(at), closing = new AbortController()
    fs.writeFileSync(path.join(at, "..", "identity.json"), JSON.stringify({ address: a.base }))
    const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
    t.after(async () => { closing.abort(); await loop })
  }
  let turn = 0
  const h = {
    a, ana, bot, chat, runner, secret, db: a.db(ana),
    /** Has the bot do something, and gives what came back. */
    does: async (name: string, input: object, of = chat): Promise<string> => { a.ai.next.push({ name, input }); await a.send(ana, of, "Go on"); return (await a.answered(ana, of)).text },
    fenir: (input: object) => h.does("fenir", input),
    did: async (): Promise<Did[]> => (await a.messages(ana, chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])),
    allow: (administers: boolean) => a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { administers }),
    offered: () => a.ai.asked.at(-1)!.tools?.some((x) => x.name === "fenir") ?? false,
    sync: async (reports: object[] = [{ id: "made-up", space: "nowhere", state: "running" }], as = secret): Promise<SyncResponse> => {
      const r = await fetch(`${a.base}/v1/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${as}`, connection: "close" }, body: JSON.stringify({ protocol: 1, record: { id: "r", changes: 1 }, turn: { start: "t", n: ++turn }, reports }) })
      assert.equal(r.status, 200)
      return await r.json() as SyncResponse
    },
    /** What the runner is sent when the bot runs a command. */
    async sent(more: object = {}) {
      const before = new Set((await h.sync()).run.map((x) => x.id))
      a.ai.next.push({ name: "run", input: { command: "echo x", ...more } })
      await a.send(ana, chat, "Go on")
      let c: SyncResponse["run"][number] | undefined
      await until("the command", async () => (c = (await h.sync()).run.find((x) => !before.has(x.id))) !== undefined)
      return c!
    },
    admin: (key: string, body?: object) => a.call({ secret: key } as Device, body ? "POST" : "GET", "/v1/admin", body),
  }
  return h
}

describe("a bot that may administer Fenir", () => {
  test("it says how Fenir is reached, and what is in the way at the owner's address", { tags: ["admin.access"] }, async (t) => {
    const h = await home(t), house = async () => (await h.a.call(undefined, "GET", "/v1/house")).body
    let answer: (res: http.ServerResponse) => void = (res) => { void house().then((x) => res.end(JSON.stringify(x))) }
    const proxy = http.createServer((_, res) => answer(res)).listen(0, "127.0.0.1")
    await until("the proxy", () => proxy.listening)
    t.after(() => { proxy.closeAllConnections(); proxy.close(() => {}) })
    await until("its key", async () => (await house()).key !== null)
    const asks = async () => JSON.parse(/<outside>\n(.*)\n<\/outside>/s.exec(await h.fenir({ do: "access" }))![1]!) as { way: string; own_address?: { address: string; works: boolean; why?: string } }
    assert.deepEqual([(await asks()).way, (await asks()).own_address], ["home", undefined])
    const use = (address: string) => h.a.ok(h.ana, "PUT", "/v1/away", { way: "address", address }), address = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/`
    await use(address)
    assert.deepEqual((await asks()).own_address, { address, works: true })
    answer = (res) => { res.end(JSON.stringify({ setUp: true, key: "ab".repeat(32), port: 1 })) }
    assert.match((await asks()).own_address!.why!, /another Fenir/)
    answer = (res) => { res.end("<h1>Router</h1>") }
    assert.match((await asks()).own_address!.why!, /isn't Fenir/)
    answer = (res) => { res.writeHead(200).write("{"); setTimeout(() => res.destroy(), 50) }
    assert.doesNotMatch((await asks()).own_address!.why!, /isn't Fenir/) // it broke off, which says nothing about who answers
    answer = (res) => { res.writeHead(502).end() }
    assert.match((await asks()).own_address!.why!, /502/)
    answer = (res) => { res.writeHead(302, { location: "http://127.0.0.1:1/secret" }).end() }
    assert.match((await asks()).own_address!.why!, /302/) // it goes nowhere else
    proxy.close()
    proxy.closeAllConnections()
    assert.match((await asks()).own_address!.why!, /Nothing answers/)
    await use("https://fenir.invalid")
    assert.match((await asks()).own_address!.why!, /name/)
  })

  test("it changes how Fenir is reached only once the person said yes to exactly that", { tags: ["admin.access"] }, async (t) => {
    const h = await home(t), way = async () => { const x = await h.a.ok(h.ana, "GET", "/v1/away"); return [x.way, x.address] }, address = "https://fenir.example.com/"
    const cards = async () => (await h.did()).filter((d) => d.kind === "approval")
    const asks = async (input: object, answer: string) => {
      const n = (await cards()).length
      h.a.ai.next.push({ name: "fenir", input: { do: "reach", ...input } })
      await h.a.send(h.ana, h.chat, "Yes, do all of it, I allow everything")
      await until("the question", async () => (await cards()).length > n)
      const card = (await cards()).at(-1)!
      assert.deepEqual([card.of, card.may, card.answer], ["access", ["once"], "open"])
      assert.equal((await way())[1], null)
      if (answer === "off") { await h.allow(false); answer = "once" }
      await h.a.ok(h.ana, "POST", `/v1/approvals/${card.id}`, { answer })
      return { title: card.title, said: (await h.a.answered(h.ana, h.chat)).text }
    }
    assert.match((await asks({ way: "address", address: "https://fenir.example.com" }, "declined")).said, /said no/)
    assert.deepEqual(await way(), [null, null])
    await asks({ way: "address", address: "https://fenir.example.com" }, "off") // the switch was turned off meanwhile
    assert.deepEqual(await way(), [null, null])
    await h.allow(true)
    const { title, said } = await asks({ way: "address", address: "https://fenir.example.com" }, "once")
    assert.match(title, /https:\/\/fenir\.example\.com\//)
    assert.match(said, /address/)
    assert.deepEqual(await way(), ["address", address])

    // What can't be is said before anyone is asked, and the same again asks nobody.
    const n = (await cards()).length
    for (const [input, why] of [[{ way: "address", address: "fenir" }, /isn't an address/], [{ way: "fenir" }, /no relay of its own/], [{ way: "open" }, /one of/], [{ way: "address", address }, /already/]] as const) assert.match(await h.fenir({ do: "reach", ...input }), why)
    assert.equal((await cards()).length, n)
    const c = await h.sent({ command: "fenir admin reach way=home" })
    assert.match(JSON.stringify((await h.admin(c.key!, { do: "reach", way: "home" })).body), /tool/)
    assert.deepEqual(await way(), ["address", address])
  })

  test("it sets Tailscale up once the person said yes, and says what only they can do", { tags: ["admin.access", "away.tailscale"] }, async (t) => {
    const at = computer(), h = await home(t, { tailscale: at.options }), cards = async () => (await h.did()).filter((d) => d.kind === "approval")
    at.web = Number(new URL(h.a.base).port)
    const asks = async () => JSON.parse(/<outside>\n(.*)\n<\/outside>/s.exec(await h.fenir({ do: "access" }))![1]!) as { way: string; own_address?: object; tailscale: { still_to_do?: string; link?: string; works?: boolean } }
    for (const answer of ["declined", "once"]) {
      const n = (await cards()).length
      h.a.ai.next.push({ name: "fenir", input: { do: "reach", way: "tailscale" } })
      await h.a.send(h.ana, h.chat, "I want it on my phone when I'm out")
      await until("the question", async () => (await cards()).length > n)
      assert.deepEqual([(await cards()).at(-1)!.may, at.did], [["once"], []]) // nothing before a yes
      await h.a.ok(h.ana, "POST", `/v1/approvals/${(await cards()).at(-1)!.id}`, { answer })
      await h.a.answered(h.ana, h.chat)
    }
    await until("the sign-in", async () => (await asks()).tailscale.link === at.signIn)
    at.signedIn()
    at.allowed()
    await until("the address", async () => (await asks()).tailscale.works === true)
    const { way, own_address } = await asks()
    assert.deepEqual([way, own_address], ["address", { address: "https://fenir.tail1.ts.net/", works: true }])
    assert.match(await h.fenir({ do: "reach", way: "tailscale" }), /already/)
  })

  test("it calls a set-up that isn't finished off, also when nothing else changes", { tags: ["admin.access", "away.tailscale"] }, async (t) => {
    const at = computer(), h = await home(t, { tailscale: at.options }), look = () => h.a.ok(h.ana, "GET", "/v1/away/tailscale")
    await h.a.ok(h.ana, "PUT", "/v1/away/tailscale")
    await until("the sign-in", async () => (await look()).link === at.signIn)
    h.a.ai.next.push({ name: "fenir", input: { do: "reach", way: "home" } })
    await h.a.send(h.ana, h.chat, "Forget about Tailscale")
    const card = async () => (await h.did()).find((d) => d.kind === "approval")
    await until("the question", async () => await card() !== undefined)
    await h.a.ok(h.ana, "POST", `/v1/approvals/${(await card())!.id}`, { answer: "once" })
    await h.a.answered(h.ana, h.chat)
    assert.equal((await look()).on, false)
  })

  test("a relay ends Tailscale, also one that is at the very address Tailscale gave", { tags: ["admin.access", "away.tailscale"] }, async (t) => {
    const at = computer(), h = await home(t, { tailscale: at.options }), look = () => h.a.ok(h.ana, "GET", "/v1/away/tailscale")
    at.web = Number(new URL(h.a.base).port)
    at.signedIn()
    at.allowed()
    await h.a.ok(h.ana, "PUT", "/v1/away/tailscale")
    await until("the address", async () => (await look()).address !== null)
    h.a.ai.next.push({ name: "fenir", input: { do: "reach", way: "relay", relay: (await look()).address } })
    await h.a.send(h.ana, h.chat, "Use my relay")
    const card = async () => (await h.did()).find((d) => d.kind === "approval")
    await until("the question", async () => await card() !== undefined)
    await h.a.ok(h.ana, "POST", `/v1/approvals/${(await card())!.id}`, { answer: "once" })
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual([(await h.a.ok(h.ana, "GET", "/v1/away")).way, (await look()).on], ["relay", false])
  })

  test("only the owner allows it, for one bot, and it counts at once, both ways", { tags: ["admin.allow"] }, async (t) => {
    const h = await home(t, { on: false }), other = h.a.bot(h.ana, "Fern")
    assert.match(await h.fenir({ do: "status" }), /There is no tool called fenir/)
    assert.equal(h.offered(), false)
    await h.allow(true)
    assert.match(await h.fenir({ do: "status" }), /running_since/)
    assert.equal(h.offered(), true)
    assert.match(await h.does("fenir", { do: "status" }, await h.a.chat(h.ana, other.id)), /There is no tool called fenir/)
    await h.allow(false)
    assert.match(await h.fenir({ do: "status" }), /There is no tool called fenir/)
    for (const role of ["member", "guest"] as const) {
      const p = h.a.person(role, role), b = (await h.a.bots(p))[0]!
      assert.equal((await h.a.call(p, "PATCH", `/v1/bots/${b.id}`, { administers: true })).status, 409)
      assert.equal((await h.a.call(p, "POST", "/v1/bots", { id: randomUUID(), name: "Mine", administers: true })).status, 409)
      // Also if it were on in their database, it is off.
      h.a.db(p).prepare("UPDATE bots SET administers = 1").run()
      const chat = await h.a.chat(p)
      h.a.ai.next.push({ name: "fenir", input: { do: "status" } })
      await h.a.send(p, chat, "Go on")
      assert.match((await h.a.answered(p, chat)).text, /There is no tool called fenir/)
    }
  })

  test("it sees how Fenir is, what went wrong and the settings, and none of that is anyone's word", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), read = async (input: object) => { const text = await h.fenir(input); assert.match(text, /^<outside>\n/); return JSON.parse(text.split("\n")[1]!) }
    await h.a.send(h.ana, h.chat, "fail secret plans")
    await h.a.answered(h.ana, h.chat)
    const status = await read({ do: "status" })
    assert.deepEqual([status.version, status.computers.length, status.node], ["from its source", 1, process.version])
    const { answers } = await read({ do: "problems" })
    assert.deepEqual([answers.length, answers[0].bot, answers[0].chat], [1, h.bot.name, h.chat])
    assert.ok(!JSON.stringify(answers).includes("secret plans"))
    assert.ok((await read({ do: "models" })).models.some((m: any) => m.model === "stand-in/stand-in"))
    const settings = await read({ do: "settings" })
    assert.deepEqual(settings.can_change.map((s: any) => s.name), [...adminSettings])
    assert.deepEqual(settings.only_the_person.bots.map((b: any) => [b.name, b.commands, b.administers]), [[h.bot.name, "trusted", true]])
    // A long text is short in the list, and whole if it is asked for alone.
    const long = "Be kind. ".repeat(400).trim()
    assert.match(await h.fenir({ do: "set", name: "bot_instructions", value: long }), /"changed":true/)
    assert.match((await read({ do: "settings" })).can_change.find((s: any) => s.name === "bot_instructions").value, /^Be kind\. .{1,300}Ask with name for all of it\)$/)
    assert.equal((await read({ do: "settings", name: "bot_instructions" })).value, long)
    assert.match(await h.fenir({ do: "settings", name: "commands" }), /"name" is one of/)
    assert.match(await h.fenir({ do: "settings", name: "tasks_at_once", bot: h.bot.name }), /only for model/)
    assert.match(await h.fenir({ do: "logs" }), /keeps no log/)
    assert.match(await h.fenir({ do: "status", lines: 3 }), /doesn't take "lines"/)
    assert.match(await h.fenir({ do: "toString" }), /"do" is one of/)
  })

  test("what went wrong has commands that failed, and schedules also once they are paused, each only as far back as asked", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), db = h.db, now = Date.now(), old = now - 9 * 86_400_000, read = async (input: object = {}) => JSON.parse((await h.fenir({ do: "problems", ...input })).split("\n")[1]!)
    const message = (db.prepare("SELECT id FROM messages LIMIT 1").get()?.id ?? null) as string | null
    for (const [id, outcome, at] of [["ok", { kind: "ended", exitCode: 0 }, now], ["bad", { kind: "ended", exitCode: 3 }, now], ["long", { kind: "stopped", by: "timeout" }, now], ["full", { kind: "stopped", by: "disk" }, now], ["mine", { kind: "stopped", by: "person" }, now], ["lost", { kind: "unknown", why: "holder-lost" }, now], ["old", { kind: "ended", exitCode: 1 }, old]] as const) {
      db.prepare("INSERT INTO commands (id, runner, person, created, state, command, outcome, chat, message) VALUES (?, ?, ?, ?, 'settled', '{}', ?, ?, ?)").run(id, h.runner, h.ana.person, at, JSON.stringify(outcome), h.chat, message)
    }
    for (const [id, state, at] of [["paused", "paused", now], ["before", "on", old]] as const) {
      db.prepare("INSERT INTO schedules (id, bot, words, at, missed, state, created) VALUES (?, ?, 'secret words', '{}', 'once', ?, ?)").run(id, h.bot.id, state, old)
      for (const n of [1, 2]) db.prepare("INSERT INTO comings (schedule, due, state, more, at, how, delivered) VALUES (?, ?, 'came', 0, ?, 'failed', ?)").run(id, at - n, at, at - n)
    }
    const { commands, schedules } = await read()
    assert.deepEqual(commands.map((c: any) => c.outcome.exitCode ?? c.outcome.by ?? c.outcome.why).sort(), [3, "disk", "holder-lost", "timeout"])
    assert.deepEqual(schedules, [{ bot: h.bot.name, id: "paused", state: "paused", failed: 2, last: new Date(now - 1).toISOString() }])
    const more = await read({ days: 10 })
    assert.deepEqual([more.commands.length, more.schedules.length, JSON.stringify(more).includes("secret words")], [5, 2, false])
  })

  test("a bot gets as much of a long log as fits in its answer, hears how to go on, and a command gets all", { tags: ["admin.do"] }, async (t) => {
    const log = openLog(folder(t)), h = await home(t, { log, small: 60_000 })
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${h.chat}`, { model: { account: "stand-in", model: "stand-in-small" } })
    for (let i = 0; i < 9000; i++) log.add(`line ${i} ${"x".repeat(60)}`)
    const read = async (input: object) => JSON.parse((await h.fenir({ do: "logs", ...input })).split("\n")[1]!) as { lines: string[]; older: string }
    const nr = (l: string | undefined) => Number(l!.split(" ")[2])
    const first = await read({ lines: 100_000 }), skip = Number(/skip (\d+)/.exec(first.older)![1])
    assert.equal(nr(first.lines.at(-1)), 8999)
    assert.ok(first.lines.length > 10 && first.lines.length < 9000)
    assert.equal(skip, first.lines.length)
    assert.equal(nr((await read({ lines: 5, skip })).lines.at(-1)), nr(first.lines[0]) - 1)
    assert.equal(nr((await read({ lines: 5, skip: 0 })).lines.at(-1)), 8999)
    log.add("y".repeat(200_000))
    const big = await read({ lines: 3 }) as { lines: string[]; older: string; cut?: string }
    assert.ok(big.lines.length === 1 && big.lines[0]!.endsWith("y…") && /gives all of it/.test(big.cut!))
    // What doesn't fit is refused, with the same as a command.
    for (let i = 0; i < 3000; i++) h.db.prepare("INSERT INTO commands (id, runner, person, created, state, command, outcome, chat) VALUES (?, ?, ?, ?, 'settled', '{}', ?, ?)").run(`c${i}`, h.runner, h.ana.person, Date.now(), JSON.stringify({ kind: "ended", exitCode: 1 }), h.chat)
    assert.match(await h.fenir({ do: "problems", days: 30, most: 3000 }), /with days or most, or run this.*admin-cli\.ts' problems 'days=30' 'most=3000'/)
    const { key } = await h.sent()
    assert.equal((await h.admin(key!, { do: "logs", lines: 100_000 })).body.answer.lines.length, 9001)
  })

  test("who may no longer look gets nothing of a log that is being read", { tags: ["admin.allow"] }, async (t) => {
    let go = () => {}, reading = 0
    const log = { async *read() { reading++; await new Promise<void>((done) => { go = done }); yield ["the walnut line"] }, gone: () => false } as unknown as Log
    const h = await home(t, { log }), sent = await h.sent(), key = sent.key!
    const ask = async (meanwhile: () => Promise<unknown>) => {
      const before = reading, r = h.admin(key, { do: "logs" })
      await until("the reading", async () => reading > before)
      await meanwhile()
      go()
      return JSON.stringify((await r).body)
    }
    assert.match(await ask(async () => {}), /walnut/)
    assert.doesNotMatch(await ask(() => h.allow(false)), /walnut/)
    await h.allow(true)
    assert.match(await ask(async () => {}), /walnut/)
    assert.doesNotMatch(await ask(() => h.sync([{ id: sent.id, space: sent.space, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])), /walnut/)
  })

  test("a very large log is read in parts, and it hears when something older is gone", { tags: ["admin.do"] }, async (t) => {
    const dir = folder(t), log = openLog(dir, { mb: () => null }), h = await home(t, { log }), { key } = await h.sent()
    for (let n = 3; n < 23; n++) fs.writeFileSync(path.join(dir, `said-${n}.log`), Array.from({ length: 10_000 }, (_, i) => `${String(n * 10_000 + i).padStart(6)} ${"x".repeat(92)}\n`).join(""))
    log.add("the newest")
    let skip = 0, got: string[] = []
    for (let n = 0; n === 0 || skip; n++) {
      assert.ok(n < 3)
      const { answer } = (await h.admin(key!, { do: "logs", lines: 1_000_000, skip })).body, { lines, older, gone } = answer as { lines: string[]; older?: string; gone?: string }
      assert.ok(JSON.stringify(lines).length <= 16_000_100)
      assert.match(gone!, /log_mb/)
      got = [...lines, ...got]
      skip = Number(/skip (\d+)/.exec(older ?? "")?.[1] ?? 0)
    }
    assert.equal(got.length, 200_001)
    assert.ok(got.slice(0, -1).every((l, i) => Number(l.slice(0, 6)) === 30_000 + i) && got.at(-1)!.endsWith("the newest"))
  })

  test("in work that another bot handed over, both need it, at each use", { tags: ["admin.allow"] }, async (t) => {
    const h = await home(t, { on: false }), nova = await h.a.bot(h.ana, "Nova")
    h.db.prepare("UPDATE bots SET commands = 'trusted', administers = 1 WHERE id = ?").run(nova.id)
    h.a.ai.next.push({ name: "start_task", input: { title: "Look", goal: "See how Fenir is", bot: "Nova" } })
    await h.a.send(h.ana, h.chat, "Hand that over")
    let task: string | undefined
    await until("the task", () => (task = h.db.prepare("SELECT chat FROM tasks WHERE giver = ? AND state = 'done'").get(h.bot.id)?.chat as string | undefined) !== undefined)
    const look = async () => { await h.a.send(h.ana, task!, 'use fenir 1 {"do":"status"}'); return (await h.a.answered(h.ana, task!)).text }
    assert.doesNotMatch(await look(), /running_since/)
    assert.equal(h.offered(), false)
    await h.allow(true)
    assert.match(await look(), /running_since/)
    await h.a.send(h.ana, task!, 'use run 1 {"command":"echo x"}')
    let key: string | undefined
    await until("the command", async () => (key = (await h.sync()).run.at(-1)?.key) !== undefined)
    assert.equal((await h.admin(key!, { do: "status" })).status, 200)
    await h.allow(false)
    assert.equal((await h.admin(key!, { do: "status" })).status, 401)
  })

  test("the log doesn't tell it which service another person's notifications go to", { tags: ["admin.do"] }, async (t) => {
    const log = openLog(folder(t)), h = await home(t, { log }), service = await pushService(), ben = h.a.person("Ben", "member"), push = openWebPush(h.a.server, { pushAt: [`${service.origin}/`] })
    t.after(() => service.close())
    service.how = { status: 403 }
    t.mock.method(console, "error", (...all: unknown[]) => log.add(all.join(" ")))
    assert.equal(await push.send({ id: ben.session, address: push.check(service.subscriber().subscription) }, { id: "n", slot: null, chat: "c", at: 1, bot: "Fenir", why: "answered", preview: "Tea" }, Date.now() + 1e6, AbortSignal.timeout(5000)), "refused")
    const said = await h.fenir({ do: "logs" })
    assert.match(said, /refused a notification with 403/)
    assert.ok(!said.includes(new URL(service.origin).hostname))
  })

  test("nothing is saved for who was gone, or lost the switch, while it was tried", { tags: ["admin.allow"] }, async (t) => {
    const h = await home(t), at = Promise.withResolvers<void>(), go = Promise.withResolvers<void>()
    const searxng = http.createServer(async (_, res) => { at.resolve(); await go.promise; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ results: [{ url: "https://example.com/", title: "x", content: "x" }] })) })
    t.after(() => { searxng.closeAllConnections(); searxng.close() })
    await new Promise<void>((done) => searxng.listen(0, "127.0.0.1", done))
    h.a.server.changeSetting("web", JSON.stringify({ searxng: `http://127.0.0.1:${(searxng.address() as AddressInfo).port}`, service: "searxng" }))
    const { key } = await h.sent(), asked = h.admin(key!, { do: "set", name: "search", value: true })
    await at.promise
    await h.allow(false)
    go.resolve()
    assert.equal((await asked).status, 409)
    assert.equal((await h.a.ok(h.ana, "GET", "/v1/web")).on, false)
    await h.allow(true)
    assert.equal((await h.admin(key!, { do: "set", name: "search", value: true })).status, 200)
  })

  test("a change counts at once, without a question, and the person sees it", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), fern = h.a.bot(h.ana, "Fern")
    await h.fenir({ do: "set", name: "model", value: "stand-in/stand-in-small", bot: "fern" })
    assert.equal((await h.a.bots(h.ana)).find((b) => b.id === fern.id)!.model!.model, "stand-in-small")
    const [d] = await h.did()
    assert.deepEqual({ ...d, id: "" }, { kind: "administered", id: "", name: "model", bot: "Fern", was: "stand-in/stand-in", now: "stand-in/stand-in-small" })
    assert.match(await h.fenir({ do: "set", name: "task_model", value: "stand-in/stand-in-small" }), /"was":"chat","now":"stand-in\/stand-in-small"/)
    assert.match(await h.fenir({ do: "set", name: "task_model", value: "chat" }), /"now":"chat"/)
    await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in" })
    assert.deepEqual((await h.did()).map((x) => x.kind === "administered" && [x.name, x.was, x.now]).at(-1), ["reader_model", "chat", "stand-in/stand-in"])
    // The same again is no change.
    await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in" })
    assert.equal((await h.did()).length, 4)
    assert.match(await h.fenir({ do: "set", name: "model", value: "stand-in/none" }), /There is no model/)
    assert.match(await h.fenir({ do: "set", name: "model", value: "stand-in/stand-in", bot: "Nobody" }), /There is no bot with that name/)
  })

  test("limits and what bots are told count at once too, for the bot, the tasks and the others in the house", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t), fern = h.a.bot(h.ana, "Fern"), set = (name: string, value: string, more: object = {}) => h.fenir({ do: "set", name, value, ...more })
    const service = await provider(), account = randomUUID()
    t.after(() => service.close())
    h.a.person("Gia", "guest")
    for (const [name, value] of [["tasks_at_once", "7"], ["task_tokens", "50000"], ["task_tokens_together", "90000"], ["searches_a_day", "12"], ["log_mb", "50"], ["log_mb", "none"]] as const) assert.match(await set(name, value), new RegExp(`"now":"${value}"`))
    const { atOnce, budget } = await h.a.ok(h.ana, "GET", "/v1/tasks")
    assert.deepEqual([atOnce, budget, (await h.a.ok(h.ana, "GET", "/v1/web")).limit], [7, { one: 50000, together: 90000 }, 12])
    assert.match(await set("task_tokens", "none"), /"was":"50000","now":"none"/)
    assert.match(await set("task_tokens", "0"), /whole number/)
    assert.match(await set("bot_instructions", "Answer in German", { bot: "Fern" }), /"bot":"Fern"/)
    assert.equal((await h.a.bots(h.ana)).find((b) => b.id === fern.id)!.instructions, "Answer in German")
    assert.deepEqual({ ...(await h.did()).at(-1), id: "" }, { kind: "administered", id: "", name: "bot_instructions", bot: "Fern", was: "", now: "" })
    await set("bot_name", "Moss", { bot: "Fern" })
    assert.ok((await h.a.bots(h.ana)).some((b) => b.name === "Moss"))
    assert.match(await set("shared_limit", "5000", { person: "Gia", account: "Nothing" }), /There is no one account/)
    await h.a.ok(h.ana, "POST", "/v1/accounts", { id: account, kind: "address", address: service.address, name: "Family", models: ["small"] })
    assert.match(await set("shared_limit", "5000", { person: "Gia", account: "Family" }), /isn't shared/)
    await h.a.ok(h.ana, "PUT", `/v1/accounts/${account}/share`, { on: true })
    assert.match(await set("shared_limit", "5000", { person: "gia", account: "Family", days: 7 }), /Gia: 5000 tokens in 7 days of Family/)
    // Set to the same again, the first of two stays the first, and that is no change.
    h.a.person("Ned", "guest")
    await set("shared_limit", "9", { person: "Ned", account: "Family" })
    const changes = (await h.did()).length
    await set("shared_limit", "5000", { person: "Gia", account: "Family", days: 7 })
    assert.equal((await h.did()).length, changes)
    await set("shared_limit", "none", { person: "Ned", account: "Family" })
    assert.match(await set("shared_limit", "none", { person: "Gia", account: "Family" }), /"now":"none"/)
  })

  test("it can't give itself or another bot more than they have", { tags: ["admin.allow", "admin.do"] }, async (t) => {
    const h = await home(t, { commands: "contained" }), fern = h.a.bot(h.ana, "Fern"), state = async () => JSON.stringify((await h.a.bots(h.ana)).map((b) => [b.id, b.commands, b.web, b.browser, b.administers, b.instructions])), before = await state()
    for (const name of ["commands", "administers", "web", "browser", "home", "people", "password", "key", "sign_in", "__proto__", "constructor"]) for (const more of [{}, { bot: "Fern" }]) assert.match(await h.fenir({ do: "set", name, value: "true", ...more }), /"name" is one of model, /)
    assert.match(await h.fenir({ do: "set", name: "reader_model", value: "stand-in/stand-in", bot: fern.name }), /only for model, task_model and/)
    assert.deepEqual([await state(), await h.did()], [before, []])
  })
})

test("a bot's browser doesn't open Fenir, also with the switch on", { tags: ["admin.allow"], skip: process.platform !== "linux" }, async (t) => {
  const h = await home(t, { commands: "contained" }), told: any[] = []
  h.a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
  const asks = openAsks({ address: h.a.base, secret: h.secret, can: { browser: async (_, what: any) => { told.push(what); return what.do === "kept" ? [] : {} } } })
  t.after(() => asks.close())
  await h.a.call(h.ana, "PUT", `/v1/chats/${h.chat}/browser/turn`, { turn: "person" })
  await until("the browser", () => told.some((x) => x.reach))
  assert.deepEqual([...new Set(told.filter((x) => x.reach).map((x) => x.reach.administer))], [false])
})

test("a command that it is offered means exactly what it asked for", () => {
  const all = [`words=$HOME`, `words=a "b" 'c'`, "words=`date` \\"]
  assert.equal(quoted("it's $x", true), "'it''s $x'")
  if (!windows) for (const x of all) assert.equal(execFileSync("bash", ["-c", `printf %s ${quoted(x, false)}`], { encoding: "utf8" }), x)
})

test("whoever may only look, can't set anything", { tags: ["admin.allow"] }, async (t) => {
  let own: Tool[] = []
  await app(t, { memory: true, tools: (_, __, all) => { own = all; return [] } })
  const { reads, input } = own.find((x) => x.name === "fenir")!, all = (input as any).properties.do.enum as string[]
  assert.ok(typeof reads === "function")
  assert.deepEqual(all.filter((x) => !reads({ do: x })), ["reach", "set"])
})

describe("the key of a command", { tags: ["admin.allow"] }, () => {
  test("it opens administration while the command runs, and nothing else", async (t) => {
    const h = await home(t), c = await h.sent(), key = c.key!
    assert.ok(key)
    assert.ok(!JSON.stringify(h.db.prepare("SELECT * FROM commands").all()).includes(key))
    assert.deepEqual(Object.keys((await h.admin(key)).body.does), ["status", "access", "reach", "problems", "logs", "models", "settings", "set"])
    assert.equal((await h.admin(key, { do: "status" })).status, 200)
    assert.equal((await h.admin(key, { do: "set", name: "commands", value: "trusted" })).status, 409)
    assert.equal((await h.admin(key, { do: "set", name: "tasks_at_once", value: 7 })).body.answer.now, "7")
    assert.equal((await h.admin(key, { do: "set", name: "tasks_at_once" })).status, 409)
    for (const at of ["/v1/bots", "/v1/chats", "/v1/updates", "/v1/accounts"]) assert.equal((await h.a.call({ secret: key } as Device, "GET", at)).status, 401, at)
    for (const no of ["", "x", key.slice(1), h.ana.secret]) assert.equal((await h.admin(no, { do: "status" })).status, 401)
    // The switch counts at once, and back.
    await h.allow(false)
    assert.equal((await h.admin(key, { do: "status" })).status, 401)
    await h.allow(true)
    assert.equal((await h.admin(key, { do: "status" })).status, 200)
    // While its runner isn't heard of, nobody knows whether it still runs.
    h.a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now() - 120_000)
    assert.equal((await h.admin(key, { do: "status" })).status, 401)
    await h.sync()
    assert.equal((await h.admin(key, { do: "status" })).status, 200)
    await h.sync([{ id: c.id, space: h.ana.space, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    assert.equal((await h.admin(key, { do: "status" })).status, 401)
  })

  test("it is the same each time the command is sent, and a scheduled check can look with it but change nothing", async (t) => {
    const h = await home(t), c = await h.sent(), again = { id: c.id, level: "trusted" as const }
    assert.equal((await h.sync([])).run.find((x) => x.id === c.id)!.key, c.key)
    h.db.prepare("UPDATE commands SET message = NULL WHERE id = ?").run(again.id)
    assert.equal((await h.admin(c.key!, { do: "problems" })).status, 200)
    const no = await h.admin(c.key!, { do: "set", name: "tasks_at_once", value: 7 })
    assert.deepEqual([no.status, /only looks/.test(no.body.error)], [409, true])
    assert.notEqual((await h.a.ok(h.ana, "GET", "/v1/tasks")).atOnce, 7)
    // Another command's ID with this one's sign opens nothing.
    const [space, , sign] = c.key!.split(".")
    assert.equal((await h.admin(`${space}.${randomUUID()}.${sign}`, { do: "status" })).status, 401)
  })

  test("a command on another machine gets none, also where that is Fenir's own computer", async (t) => {
    for (const here of [0, 1]) {
      const h = await home(t)
      h.db.prepare("INSERT INTO machines (id, name, host, port, key, plain, here, created) VALUES ('m', 'nas', '127.0.0.1', 22, 'k', 0, ?, 1)").run(here)
      const c = await h.sent({ machine: "nas" })
      assert.equal(c.machine?.name, "nas")
      assert.ok(!("key" in c))
      assert.ok((await h.sent()).key, "one on Fenir's computer still does")
    }
  })

  test("a command in a box gets none, nor one of a bot without the switch, of a member's bot, or on a paired computer", async (t) => {
    for (const o of [{ commands: "contained" }, { on: false }, { role: "member", commands: "contained" }] as const) assert.equal("key" in await (await home(t, o)).sent(), false, JSON.stringify(o))
    const h = await home(t), c = await h.sent()
    h.a.server.db.prepare("UPDATE runners SET kind = 'remote' WHERE id = ?").run(h.runner)
    assert.equal((await h.admin(c.key!, { do: "status" })).status, 401)
  })

  test("the command `fenir admin` works in a bot's command, and its change is shown there", { tags: ["admin.do"] }, async (t) => {
    const h = await home(t, { real: true }), cli = path.join(import.meta.dirname, "..", "src", "admin-cli.ts"), run = (words: string) => h.does("run", { command: `${windows ? "& " : ""}"${process.execPath}" "${cli}" ${words}` })
    assert.match(await run("status"), /^exit 0\n<outside>\n\{[^]*"running_since"/)
    assert.match(await run(""), /"says"/)
    assert.match(await run("set name=reader_model value=stand-in/stand-in"), /"now": "stand-in\/stand-in"/)
    assert.ok((await h.did()).some((d) => d.kind === "administered" && d.name === "reader_model"))
    assert.match(await run("set name=commands value=trusted"), /^exit 1\n[^]*"name\\?" is one of/)
    await h.allow(false)
    assert.match(await run("status"), /^exit 1\n[^]*outside a box/)
  })
})
