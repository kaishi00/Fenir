// What a bot may do with commands: how far, when it asks first, and what is known of one after a restart.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { describe, test, type TestContext } from "node:test"
import { parseSteps, type Bot, type Did, type Outcome, type Output, type Report, type SyncResponse } from "@fenir/protocol"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { homeFolder, lines, node, tally, until, windows } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import type { Role } from "../src/storage.ts"
import { onComputer } from "../src/computers.ts"
import { timeOf } from "../src/limits.ts"
import { commandOf, stepSays } from "../src/waited.ts"
import { app, model } from "./app.ts"
import { carrier } from "./carrier.ts"

type Card<K extends Did["kind"]> = Extract<Did, { kind: K }>
const pause = (seconds: number) => (windows ? `Start-Sleep ${seconds}` : `sleep ${seconds}`)

/** Ana's Fenir, on a computer that runs commands. `level`: what her bot may do. */
async function home(t: TestContext, level: Bot["commands"], o: { role?: Role; real?: boolean; atFirstMs?: number; goneAfterMs?: number; now?: () => number; post?: ReturnType<typeof carrier>; vm?: { onSay(f: (what?: string) => void): void } } = {}) {
  const { role = "owner", real = true } = o, a = await app(t, { memory: true, dir: homeFolder(t), ...(real ? {} : { goneAfterMs: o.goneAfterMs ?? 400 }), ...(o.atFirstMs === undefined ? {} : { atFirstMs: o.atFirstMs }), ...(o.vm ? { vm: o.vm } : {}), ...(o.now ? { now: o.now } : {}), ...(o.post ? { transports: [o.post], settleMs: 0 } : {}) }), ana = a.person("Ana", role), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const kind = role === "owner" ? "local" : "household", pairing = openPairing(a.server), secret = pairing.handOver(kind), { runner: _ } = pairing.local(ana.person, "home", process.platform, kind), at = homeFolder(t), records = openRecords(path.join(at, "records"))
  a.db(ana).prepare("UPDATE bots SET commands = ?").run(level)
  const closing = new AbortController(), loops: Promise<void>[] = [], { ask } = a.ai
  let turn = 0
  // The one before goes on asking where the server was, since one that closes ends its commands.
  const runs = () => { loops.push(runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })) }
  if (real) runs()
  t.after(async () => { closing.abort(); await Promise.all(loops) })
  a.ai.ask = async (r) => { await new Promise((f) => setTimeout(f, 20)); return ask(r) } // or one that says "done" again and again leaves no time for anything else
  const cards = async <K extends Did["kind"]>(kind: K, of = chat) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).filter((d): d is Card<K> => d.kind === kind)
  const h = {
    a, ana, bot, chat, at, secret, cards, tally: path.join(at, "tally"),
    count: () => lines(h.tally).length,
    /** Has the bot call its tool, without waiting for it. */
    use: async (input: object, of = chat) => { a.ai.next.push({ name: "run", input }); await a.send(ana, of, "Go on") },
    run: async (input: object, of = chat): Promise<string> => { await h.use(input, of); return (await a.answered(ana, of)).text },
    open: async (of = chat): Promise<Card<"approval">> => { let q: Card<"approval"> | undefined; await until("the question", async () => (q = (await cards("approval", of)).findLast((x) => x.answer === "open")) !== undefined); return q! },
    say: async (q: Card<"approval">, answer: string): Promise<string> => (await a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer })).approval.answer,
    async restart() { await a.stop(); await a.start(); if (real) runs() },
    /** What a runner would say, without one. `changes` goes up, unless its record is a new one. */
    sync: async (reports: { id: string; state: Report["state"]; outcome?: Outcome; output?: Output; away?: Report["away"]; space?: string }[], record = "r", signal?: AbortSignal): Promise<SyncResponse> => {
      const r = await fetch(`${a.base}/v1/runner/sync`, { method: "POST", ...(signal ? { signal } : {}), headers: { authorization: `Bearer ${secret}`, connection: "close" }, body: JSON.stringify({ protocol: 1, record: { id: record, changes: 1 }, turn: { start: "t", n: ++turn }, reports: reports.map((x) => ({ space: ana.space, ...x })) }) })
      assert.equal(r.status, 200)
      return await r.json() as SyncResponse
    },
  }
  return h
}

describe("a bot that runs commands", () => {
  test("a trusted one runs them in a folder of the chat, and is told what came of it", { tags: ["commands.run"] }, async (t) => {
    const h = await home(t, "trusted")
    assert.match(await h.run({ command: "echo hello > note" }), /^exit 0\n\(it printed nothing\)$/)
    assert.match(await h.run({ command: windows ? "Get-Content note; exit 3" : "cat note; exit 3" }), /^exit 3\n<outside>\nhello\s*\n<\/outside>$/)
    const [, second] = await h.cards("command")
    assert.deepEqual({ ...second, id: "", output: null }, { kind: "command", id: "", text: windows ? "Get-Content note; exit 3" : "cat note; exit 3", boxed: false, sites: [], state: "ended", code: 3, why: null, output: null })
    assert.equal(second!.output!.head.trim(), "hello")
    // Another chat has another folder.
    assert.match(await h.run({ command: windows ? "Test-Path note" : "test -e note || echo none" }, await h.a.chat(h.ana, h.bot.id)), windows ? /False/ : /none/)
    assert.deepEqual(await h.cards("approval"), [])
  })

  test("a long output comes shortened, with the code for all of it, and the person can save it whole", { tags: ["commands.run", "commands.see", "work.output"] }, async (t) => {
    const h = await home(t, "trusted"), text = await h.run({ command: node("lines.ts", "4000", "1987", "Error: the kettle is purple") })
    assert.ok(Buffer.byteLength(text) < 8200, `${Buffer.byteLength(text)}`)
    assert.match(text, /^exit 0\n<outside>\nShortened: \d+ of 4,000 lines are shown\. Code for the rest: f-[0-9a-f]{8}\.\nEvery line that looks like an error or warning is shown \(1\)/)
    assert.match(text, /the kettle is purple/)
    assert.match(text, /line 4000 of 4000/)
    h.a.ai.next.push({ name: "read", input: { what: /f-[0-9a-f]{8}/.exec(text)![0], words: "2718" } })
    await h.a.send(h.ana, h.chat, "Look")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /line 2718 of 4000/)
    const [c] = await h.cards("command"), all = await fetch(`${h.a.base}/v1/chats/${h.chat}/commands/${c!.id}/output`, { headers: { authorization: `Bearer ${h.ana.secret}` } })
    assert.equal(c!.rest, "saved")
    assert.match(all.headers.get("content-disposition")!, /^attachment/)
    assert.equal((await all.text()).split("\n").filter((l) => /^line \d+ of 4000/.test(l) || l.includes("kettle")).length, 4000)
    assert.equal((await h.a.call(h.ana, "GET", `/v1/chats/${await h.a.chat(h.ana, h.bot.id)}/commands/${c!.id}/output`)).status, 404)
  })

  test("a chat that is open gets the reason why a command waits when it changes, and the bot is told which shell it has", { tags: ["work.household"] }, async (t) => {
    let say!: (what?: string) => void
    const h = await home(t, "contained", { role: "member", real: false, atFirstMs: 50, vm: { onSay: (f) => { say = f } } })
    await h.run({ command: "echo x" })
    assert.match(h.a.ai.asked.at(-1)!.tools!.find((x) => x.name === "run")!.description, windows ? /PowerShell/ : /in bash/)
    const db = h.a.db(h.ana), last = () => Number(db.prepare("SELECT max(n) AS n FROM messages").get()!.n), before = last()
    assert.equal((await h.cards("command"))[0]!.why, "This starts in a moment.")
    say("It is being made.")
    assert.ok(last() > before)
    assert.equal((await h.cards("command"))[0]!.why, "It is being made.")
    say()
    assert.equal((await h.cards("command"))[0]!.why, "This starts in a moment.")
  })

  test("the line in place of what wasn't kept isn't counted as one of the output's", { tags: ["work.output"] }, async (t) => {
    const h = await home(t, "trusted", { real: false }), line = (n: number) => `line ${n}: ${"x".repeat(40)}`, of = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => line(from + i))
    await h.use({ command: "x" })
    let sent: SyncResponse["run"] = []
    await until("it to be sent", async () => (sent = (await h.sync([])).run).length === 1)
    const { id } = sent[0]!, text = [...of(1, 1000), "[…]", ...of(2001, 3000)].join("\n")
    await h.sync([{ id, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 160_000, head: "line 1", tail: "line 3000" } }])
    assert.equal((await fetch(`${h.a.base}/v1/runner/spaces/${h.ana.space}/commands/${id}/output?from=1001&to=2000&bytes=50000`, { method: "PUT", headers: { authorization: `Bearer ${h.secret}`, connection: "close" }, body: text })).status, 200)
    const told = (await h.a.answered(h.ana, h.chat)).text
    assert.match(told, /of 3,000 lines are shown[^]*NOT KEPT: 1,000 lines \(1,001 to 2,000/)
    assert.doesNotMatch(told, /\[…\]/)
  })

  test("after a moment it hears that one still runs, waits for it with its code, and can stop it", { tags: ["commands.long", "commands.see"] }, async (t) => {
    const h = await home(t, "trusted", { atFirstMs: 300 }), text = await h.run({ command: `${pause(3)}; echo over` }), code = /f-[0-9a-f]{8}/.exec(text)![0]
    assert.match(text, /^It (still runs|is about to start)/)
    const asked = h.a.ai.asked.length
    assert.match(await h.run({ code }), /^exit 0\n<outside>\nover/)
    assert.equal(h.a.ai.asked.length - asked, 2, "waiting asks no model")
    const other = /f-[0-9a-f]{8}/.exec(await h.run({ command: pause(100) }))![0]
    assert.match(await h.run({ code: other, stop: true }), /^Stopped/)
    const elsewhere = await h.a.chat(h.ana, h.bot.id)
    assert.match(await h.run({ code: other }, elsewhere), /No command of this chat/)
    // The person stops one where it is shown, and nowhere else.
    await h.run({ command: pause(100) })
    const { id } = (await h.cards("command")).at(-1)!
    assert.equal((await h.a.call(h.ana, "POST", `/v1/chats/${elsewhere}/commands/${id}/stop`, {})).status, 404)
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/commands/${id}/stop`, {})
    await until("its end", async () => (await h.cards("command")).at(-1)!.state === "stopped")
  })

  test("one runs until it ends unless the bot says when to stop it, and the person is told once that it takes long", { tags: ["commands.long"] }, async (t) => {
    const at = Date.now() // its clock only moves where the test says so, so its computer isn't out of reach because this one is slow
    let ahead = 0
    const post = carrier(), device = randomUUID(), told = () => post.sent.filter((x) => x.told.preview?.startsWith("A command")).length
    const h = await home(t, "trusted", { real: false, atFirstMs: 50, now: () => at + ahead, post }), minute = 60_000, said = async () => (await h.a.messages(h.ana, h.chat)).filter((m) => m.from === "fenir" && m.card?.kind === "going")
    await h.a.ok(h.ana, "PUT", "/v1/notices/device", { id: device, transport: "test", address: `to:${device}`, preview: true })
    const code = /f-[0-9a-f]{8}/.exec(await h.run({ command: "render" }))![0], [sent] = (await h.sync([])).run, { id } = sent!
    assert.equal(sent!.timeoutMs, undefined)
    await h.sync([{ id, state: "running" }])
    ahead += 59 * minute
    await h.sync([{ id, state: "running" }])
    assert.deepEqual(await said(), [])
    ahead += minute
    for (let i = 0; i < 3; i++) await h.sync([{ id, state: "running" }])
    assert.deepEqual((await said()).map((m) => m.from === "fenir" && m.card), [{ kind: "going", command: id }])
    assert.match((await said())[0]!.text, /It goes on until it ends/)
    await until("the notice", () => told() === 1)
    const [c] = await h.cards("command")
    assert.equal(c!.state, "running")
    assert.equal(c!.began, at)
    ahead += 20 * 24 * 60 * minute
    await h.restart()
    assert.deepEqual((await h.sync([{ id, state: "running" }])).stop, [])
    for (const days of [20, 21]) {
      await h.sync([{ id, state: "running" }]) // else it is out of reach, by this clock
      await h.use({ code, minutes: 1 })
      await until("it to wait", () => h.a.db(h.ana).prepare("SELECT 1 FROM parts WHERE call IS NOT NULL AND result IS NULL").get() !== undefined)
      await h.a.send(h.ana, h.chat, "say hello") // ends the wait
      await until("what it heard", async () => h.a.db(h.ana).prepare("SELECT 1 FROM parts WHERE result LIKE ?").get(`It still runs, for ${days} days so far.%`) !== undefined)
      await h.a.answered(h.ana, h.chat)
      ahead += 24 * 60 * minute
    }
    assert.equal(h.a.db(h.ana).prepare("SELECT count(DISTINCT gave) AS n FROM (SELECT gave FROM step_counts WHERE gave IS NOT NULL ORDER BY rowid DESC LIMIT 2)").get()!.n, 1, "that it has run for longer is nothing new")
    await h.sync([{ id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    assert.deepEqual([(await said()).length, told(), (await h.cards("command"))[0]!.began], [1, 1, undefined])
    // As long as the bot says, without a largest value.
    await h.run({ command: "render", minutes: 1_000_000 })
    assert.equal((await h.sync([])).run[0]!.timeoutMs, 1_000_000 * minute)
  })

  test("a command of anyone but the owner runs as long as the owner lets them, or until it ends", { tags: ["commands.long", "work.household"] }, async (t) => {
    const h = await home(t, "contained", { role: "member", real: false, atFirstMs: 50 }), times: unknown[] = []
    for (const hours of [null, 2]) {
      h.a.server.changeSetting("portion", JSON.stringify({ hours }))
      await h.run({ command: "render" })
      times.push((await h.sync([])).run.at(-1)!.timeoutMs)
    }
    assert.deepEqual(times, [undefined, 2 * 3600_000])
    assert.deepEqual(timeOf(h.a.server, h.ana.person, undefined, false), {}) // the owner shares out Fenir's own computer, and not one that they paired
  })

  test("its time counts from when it really begins, and nobody is told that it runs while nobody knows", { tags: ["commands.long"] }, async (t) => {
    let ahead = 0
    const h = await home(t, "trusted", { real: false, atFirstMs: 50, now: () => Date.now() + ahead }), hour = 3600_000, began = async () => (await h.cards("command"))[0]!.began
    const said = async () => (await h.a.messages(h.ana, h.chat)).flatMap((m) => (m.from === "fenir" && m.card?.kind === "going" ? [m.text] : []))
    await h.run({ command: "render", minutes: 90 })
    const { id } = (await h.sync([])).run[0]!
    for (const away of ["ready", "before"] as const) {
      await h.sync([{ id, state: "running", away }])
      assert.equal(await began(), undefined)
      ahead += 2 * hour
    }
    await h.sync([{ id, state: "running" }])
    assert.ok(Math.abs(Date.now() + ahead - (await began())!) < 60_000)
    ahead += 2 * hour
    await h.sync([{ id, state: "running", away: "during" }])
    assert.deepEqual(await said(), [])
    await h.sync([{ id, state: "running" }])
    assert.deepEqual(await said(), ["A command has been running for an hour. It goes on, and you can stop it at any time."]) // not until it ends, since its bot said for how long
  })

  test("only the person whose command takes long hears of it, where one computer works for two", { tags: ["commands.long", "work.household"] }, async (t) => {
    let ahead = 0
    const post = carrier(), h = await home(t, "contained", { role: "member", real: false, atFirstMs: 50, now: () => Date.now() + ahead, post }), ben = h.a.person("Ben", "member"), his = await h.a.chat(ben), devices = { ana: randomUUID(), ben: randomUUID() }
    h.a.db(ben).prepare("UPDATE bots SET commands = 'contained'").run()
    const told = (who: "ana" | "ben") => post.sent.filter((x) => x.device === devices[who] && x.told.preview?.startsWith("A command")).length
    const said = async (who: typeof ben, chat: string) => (await h.a.messages(who, chat)).flatMap((m) => (m.from === "fenir" && m.card?.kind === "going" ? [m.card.command] : []))
    for (const [who, id] of [[h.ana, devices.ana], [ben, devices.ben]] as const) await h.a.ok(who, "PUT", "/v1/notices/device", { id, transport: "test", address: `to:${id}`, preview: true })
    await h.run({ command: "render hers" })
    const hers = { id: (await h.sync([])).run[0]!.id, space: h.ana.space, state: "running" as const }
    await h.sync([hers])
    ahead += 30 * 60_000
    h.a.ai.next.push({ name: "run", input: { command: "render his" } })
    await h.a.send(ben, his, "Go on")
    await h.a.answered(ben, his)
    const sent = (await h.sync([hers])).run.find((x) => x.command === "render his")!, both = [hers, { id: sent.id, space: ben.space, state: "running" as const }]
    assert.equal(sent.space, ben.space)
    await h.sync(both)
    ahead += 30 * 60_000
    await h.sync(both)
    await until("her notice", () => told("ana") === 1)
    assert.deepEqual([await said(h.ana, h.chat), await said(ben, his), told("ben")], [[hers.id], [], 0])
    ahead += 30 * 60_000
    await h.sync(both)
    await until("his notice", () => told("ben") === 1)
    assert.deepEqual([await said(h.ana, h.chat), await said(ben, his), told("ana")], [[hers.id], [sent.id], 1])
  })

  test("a message ends the wait and not the command, and the bot reads it next", { tags: ["commands.long"] }, async (t) => {
    const h = await home(t, "trusted"), began = Date.now()
    await h.use({ command: pause(100) })
    await until("it to run", async () => (await h.cards("command"))[0]?.state === "running")
    await h.a.send(h.ana, h.chat, "say hello")
    await until("the second answer", async () => (await h.a.messages(h.ana, h.chat)).filter((m) => m.from === "model" && m.state === "done").length === 1)
    const all = (await h.a.messages(h.ana, h.chat)).filter((m) => m.from === "model"), told = h.a.db(h.ana).prepare("SELECT result FROM parts WHERE call IS NOT NULL").get()!.result as string
    assert.match(told, /^It hasn't ended|^It still runs\..*Something new was said to you meanwhile/)
    assert.deepEqual(all.map((m) => m.state), ["steered", "done"])
    assert.match(all[1]!.text, /hello/)
    assert.equal((await h.cards("command"))[0]!.state, "running")
    // The same while it waits for one from before.
    assert.ok(Date.now() - began < 50_000)
    await h.use({ code: /f-[0-9a-f]{8}/.exec(told)![0] })
    await until("it to wait", () => h.a.db(h.ana).prepare("SELECT 1 FROM parts WHERE call IS NOT NULL AND result IS NULL").get() !== undefined)
    await h.a.send(h.ana, h.chat, "say tea")
    await until("the last answer", async () => /tea/.test((await h.a.messages(h.ana, h.chat)).findLast((m) => m.from === "model")!.text))
    assert.equal((await h.cards("command"))[0]!.state, "running")
  })

  test("stopping the answer stops what it waits for", { tags: ["commands.long"] }, async (t) => {
    const h = await home(t, "trusted")
    await h.use({ command: pause(100) })
    await until("it to run", async () => (await h.cards("command"))[0]?.state === "running")
    const m = (await h.a.messages(h.ana, h.chat)).at(-1)!
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/stop`, { message: m.id })
    await until("its end", async () => (await h.cards("command"))[0]?.state === "stopped")
  })

  test("a restart ends no command, and the bot knows which one it was", { tags: ["commands.restart"] }, async (t) => {
    const h = await home(t, "trusted")
    await h.use({ command: `${tally(h.tally)}; ${pause(2)}; echo over` })
    await until("it to run", () => h.count() === 1)
    await h.restart()
    await h.a.send(h.ana, h.chat, "say hello")
    await h.a.answered(h.ana, h.chat)
    const heard = JSON.stringify(h.a.ai.asked.at(-1)!.messages), code = /the command, which (?:goes on by itself|begins by itself or runs already)\. Don't run it again\. To go on waiting for the same one, call this with the code (f-[0-9a-f]{8})/.exec(heard)![1]
    assert.match(await h.run({ code }), /^exit 0\n<outside>\nover/)
    assert.equal(h.count(), 1)
  })

  describe("a wait with the code of a command that a restart ends", { tags: ["commands.restart"] }, () => {
    /** It waits for one that runs, without a runner. Then Fenir is restarted `times`, and each time it waits again. */
    async function waits(t: TestContext, times = 1) {
      const h = await home(t, "trusted", { real: false, atFirstMs: 100, goneAfterMs: 1e9 }), command = "make all" // its runner never counts as gone, so only the restart ends the wait
      await h.use({ command })
      let id = ""
      /** Its runner says that it runs. The answer to that is held for as long as there is nothing to say, so what counts is that it was heard. */
      const runs = async () => {
        const db = h.a.server.db, over = new AbortController()
        db.exec("UPDATE runners SET seen = NULL")
        const said = h.sync([{ id, state: "running" }], "r", over.signal).catch((e) => { if (!over.signal.aborted) throw e })
        await Promise.race([said, until("it to be heard", async () => db.prepare("SELECT 1 FROM runners WHERE seen IS NOT NULL").get() !== undefined)])
        over.abort()
        await said
      }
      await until("it to be sent", async () => (id = (await h.sync([])).run[0]?.id ?? "") !== "")
      await runs()
      const code = `f-${id.slice(0, 8)}`
      for (let n = 0; n < times; n++) {
        await h.a.answered(h.ana, h.chat) // the one before goes on by itself after the restart
        await h.use({ code, minutes: 30 })
        await until("it to wait", async () => (await h.a.messages(h.ana, h.chat)).at(-1)!.from === "model" && h.a.db(h.ana).prepare("SELECT 1 FROM parts WHERE result IS NULL AND started IS NOT NULL").get() !== undefined)
        await h.restart()
        await runs()
      }
      const part = () => h.a.db(h.ana).prepare("SELECT message, result, failed FROM parts WHERE name = 'run' ORDER BY rowid DESC LIMIT 1").get() as { message: string; result: string; failed: number }
      const step = async () => parseSteps(await h.a.ok(h.ana, "GET", `/v1/chats/${h.chat}/messages/${part().message}/steps`)).at(-1)
      return { ...h, id, code, command, part, step }
    }

    test("the bot hears that the command goes on and isn't to be run again, and the person sees the same, until it is over", async (t) => {
      const h = await waits(t), { result, failed } = h.part()
      assert.deepEqual([failed, result], [0, `Fenir was restarted. That ended only this wait, and not the command, which goes on by itself. Don't run it again. To go on waiting for the same one, call this with the code ${h.code}.`])
      const cut = async () => { const s = await h.step(); return s?.kind === "tool" ? [s.of, s.command, s.failed, s.cut] : [] }
      assert.deepEqual(await cut(), [h.command, h.id, undefined, "goes-on"])
      await h.use({ code: h.code })
      await h.sync([{ id: h.id, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 4, head: "over", tail: "" } }])
      assert.match((await h.a.answered(h.ana, h.chat)).text, /^exit 0\n<outside>\nover/)
    })

    test("what an older Fenir saved as failed is set right", async (t) => {
      const h = await waits(t), db = h.a.db(h.ana), sql = fs.readFileSync(path.join(import.meta.dirname, "../src/steps/20270102-0230-space-cut-waits.sql"), "utf8").split("\n").filter((l) => !l.startsWith("ALTER")).join("\n")
      const old = (input: object) => db.prepare("UPDATE parts SET cut = 0, failed = 1, input = ?, result = 'Fenir was restarted, and this call started nothing.' WHERE name = 'run' AND message = ?").run(JSON.stringify(input), h.part().message)
      old({ code: `\t[${h.code}]\n`, minutes: 30 })
      db.prepare("UPDATE step_counts SET came = NULL WHERE message = ?").run(h.part().message)
      db.exec(sql)
      assert.match(h.part().result, /^Fenir was restarted\. That ended only this wait.* call this with the same code\.$/)
      const step = await h.step()
      assert.deepEqual([h.part().failed, step?.kind === "tool" && step.cut], [0, "goes-on"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM step_counts WHERE came IS NULL").get()!.n, 0)
      for (const input of [{ command: "make all" }, { code: "f-00000000" }]) {
        old(input)
        db.exec(sql)
        assert.deepEqual([h.part().failed, h.part().result], [1, "Fenir was restarted, and this call started nothing."])
      }
    })

    test("any number of restarts never keeps it from waiting on", async (t) => {
      const h = await waits(t, 4)
      await h.use({ code: h.code, minutes: 30 })
      await h.sync([{ id: h.id, state: "settled", outcome: { kind: "ended", exitCode: 2 } }])
      assert.match((await h.a.answered(h.ana, h.chat)).text, /^exit 2/)
    })

    test("a stop that wasn't its turn yet did nothing, and one run again by the person is the one that counts", async (t) => {
      const h = await waits(t), db = h.a.db(h.ana), { message } = h.part(), input = JSON.stringify({ code: h.code, stop: true })
      db.prepare("UPDATE parts SET result = NULL, started = NULL, cut = 0, input = ? WHERE message = ? AND name = 'run'").run(input, message)
      await h.restart()
      assert.deepEqual({ ...h.part(), message: "" }, { message: "", failed: 1, result: "Fenir was restarted before this ran, so it did nothing. Call it again if you still need it." })
      const again = h.a.db(h.ana), { nr } = again.prepare("SELECT nr FROM parts WHERE message = ? AND name = 'run'").get(message) as { nr: number }, newer = randomUUID()
      again.prepare("UPDATE commands SET state = 'settled', outcome = '{\"kind\":\"unknown\",\"why\":\"holder-lost\"}' WHERE id = ?").run(h.id)
      assert.equal(commandOf(again, message, nr, input)!.is, "unknown")
      assert.equal(stepSays(commandOf(again, message, nr, input)!, { open: false, cut: false, failed: true, started: false }), "failed")
      again.prepare("INSERT INTO commands (id, runner, person, created, command, chat, message, part, state) SELECT ?, runner, person, created, command, chat, message, part, 'sent' FROM commands WHERE id = ?").run(newer, h.id)
      const now = commandOf(again, message, nr, input)!
      assert.deepEqual([now.id, now.is], [newer, "begins"])
    })

    test("the code of another person's command finds nothing, neither after a restart nor for a bot that looks at the task", async (t) => {
      const h = await waits(t), { a, ana } = h, ben = a.person("Ben", "member"), theirs = randomUUID(), secret = "print my diary", task = randomUUID(), input = JSON.stringify({ code: `f-${theirs.slice(0, 8)}` })
      a.db(ben).prepare("INSERT INTO commands (id, runner, person, created, command, chat, state) VALUES (?, 'r', ?, 1, ?, ?, 'running')").run(theirs, ben.person, JSON.stringify({ command: secret }), await a.chat(ben))
      await a.ok(ana, "POST", "/v1/tasks", { id: task, from: h.chat, goal: "say Hello" })
      await until("its answer", async () => (await a.messages(ana, task)).some((m) => m.from === "model" && m.state === "done"))
      const message = (await a.messages(ana, task)).findLast((m) => m.from === "model")!.id
      a.db(ana).prepare("INSERT INTO parts (message, nr, text, call, name, input, started) SELECT ?1, coalesce(max(nr), 0) + 1, '', 'c', 'run', ?2, 1 FROM parts WHERE message = ?1").run(message, input)
      await h.restart()
      const part = a.db(ana).prepare("SELECT result, failed, cut FROM parts WHERE message = ? AND name = 'run'").get(message)
      assert.deepEqual({ ...part }, { result: "Fenir was restarted, and this call started nothing.", failed: 1, cut: 0 })
      const steps = JSON.stringify(await a.ok(ana, "GET", `/v1/chats/${task}/messages/${message}/steps`))
      // Beside it one of its own that goes on, which a bot that looks is told.
      const own = randomUUID()
      a.db(ana).prepare("INSERT INTO commands (id, runner, person, created, command, chat, state) VALUES (?, 'r', ?, 1, '{\"command\":\"make\"}', ?, 'running')").run(own, ana.person, task)
      a.db(ana).prepare("INSERT INTO parts (message, nr, text, call, name, input, started, result, failed, cut) SELECT ?1, max(nr) + 1, '', 'd', 'run', ?2, 1, '', 0, 1 FROM parts WHERE message = ?1").run(message, JSON.stringify({ code: `f-${own.slice(0, 8)}` }))
      a.ai.next.push({ name: "tasks", input: { code: `t-${task.slice(0, 8)}` } })
      await a.send(ana, h.chat, "How is it?")
      const look = (await a.answered(ana, h.chat)).text
      assert.match(look, /Its last steps: .*run \(failed\), run \(a restart of Fenir ended only the wait for its command, which goes on\)/)
      for (const text of [steps, look]) assert.ok(!text.includes(theirs) && !text.includes(secret))
      // The one whose it is finds it.
      assert.equal(a.db(ben).prepare("SELECT count(*) AS n FROM commands WHERE id = ?").get(theirs)!.n, 1)
    })

    test("one whose end nobody knows, and one that is over, are said to be that", async (t) => {
      const h = await waits(t), again = async () => { await h.a.answered(h.ana, h.chat); await h.use({ code: h.code, minutes: 30 }); await until("it to wait", () => h.a.db(h.ana).prepare("SELECT 1 FROM parts WHERE result IS NULL AND started IS NOT NULL").get() !== undefined) }
      for (const [outcome, says, cut] of [[{ kind: "ended", exitCode: 3 }, /^Fenir was restarted\. That ended only this wait, and not the command, which has ended by now/, "over"], [{ kind: "unknown", why: "holder-lost" }, /^Fenir was restarted, and nobody knows how the command ended\. Don't run it again before you found out/, "unknown"]] as const) {
        await again()
        await h.a.stop()
        // The server saved its end, and was gone before the bot got it.
        const at = new DatabaseSync(path.join(h.a.dir, "spaces", h.ana.space, "space.db"))
        at.prepare("UPDATE commands SET state = 'settled', outcome = ? WHERE id = ?").run(JSON.stringify(outcome), h.id)
        await h.a.start()
        const step = await h.step()
        assert.match(h.part().result, says)
        assert.deepEqual([h.part().failed, step?.kind === "tool" && step.cut], [0, cut])
        at.prepare("UPDATE commands SET state = 'running', outcome = NULL WHERE id = ?").run(h.id)
        at.close()
      }
    })
  })

  test("a computer that is out of reach ends a wait, and the bot hears that the same command may still run and gets its result later", { tags: ["commands.long"] }, async (t) => {
    const h = await home(t, "trusted", { real: false, atFirstMs: 1200 })
    await h.use({ command: "make all" })
    let id = ""
    await until("it to be sent", async () => (id = (await h.sync([])).run[0]?.id ?? "") !== "")
    await h.sync([{ id, state: "running" }])
    assert.match((await h.a.answered(h.ana, h.chat)).text, /^It hasn't ended\. The computer is out of reach\. This may still be running\. Its code is f-\S+\. .*Don't run it again meanwhile\. This one goes on or begins by itself once that is over/)
    assert.equal(h.a.db(h.ana).prepare("SELECT failed FROM parts WHERE name = 'run'").get()!.failed, 0)
    await h.use({ code: `f-${id.slice(0, 8)}` })
    await h.sync([{ id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    assert.match((await h.a.answered(h.ana, h.chat)).text, /^exit 0/)
  })
})

describe("a bot that asks before each command", () => {
  test("nothing runs before a yes, and a yes is for exactly what was shown", { tags: ["commands.ask"] }, async (t) => {
    const h = await home(t, "ask"), command = tally(h.tally)
    await h.use({ command })
    const q = await h.open()
    assert.deepEqual([q.of, q.value, q.may, h.count(), (await h.cards("command")).length], ["command", command, ["once", "chat", "always"], 0, 0])
    assert.equal(await h.say(q, "once"), "once")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /^exit 0/)
    await h.use({ command })
    assert.equal(await h.say(await h.open(), "always"), "always", "once was only once")
    await h.a.answered(h.ana, h.chat)
    await h.run({ command })
    assert.equal(h.count(), 3)
    await h.use({ command: `${command} ` })
    await h.say(await h.open(), "declined")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /The person said no, so nothing ran/)
    assert.equal(h.count(), 3)
  })

  test("in a task, an interrupt takes the question back and what was written is answered, and a command that waits for its turn after a yes is stopped", { tags: ["chat.interrupt", "commands.ask"] }, async (t) => {
    const h = await home(t, "ask", { real: false }), text = async (of: string) => (await h.a.messages(h.ana, of)).map((m) => m.text)
    const task = async (goal: string) => (await h.a.ok(h.ana, "POST", "/v1/tasks", { id: randomUUID(), from: h.chat, goal })).chat.id as string, is = async (of: string) => (await h.a.ok(h.ana, "GET", `/v1/chats/${of}`)).chat.task
    const interrupt = async (of: string, words: string) => h.a.ok(h.ana, "POST", `/v1/chats/${of}/messages`, { id: randomUUID(), text: words, how: "interrupt", answer: (await h.a.messages(h.ana, of)).findLast((m) => m.from === "model")!.id })
    const first = await task('use run 1 {"command":"make"}')
    await h.open(first)
    await interrupt(first, "say Leave it")
    await until("what was written", async () => (await text(first)).includes("Leave it"))
    assert.deepEqual([(await h.cards("approval", first))[0]!.answer, (await h.cards("command", first)).length], ["withdrawn", 0])
    await h.a.ok(h.ana, "POST", `/v1/tasks/${first}/stop`)

    const second = await task('use run 1 {"command":"make"}'), q = await h.open(second)
    h.a.db(h.ana).prepare("INSERT INTO tasks_at_once (n) VALUES (1)").run()
    const other = await task("hang")
    await until("the other one", async () => (await is(other)).state === "running")
    await h.say(q, "once")
    await until("the command", async () => (await h.cards("command", second)).length === 1)
    await interrupt(second, "say Leave that too")
    await until("the command to be stopped", async () => (await h.cards("command", second))[0]!.state === "stopped")
  })

  test("words are no yes, and one for what the person took from the bot meanwhile does nothing", { tags: ["commands.ask", "commands.choose"] }, async (t) => {
    const h = await home(t, "ask"), command = tally(h.tally)
    await h.use({ command })
    const q = await h.open()
    await h.a.send(h.ana, h.chat, "say yes, go ahead")
    await until("the end of the question", async () => (await h.cards("approval"))[0]!.answer === "withdrawn")
    await h.a.answered(h.ana, h.chat)
    assert.equal(await h.say(q, "once"), "withdrawn")
    await h.use({ command })
    const second = await h.open()
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "contained" })
    assert.equal(await h.say(second, "always"), "withdrawn")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /changed what you may do, so nothing ran/)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.bot.id}/allowed`)).allowed, [])
    assert.equal(h.count(), 0)
  })

  test("what is forgotten goes from the command, what it printed and the question too", { tags: ["commands.ask"] }, async (t) => {
    const h = await home(t, "ask")
    await h.use({ command: "echo Tavira" })
    await h.say(await h.open(), "once")
    await h.a.answered(h.ana, h.chat)
    const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/memory`, { id: randomUUID(), text: "Tavira" })
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${memory.id}`)
    const [c] = await h.cards("command"), [q] = await h.cards("approval")
    assert.deepEqual([c!.text, c!.output, c!.rest, q!.value, q!.answer], [null, null, "lost", "", "once"])
  })

  test("what is still open has what was forgotten until it is over, and nothing is always allowed that has it", { tags: ["commands.ask"] }, async (t) => {
    const h = await home(t, "ask", { real: false, atFirstMs: 50 }), forget = async () => {
      const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/memory`, { id: randomUUID(), text: "Tavira" })
      await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${memory.id}`)
    }
    await h.use({ command: "echo Tavira" })
    await h.say(await h.open(), "always")
    await h.a.answered(h.ana, h.chat)
    const id = (await h.sync([])).run[0]!.id
    await h.use({ command: "echo Tavira again" })
    const q = await h.open()
    await forget()
    assert.deepEqual([(await h.open()).value, (await h.cards("command"))[0]!.text], ["echo Tavira again", "echo Tavira"])
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.bot.id}/allowed`)).allowed, [])
    await h.sync([{ id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    await h.say(q, "always") // which counts this once
    await h.a.answered(h.ana, h.chat)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.bot.id}/allowed`)).allowed, [])
    assert.equal((await h.cards("approval")).at(-1)!.answer, "once")
    const next = (await h.sync([])).run[0]!
    assert.equal(next.command, "echo Tavira again")
    await h.sync([{ id: next.id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    assert.deepEqual([(await h.cards("command")).map((c) => c.text), (await h.cards("approval")).map((x) => x.value)], [[null, null], ["", ""]])
  })

  test("one that ends after something was forgotten says that what it printed isn't kept", { tags: ["commands.run", "work.output"] }, async (t) => {
    const h = await home(t, "trusted", { real: false, atFirstMs: 50 }), code = /f-[0-9a-f]{8}/.exec(await h.run({ command: "x" }))![0]
    const id = (await h.cards("command"))[0]!.id
    await h.sync([])
    await h.sync([{ id, state: "running" }])
    const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/memory`, { id: randomUUID(), text: "Tavira" })
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${memory.id}`)
    await h.sync([{ id, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 6, head: "Tavira", tail: "" } }])
    assert.match(await h.run({ code }), /^exit 0\n\(What it printed is NOT KEPT/)
    const [c] = await h.cards("command")
    assert.deepEqual([c!.output, c!.rest], [null, "lost"])
  })

  test("a question outlives a restart: a yes runs it once, and the bot goes on", { tags: ["commands.restart", "commands.ask"] }, async (t) => {
    const h = await home(t, "ask")
    await h.use({ command: `${tally(h.tally)}; echo over` })
    const q = await h.open()
    await h.restart()
    assert.equal((await h.open()).id, q.id)
    h.a.db(h.ana).prepare("UPDATE messages SET starts = 2 WHERE state = 'writing'").run()
    const asked = (await h.a.messages(h.ana, h.chat)).at(-1)!
    assert.deepEqual([asked.from === "model" && asked.state, asked.from === "model" && asked.problem, h.count()], ["writing", undefined, 0])
    assert.deepEqual(await Promise.all([h.say(q, "once"), h.say(q, "always")]), ["once", "once"])
    const went = await h.a.answered(h.ana, h.chat)
    assert.deepEqual([went.id, went.state, (await h.a.messages(h.ana, h.chat)).length], [asked.id, "done", 2], "the same answer goes on")
    assert.equal(h.a.db(h.ana).prepare("SELECT starts FROM messages WHERE id = ?").get(asked.id)!.starts, 0, "what ran got it further")
    const code = /The person allowed it, and it runs now\. To see how it went, call this with the code (f-[0-9a-f]{8})/.exec(JSON.stringify(h.a.ai.asked.at(-1)!.messages))![1]
    assert.match(await h.run({ code }), /^exit 0\n<outside>\nover/)
    assert.equal(h.count(), 1)
    // A message takes it back also then, if it is one.
    await h.use({ command: tally(h.tally) })
    const second = await h.open()
    await h.restart()
    assert.equal((await h.a.call(h.ana, "POST", `/v1/chats/${h.chat}/messages`, { id: randomUUID(), text: " " })).status, 409)
    assert.equal((await h.open()).id, second.id)
    await h.a.send(h.ana, h.chat, "say never mind")
    await h.a.answered(h.ana, h.chat)
    assert.equal(await h.say(second, "once"), "withdrawn")
    assert.match(JSON.stringify(h.a.ai.asked.at(-1)!.messages), /wrote something instead of a yes/)
    // And so does a stop.
    await h.use({ command: tally(h.tally) })
    const third = await h.open()
    await h.restart()
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/stop`, { message: (await h.a.messages(h.ana, h.chat)).at(-1)!.id })
    assert.equal(await h.say(third, "once"), "withdrawn")
    assert.equal((await h.a.answered(h.ana, h.chat)).state, "stopped")
    assert.equal(h.count(), 1)
  })
})

describe("a task that asks before a command", { tags: ["commands.ask"] }, () => {
  const task = async (h: Awaited<ReturnType<typeof home>>, goal: string): Promise<string> => { const id = crypto.randomUUID(); await h.a.ok(h.ana, "POST", "/v1/tasks", { id, from: h.chat, goal }); return id }
  const state = async (h: Awaited<ReturnType<typeof home>>, id: string) => { const { state, why } = (await h.a.ok(h.ana, "GET", `/v1/chats/${id}`)).chat.task; return why ? `${state} ${why}` : state }

  test("it gives its place to another, and what it ran is there when it has one again", async (t) => {
    const h = await home(t, "ask"), command = tally(h.tally), four = await Promise.all([1, 2, 3, 4].map((n) => task(h, `use run 1 ${JSON.stringify({ command: `${command}; echo ${n}` })} // say all good ${n}`)))
    for (const id of four) await h.open(id)
    for (const id of four) assert.equal(await state(h, id), "waiting approval")
    const fifth = await task(h, "say hello")
    await until("the fifth", async () => (await state(h, fifth)) === "done")
    await h.say(await h.open(four[2]!), "once")
    await until("the third", async () => (await state(h, four[2]!)) === "done")
    await h.a.ok(h.ana, "POST", `/v1/tasks/${four[0]}/stop`)
    assert.equal((await h.cards("approval", four[0]))[0]!.answer, "withdrawn")
    assert.deepEqual([await state(h, four[0]!), await state(h, four[1]!), h.count()], ["stopped", "waiting approval", 1])
  })

  test("after a restart it still waits, and goes on with a yes", async (t) => {
    const h = await home(t, "ask"), id = await task(h, `use run 1 ${JSON.stringify({ command: tally(h.tally) })} // say all good`), q = await h.open(id)
    await h.restart()
    assert.equal(await state(h, id), "waiting approval")
    await h.say(q, "once")
    await until("its end", async () => (await state(h, id)) === "done")
    assert.equal(h.count(), 1)
  })

  test("it can't say that it is done while a command of its own runs", { tags: ["commands.long"] }, async (t) => {
    const h = await home(t, "trusted", { atFirstMs: 200 }), id = await task(h, `use run 1 ${JSON.stringify({ command: pause(100) })} // say all good`)
    await until("the refusal", () => JSON.stringify(h.a.ai.asked.at(-1)?.messages ?? "").includes("A command of yours hasn't ended"))
    // Whoever looks at it from the chat sees why it couldn't end yet.
    h.a.ai.next.push({ name: "tasks", input: { code: `t-${id.slice(0, 8)}` } })
    await h.a.send(h.ana, h.chat, "How is it?")
    const look = (await h.a.answered(h.ana, h.chat)).text
    assert.match(look, /Its last steps: .*end_task \(refused, because: "A command of yours hasn't ended: \[?f-[0-9a-f]{8}\]?\. Wait for it, or stop it, before you end the task\."\)/)
    await h.a.ok(h.ana, "POST", `/v1/tasks/${id}/stop`)
    await until("its command to end", async () => (await h.cards("command", id))[0]?.state === "stopped")
  })
})

describe("commands in work that another bot handed over", { tags: ["bot.hand-over"] }, () => {
  /** Nova does it for Ana's first bot. `first` and `second`: what each may do. `web`: whether each may use the web. */
  async function handed(t: TestContext, first: Bot["commands"], second: Bot["commands"], allowed: boolean, more: object = {}, web = [false, false], before: (h: Awaited<ReturnType<typeof home>>, nova: string) => void = () => {}) {
    const h = await home(t, "trusted"), { a, ana, bot } = h, nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot
    const may = (id: string, level: Bot["commands"]) => { a.db(ana).prepare("UPDATE bots SET commands = ? WHERE id = ?").run(level, id) }
    may(nova.id, second)
    before(h, nova.id)
    for (const [n, id] of [bot.id, nova.id].entries()) a.db(ana).prepare("UPDATE bots SET web = ? WHERE id = ?").run(Number(web[n]), id)
    const { handing } = allowed ? await a.ok(ana, "POST", "/v1/handing", { giver: bot.id, doer: nova.id, of: "commands" }) : { handing: undefined }
    // Without an exception, a bot that may do nothing for a task can't start one, so then it could until just now.
    if (allowed && second !== "off") may(bot.id, first)
    const { ask } = a.ai
    a.ai.ask = async (r) => { if (r.system.startsWith("You are Nova")) may(bot.id, first); return ask(r) }
    a.ai.next.push({ name: "start_task", input: { title: "Count", goal: `use run 1 ${JSON.stringify({ command: tally(h.tally), ...more })} // say all good`, bot: "Nova" } })
    await a.send(ana, h.chat, "Hand it over")
    let id = ""
    await until("the task", async () => (id = (await a.ok(ana, "GET", "/v1/tasks")).tasks[0]?.id ?? "") !== "")
    const task = async () => (await a.ok(ana, "GET", `/v1/chats/${id}`)).chat.task
    return { ...h, id, nova, exception: handing?.id as string, task, over: () => until("its end", async () => (await task()).ended !== null) }
  }

  test("they run only if both bots may, or the person made an exception, which the task then says", async (t) => {
    for (const [first, second, allowed, runs, says] of [["trusted", "trusted", false, 1, []], ["off", "trusted", false, 0, []], ["trusted", "off", false, 0, []], ["off", "trusted", true, 1, ["commands"]], ["off", "off", true, 0, []]] as const) {
      const h = await handed(t, first, second, allowed)
      await h.over()
      assert.deepEqual([h.count(), (await h.task()).allowed], [runs, says], `${first}, ${second}, ${allowed}`)
    }
  })

  test("one of them has to ask, so the person is asked, for this once, this chat or all work between these two", async (t) => {
    const h = await handed(t, "ask", "trusted", false), q = await h.open(h.id)
    assert.deepEqual([q.title, q.may, q.giver !== undefined], ["For Fenir, Nova wants to run a command on Fenir’s computer.", ["once", "chat", "always"], true])
    await h.say(q, "chat")
    await h.over()
    assert.equal(h.count(), 1)
  })

  test("one that runs in a box but has to be asked about says so, with its sites apart from the command", { tags: ["commands.ask", "commands.box"] }, async (t) => {
    const h = await handed(t, "ask", "contained", false, { sites: ["two.test", "one.test"] }), q = await h.open(h.id)
    assert.deepEqual([q.of, q.command, q.boxed, q.title], ["command", tally(h.tally), true, "For Fenir, Nova wants to run a command on Fenir’s computer that reaches one.test, two.test."])
    const other = await handed(t, "ask", "trusted", false)
    assert.equal((await other.open(other.id)).boxed, undefined)
  })

  test("always on another computer is for exactly that command and what it reaches there", { tags: ["commands.ask", "commands.box", "computers.run"] }, async (t) => {
    const runner = randomUUID(), before = (h: Awaited<ReturnType<typeof home>>, nova: string) => {
      h.a.server.db.prepare("INSERT INTO runners (id, person, name, platform, fingerprint) VALUES (?, ?, 'Studio', 'linux', 'x')").run(runner, h.ana.person)
      for (const bot of [h.bot.id, nova]) h.a.db(h.ana).prepare("INSERT INTO allowed (bot, chat, of, value, title, at) VALUES (?, NULL, 'command', ?, 'x', 1)").run(bot, onComputer(tally(h.tally), "Studio", "any public site"))
    }
    const h = await handed(t, "ask", "contained", false, { machine: "Studio", sites: ["192.168.1.5"] }, [true, true], before), q = await h.open(h.id)
    assert.deepEqual([q.of, q.value, (await h.cards("command", h.id)).length], ["command", onComputer(tally(h.tally), "Studio", "192.168.1.5, any public site"), 0])
    await h.say(q, "once")
    await until("the command", async () => (await h.cards("command", h.id)).length === 1)
  })

  test("its box reaches public sites only while both may use the web, and a question about it says so", { tags: ["commands.ask", "commands.box"] }, async (t) => {
    for (const web of [[true, true], [true, false], [false, true]]) {
      const h = await handed(t, "ask", "contained", false, { sites: ["one.test", "192.168.1.5"] }, web), q = await h.open(h.id), both = web[0] && web[1]
      assert.deepEqual([q.title, q.web], [`For Fenir, Nova wants to run a command on Fenir’s computer that reaches 192.168.1.5, ${both ? "any public site" : "one.test"}.`, both ? true : undefined], String(web))
      await h.say(q, "declined")
      await h.over()
    }
  })

  test("what was asked about a command says none of its sites once they are forgotten, answered before or after", { tags: ["commands.ask", "memory.forget"] }, async (t) => {
    for (const [hers, of] of [["ask", "command"], ["contained", "site"]] as const) for (const first of [true, false]) {
      const h = await handed(t, hers, "contained", false, { sites: ["tavira.test"] }), q = await h.open(h.id), at = `/v1/bots/${q.giver}/memory`, answer = () => h.say(q, "declined")
      assert.deepEqual([q.of, /tavira/.test(q.title)], [of, true])
      if (first) await answer()
      const { memory } = await h.a.ok(h.ana, "POST", at, { id: randomUUID(), text: "Tavira" })
      await h.a.ok(h.ana, "DELETE", `${at}/${memory.id}`)
      if (!first) await answer()
      const all = h.a.db(h.ana).prepare("SELECT value, title FROM approvals").all()
      assert.deepEqual(all.map((x) => ({ ...x })), [{ value: "", title: "For Fenir, Nova wants to run a command." }])
    }
  })

  test("a yes to a site is none to a command that the first bot has to ask about by then", { tags: ["commands.ask"] }, async (t) => {
    for (const change of ["level", "exception"] as const) {
      const h = await handed(t, change === "level" ? "trusted" : "ask", "contained", change === "exception", { sites: ["one.test"] }), q = await h.open(h.id)
      assert.equal(q.of, "site")
      if (change === "level") h.a.db(h.ana).prepare("UPDATE bots SET commands = 'ask' WHERE id = ?").run(h.bot.id) // so that the question is still there
      else await h.a.ok(h.ana, "DELETE", `/v1/handing/${h.exception}`)
      await h.say(q, "once")
      await h.over()
      assert.deepEqual([h.count(), await h.cards("command", h.id)], [0, []], change)
    }
  })

  test("an exception that is taken back while the person is asked counts no more, whatever they say then", async (t) => {
    const h = await handed(t, "off", "ask", true), q = await h.open(h.id)
    await h.a.ok(h.ana, "DELETE", `/v1/handing/${h.exception}`)
    await h.say(q, "once")
    await h.over()
    assert.deepEqual([h.count(), (await h.task()).allowed], [0, []])
  })
})

describe("a bot whose commands are in a box", () => {
  test("they change its chat's folder and nothing else, and it isn't asked about", { tags: ["commands.box"], timeout: 60_000 }, async (t) => {
    const h = await home(t, "contained"), outside = path.join(h.at, "outside")
    const to = (file: string) => (windows ? `Set-Content -LiteralPath '${file}' x` : `echo x > '${file}'`)
    assert.match(await h.run({ command: to("inside") }), /^exit 0/)
    assert.match(await h.run({ command: windows ? "Get-Content inside" : "cat inside" }), /^exit 0\n<outside>\nx/)
    await h.run({ command: to(outside) }) // it can seem to work, in a folder that only the box has
    assert.equal(fs.existsSync(outside), false)
    assert.deepEqual([(await h.cards("command")).map((c) => c.boxed), await h.cards("approval")], [[true, true, true], []])
  })

  test("while it may use the web it reaches public sites unasked, and is asked about the home", { tags: ["commands.box"] }, async (t) => {
    const h = await home(t, "contained", { real: false }), next = async () => { let sent: SyncResponse["run"] = []; await until("it to be sent", async () => (sent = (await h.sync([])).run).length === 1); return sent[0]! }
    await h.use({ command: "npm install", sites: ["registry.npmjs.org", ...Array.from({ length: 30 }, (_, i) => `s${i}.example.org`)] })
    const one = await next()
    assert.deepEqual([one.web, one.hosts, await h.cards("approval")], [true, [], []])
    assert.equal((await h.cards("command"))[0]!.web, true)
    await h.sync([{ id: one.id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    await h.a.answered(h.ana, h.chat)
    await h.use({ command: "x", sites: ["192.168.1.5", "example.org"] })
    const q = await h.open()
    assert.deepEqual([q.value, q.web], ["192.168.1.5", true])
    assert.match(q.title, /reaches 192\.168\.1\.5 and can reach any public site\.$/) // also what a notice says, and that can be answered where it arrives
    // Turned off while the question is open, a yes to that is none to the web.
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { web: false })
    await h.say(q, "once")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /turned the web off/)
    assert.equal((await h.cards("command")).length, 1)
  })

  test("one that waits for its computer doesn't start with the web once that is turned off", { tags: ["commands.box"] }, async (t) => {
    const h = await home(t, "contained", { real: false })
    await h.use({ command: "npm install" })
    await until("it to wait", async () => (await h.cards("command")).length === 1)
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { web: false })
    assert.deepEqual((await h.sync([])).run, [])
    assert.match((await h.a.answered(h.ana, h.chat)).text, /turned the web off/)
  })

  test("without the web it asks for a site, and has those that were allowed", { tags: ["commands.box"] }, async (t) => {
    const h = await home(t, "contained", { real: false })
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { web: false })
    await h.use({ command: "npm install", sites: ["https://registry.npmjs.org/left-pad", "Example.org"] })
    const q = await h.open()
    assert.deepEqual([q.of, q.value, q.command], ["site", "example.org registry.npmjs.org", "npm install"])
    await h.say(q, "always")
    let sent: SyncResponse["run"] = []
    await until("it to be sent", async () => (sent = (await h.sync([])).run).length === 1)
    assert.deepEqual([sent[0]!.level, sent[0]!.hosts, sent[0]!.command, sent[0]!.job], ["contained", ["example.org", "registry.npmjs.org"], "npm install", h.chat])
    await h.sync([{ id: sent[0]!.id, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 2, head: "ok", tail: "" } }])
    await h.a.answered(h.ana, h.chat)
    await h.use({ command: "curl example.org", sites: ["example.org"] })
    await until("the next", async () => (sent = (await h.sync([])).run).length === 1)
    assert.deepEqual(sent[0]!.hosts, ["example.org"])
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.bot.id}/allowed`)).allowed.map((x: { value: string }) => x.value), ["example.org", "registry.npmjs.org"])
    // Nobody knows how it ended, and on this computer it could only change its folder. So the bot looks there and at the site, and nobody is asked.
    await h.sync([{ id: sent[0]!.id, state: "running" }])
    await h.sync([], "another")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /^Nobody knows how it ended, because the computer lost its record of it\..*look there and in the folder before you run anything again/)
  })

  test("a site that is taken back while another is asked about isn't reached", { tags: ["commands.box"] }, async (t) => {
    const h = await home(t, "contained", { real: false })
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { web: false })
    await h.use({ command: "x", sites: ["one.test"] })
    await h.say(await h.open(), "always")
    let sent: SyncResponse["run"] = []
    await until("it to be sent", async () => (sent = (await h.sync([])).run).length === 1)
    await h.sync([{ id: sent[0]!.id, state: "settled", outcome: { kind: "ended", exitCode: 0 } }])
    await h.a.answered(h.ana, h.chat)
    await h.use({ command: "y", sites: ["one.test", "two.test"] })
    const q = await h.open()
    assert.equal(q.value, "two.test")
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/allowed`, { of: "site", value: "one.test" })
    await h.say(q, "once")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /took back that it may reach one\.test, so this didn't run/)
    assert.equal((await h.cards("command")).length, 1)
  })

  test("nobody but the owner gets more than a box, whatever is saved for their bot", { tags: ["commands.box", "commands.choose"] }, async (t) => {
    const h = await home(t, "trusted", { role: "member", real: false })
    h.a.person("Olga", "owner")
    assert.equal((await h.a.call(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "ask" })).status, 409)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `/v1/bots/${h.bot.id}/allowed`)).commands, ["off", "contained"])
    await h.use({ command: "id" })
    let sent: SyncResponse["run"] = []
    await until("it to be sent", async () => (sent = (await h.sync([])).run).length === 1)
    assert.equal(sent[0]!.level, "contained")
  })
})

test("where Fenir and its commands have one account, not even the owner's bots get more than a box", { tags: ["commands.box", "commands.choose"] }, async (t) => {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana)
  openPairing(a.server).local(ana.person, "home", process.platform)
  const { commands, boxed } = await a.ok(ana, "GET", `/v1/bots/${bot!.id}/allowed`)
  assert.deepEqual(commands, ["off", "contained"])
  assert.match(boxed, /same account/)
  assert.equal((await a.call(ana, "PATCH", `/v1/bots/${bot!.id}`, { commands: "trusted" })).status, 409)
  // One that was allowed more before Fenir was moved here is held in too, and isn't asked about in vain.
  a.db(ana).prepare("UPDATE bots SET commands = 'ask'").run()
  const chat = await a.chat(ana)
  a.ai.next.push({ name: "run", input: { command: "id" } })
  await a.send(ana, chat, "Go on")
  await until("the command", () => a.db(ana).prepare("SELECT 1 FROM commands WHERE command ->> 'level' = 'contained'").get() !== undefined)
})

describe("a command that nobody knows the end of", { tags: ["commands.doubt"] }, () => {
  test("outside a box, the person says whether it happened, and it runs again only if they say so", async (t) => {
    const h = await home(t, "trusted", { real: false })
    let sent: SyncResponse["run"] = []
    const lose = async (record: string) => {
      await until("it to be sent", async () => (sent = (await h.sync([], record)).run).length === 1)
      await h.sync([{ id: sent[0]!.id, state: "running" }], record)
      await h.sync([], `${record}x`)
      return h.open()
    }
    await h.use({ command: "restart-the-nas" })
    const q = await lose("a"), first = sent[0]!.id
    assert.deepEqual([q.of, q.command, q.may], ["doubt", "restart-the-nas", ["happened", "again"]])
    await h.say(q, "again")
    const second = await lose("ax")
    assert.notEqual(sent[0]!.id, first)
    assert.equal(sent[0]!.command, "restart-the-nas")
    await h.say(second, "happened")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /The person says that it did what it was to do\. Don't run it again/)
    assert.deepEqual((await h.sync([], "axx")).run, [])
    assert.deepEqual((await h.cards("command")).map((c) => c.state), ["unknown", "unknown"])
    // Its first code leads to what it was run as again.
    assert.match(await h.run({ code: `f-${first.slice(0, 8)}` }), /The person says that it did what it was to do/)
  })

  test("a bot that only looks hears it at once, and the person isn't asked", { tags: ["commands.look"] }, async (t) => {
    const h = await home(t, "trusted", { real: false, atFirstMs: 50 }), code = /f-[0-9a-f]{8}/.exec(await h.run({ command: "restart-the-nas" }))![0], sent = (await h.sync([])).run
    await h.sync([{ id: sent[0]!.id, state: "running" }])
    await h.sync([], "other")
    assert.match(await h.run({ code, minutes: 0 }), /^Nobody knows how it ended[^]*To ask the person what to do about it, call this with the code/)
    assert.deepEqual(await h.cards("approval"), [])
    await h.use({ code })
    assert.equal((await h.open()).of, "doubt")
  })

  test("in a box that reached sites, the bot hears that something may have been sent there", async (t) => {
    const h = await home(t, "contained", { real: false, atFirstMs: 50 }), code = /f-[0-9a-f]{8}/.exec(await h.run({ command: "post it" }))![0], sent = (await h.sync([])).run
    assert.equal(sent[0]!.web, true)
    await h.sync([{ id: sent[0]!.id, state: "running" }])
    await h.sync([], "other")
    assert.match(await h.run({ code }), /^Nobody knows how it ended[^]*it may have sent something to a site/)
  })

  test("one that was forgotten isn't offered again", async (t) => {
    const h = await home(t, "trusted", { real: false, atFirstMs: 50 })
    const code = /f-[0-9a-f]{8}/.exec(await h.run({ command: "restart Tavira" }))![0], sent = (await h.sync([])).run
    await h.sync([{ id: sent[0]!.id, state: "running" }])
    await h.sync([], "other")
    const { memory } = await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/memory`, { id: randomUUID(), text: "Tavira" })
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${memory.id}`)
    assert.match(await h.run({ code }), /^Nobody knows how it ended, and what it was is forgotten/)
    assert.deepEqual(await h.cards("approval"), [])
  })
})
