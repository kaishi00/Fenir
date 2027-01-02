// Other machines that the owner's bots run commands on, with a real SSH server on this computer as one.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Bot, Did, MachineLook } from "@fenir/protocol"
import { openAsks } from "../../runner/src/asks.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { openMachines } from "../../runner/src/ssh.ts"
import { folder, lines, tally, until } from "../../runner/test/helpers.ts"
import { machine, noMachine } from "../../runner/test/machine.ts"
import { openPairing } from "../src/pairing.ts"
import type { Role } from "../src/storage.ts"
import { app, model } from "./app.ts"

type Card<K extends Did["kind"]> = Extract<Did, { kind: K }>
const skip = noMachine

/** Ana's Fenir and a machine that lets it in. */
async function home(t: TestContext, level: Bot["commands"], role: Role = "owner", own: { here?: boolean; account?: boolean } = {}) {
  const m = await machine(t), a = await app(t, { memory: true, atFirstMs: 20_000 }), ana = a.person("Ana", role), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const kind = role === "owner" ? "local" : "household", pairing = openPairing(a.server), handed = own.account === false ? undefined : pairing.handOver(kind), secret = pairing.local(ana.person, "home", process.platform, kind).secret ?? handed!
  const at = folder(t), { ask } = a.ai, address = { host: "127.0.0.1", port: m.port, user: m.user }
  a.db(ana).prepare("UPDATE bots SET commands = ?").run(level)
  const stops: (() => Promise<void>)[] = []
  const runs = () => {
    const closing = new AbortController(), asks = openAsks({ address: a.base, secret, can: { machines: openMachines({ dir: at, shared: role !== "owner", own: () => (own.here ? [m.key] : []) }).doing } }), loop = runLoop({ address: a.base, secret, records: openRecords(path.join(at, "records")), closing: closing.signal, log: () => {} })
    stops.push(async () => { closing.abort(); await asks.close(); await loop })
  }
  runs()
  t.after(() => Promise.all(stops.map((stop) => stop())))
  a.ai.ask = async (r) => { await new Promise((f) => setTimeout(f, 20)); return ask(r) }
  const cards = async <K extends Did["kind"]>(kind: K, of = chat) => (await a.messages(ana, of)).flatMap((x) => (x.from === "model" ? x.did ?? [] : [])).filter((d): d is Card<K> => d.kind === kind)
  const h = {
    a, ana, bot, chat, m, at, cards, address, tally: path.join(at, "tally"),
    count: () => lines(h.tally).length,
    look: async (): Promise<MachineLook> => (await a.ok(ana, "POST", "/v1/machine-looks", address)).look,
    /** Added as a person would: looked at, let in, looked at again. */
    async add(name = "nas") {
      const first = await h.look()
      if (!first.in) m.let(first.line!)
      const { key } = await h.look()
      return (await a.ok(ana, "POST", "/v1/machines", { id: randomUUID(), name, ...address, key })).machine
    },
    use: async (input: object, of = chat) => { a.ai.next.push({ name: "run", input }); await a.send(ana, of, "Go on") },
    said: async (of = chat): Promise<string> => (await a.answered(ana, of)).text,
    run: async (input: object, of = chat): Promise<string> => { await h.use(input, of); return h.said(of) },
    open: async (of = chat): Promise<Card<"approval">> => { let q: Card<"approval"> | undefined; await until("the question", async () => (q = (await cards("approval", of)).findLast((x) => x.answer === "open")) !== undefined); return q! },
    say: (q: Card<"approval">, answer: string) => a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer }),
    allowed: async () => (await a.ok(ana, "GET", `/v1/bots/${bot.id}/allowed`)).allowed,
    async restart() { await a.stop(); await a.start(); runs() }, // the one before goes on asking where the server was, since one that closes ends its commands
  }
  return h
}
/** What the model was told of the tool the last time. */
const tool = (h: Awaited<ReturnType<typeof home>>) => h.a.ai.asked.at(-1)!.tools.find((x) => x.name === "run")! as unknown as { input: { properties: Record<string, { enum?: string[] }> } }

describe("other machines", { skip }, () => {
  test("Fenir's own computer is one for bots that may leave the box there, and for no other, whatever was allowed before", { tags: ["machine.here"] }, async (t) => {
    const own = { here: true }, h = await home(t, "ask", "owner", own)
    assert.equal((await h.look()).here, true)
    assert.equal((await h.add("home")).here, true)
    await h.use({ command: tally(h.tally), machine: "home" })
    await h.say(await h.open(), "always")
    await h.said()
    assert.equal(h.count(), 1)
    assert.deepEqual(tool(h).input.properties.machine!.enum, ["home"])
    // Back in the box: what was allowed for good counts for nothing, and it hears of no such machine.
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "contained" })
    assert.match(await h.run({ command: tally(h.tally), machine: "home" }), /stay in a box there/)
    assert.deepEqual([h.count(), tool(h).input.properties.machine], [1, undefined])
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "trusted" })
    assert.doesNotMatch(await h.run({ command: tally(h.tally), machine: "home" }), /box/)
    assert.equal(h.count(), 2)
  })

  test("work that one bot hands to another asks there unless both may do all, and a yes for good is for these two", { tags: ["machine.ask", "bot.hand-over", "commands.ask"] }, async (t) => {
    const h = await home(t, "contained")
    await h.add()
    const nova = (await h.a.ok(h.ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot, may = (bot: string, level: Bot["commands"]) => h.a.db(h.ana).prepare("UPDATE bots SET commands = ? WHERE id = ?").run(level, bot)
    may(nova.id, "trusted")
    const all = async () => (await h.cards("task")).map((x) => x.task), hand = async (title: string) => {
      const before = await all()
      h.a.ai.next.push({ name: "start_task", input: { title, goal: `use run 1 ${JSON.stringify({ command: tally(h.tally), machine: "nas" })} // say ${title}`, bot: "nova" } })
      await h.a.send(h.ana, h.chat, `Hand over ${title}`)
      await until("the task", async () => (await all()).length > before.length)
      return (await all()).find((x) => !before.includes(x))!
    }
    // Nova alone wouldn't ask. For a bot that stays in the box she does.
    const first = await hand("First"), q = await h.open(first)
    assert.deepEqual([q.of, q.value, q.giver, h.count()], ["machine", "nas", h.bot.id, 0])
    assert.match(q.title, new RegExp(`^For ${h.bot.name}, Nova wants to run a command on nas`))
    await h.say(q, "always")
    await until("the first", async () => h.count() === 1)
    const second = await hand("Second")
    await until("the second", async () => h.count() === 2)
    assert.deepEqual(await h.cards("approval", second), [])
    // That yes was for the two, not for the first one's own chats.
    await h.use({ command: tally(h.tally), machine: "nas" })
    const own = await h.open()
    assert.deepEqual([own.giver, h.count()], [undefined, 2])
    await h.say(own, "declined")
    // A bot that may run nothing is no way to a machine through another one either.
    const { ask } = h.a.ai
    await until("the end of the second", async () => (await h.a.messages(h.ana, second)).some((m) => m.from === "model" && m.state === "done")) // what Nova still asks for that isn't for the third
    h.a.ai.ask = async (r) => { if (r.system.startsWith("You are Nova")) may(h.bot.id, "off"); return ask(r) } // a bot that may do none of it can't hand it over
    const third = await hand("Third")
    await until("the end", async () => (await h.a.messages(h.ana, third)).some((m) => m.from === "model" && m.state === "done"))
    assert.deepEqual([h.count(), await h.cards("approval", third)], [2, []])
  })

  test("one that is put in the box while it asks gets no command there from a yes that comes after", { tags: ["machine.here"] }, async (t) => {
    const h = await home(t, "ask", "owner", { here: true })
    await h.add("home")
    await h.use({ command: tally(h.tally), machine: "home" })
    const q = await h.open()
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "contained" })
    await h.a.call(h.ana, "POST", `/v1/approvals/${q.id}`, { answer: "always" })
    await h.said()
    assert.equal(h.count(), 0)
  })

  test("a machine that turns out to be Fenir's own computer when its new identity is confirmed is closed to bots in the box", { tags: ["machine.here", "machine.identity"] }, async (t) => {
    const own = { here: false }, h = await home(t, "contained", "owner", own), nas = await h.add()
    assert.equal(nas.here, undefined)
    own.here = true
    assert.equal((await h.a.ok(h.ana, "POST", `/v1/machines/${nas.id}/key`, { key: h.m.key })).machine.here, true)
    assert.match(await h.run({ command: tally(h.tally), machine: "nas" }), /stay in a box there/)
    assert.equal(h.count(), 0)
  })

  test("where commands have no account of their own, it can't be added", { tags: ["machine.here"] }, async (t) => {
    const h = await home(t, "contained", "owner", { here: true, account: false }), { status, body } = await h.a.call(h.ana, "POST", "/v1/machine-looks", h.address)
    assert.equal(status, 409)
    assert.match(body.error, /the computer that Fenir runs on\. On this computer Fenir and its commands have the same account/)
  })

  test("a person sees who answers, lets Fenir in, and only then the machine is added", { tags: ["machine.add"] }, async (t) => {
    const h = await home(t, "contained"), first = await h.look()
    assert.deepEqual([first.key, first.in, /^ssh-ed25519 \S+ fenir@/.test(first.line!)], [h.m.key, false, true])
    const add = (more: object) => h.a.call(h.ana, "POST", "/v1/machines", { id: randomUUID(), name: "nas", ...h.address, key: first.key, ...more })
    assert.match((await add({})).body.error, /doesn't let Fenir in yet/)
    h.m.let(first.line!)
    assert.match((await add({ key: `ssh-ed25519 ${"A".repeat(68)}` })).body.error, /another identity/)
    assert.match((await add({ name: "../x" })).body.error, /1 to 40/)
    for (const host of ["-oProxyCommand=touch /tmp/x", "a b", "$(id)"]) assert.equal((await add({ host })).status, 400, host)
    const nas = await h.add()
    assert.deepEqual([nas.name, nas.fingerprint, nas.plain], ["nas", first.fingerprint, undefined])
    assert.match((await add({ name: "NAS" })).body.error, /already/)
    assert.deepEqual((await h.a.ok(h.ana, "GET", "/v1/machines")).machines, [nas])
  })

  test("the owner's own SSH knows it, also where its programs end lines as on Windows", { tags: ["machine.identity"] }, async (t) => {
    const h = await home(t, "contained"), bin = folder(t), known = path.join(bin, "known"), old = process.env.PATH, real = (name: string) => old!.split(path.delimiter).map((d) => path.join(d, name)).find((x) => fs.existsSync(x))!
    fs.writeFileSync(path.join(bin, "ssh"), `#!/bin/sh\n[ "$1" = -G ] || exec '${real("ssh")}' "$@"\nprintf 'hostname 127.0.0.1\\r\\nport ${h.m.port}\\r\\nuserknownhostsfile ${known}\\r\\n'\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(bin, "ssh-keygen"), `#!/bin/sh\n'${real("ssh-keygen")}' "$@" | awk '{ printf "%s\\r\\n", $0 }'\n`, { mode: 0o755 })
    process.env.PATH = `${bin}${path.delimiter}${old}`
    t.after(() => { process.env.PATH = old })
    assert.equal((await h.look()).before, undefined)
    fs.writeFileSync(known, `[127.0.0.1]:${h.m.port} ${h.m.key}\n`)
    assert.equal((await h.look()).before, "same")
    await h.m.other()
    assert.equal((await h.look()).before, "other")
  })

  test("a bot in a box asks for each command there, and after always on this machine it doesn't", { tags: ["machine.ask"] }, async (t) => {
    const h = await home(t, "contained"), command = `${tally(h.tally)}; pwd`
    await h.a.send(h.ana, h.chat, "say hello")
    await h.said()
    assert.equal(tool(h).input.properties.machine, undefined, "without one there is nothing to tell")
    const nas = await h.add()
    await h.use({ command, machine: "nas" })
    const q = await h.open()
    assert.deepEqual([q.of, q.value, q.command, q.may, h.count()], ["machine", "nas", command, ["once", "chat", "always"], 0])
    assert.match(q.title, / wants to run a command on nas\.$/)
    assert.deepEqual(tool(h).input.properties.machine!.enum, ["nas"])
    await h.say(q, "once")
    assert.equal(await h.said(), `exit 0\n<outside>\n${h.m.home}\n\n</outside>`)
    assert.deepEqual((await h.cards("command")).map((c) => [c.machine, c.boxed, c.state, c.code]), [["nas", false, "ended", 0]])
    await h.use({ command, machine: "nas" })
    await h.say(await h.open(), "always")
    await h.said()
    await h.run({ command: "true", machine: "nas" })
    assert.equal((await h.cards("approval")).length, 2)
    assert.deepEqual((await h.allowed()).map((x: any) => [x.of, x.value]), [["machine", "nas"]])
    // It was for the machine, and not for this computer.
    assert.equal((await h.cards("command")).every((c) => c.machine === "nas"), true)
    // Another one of the same name begins anew.
    await h.a.ok(h.ana, "DELETE", `/v1/machines/${nas.id}`)
    assert.deepEqual(await h.allowed(), [])
    assert.match(await h.run({ command, machine: "nas" }), /no machine of this name/)
    await h.add()
    await h.use({ command, machine: "nas" })
    await h.say(await h.open(), "declined")
    assert.match(await h.said(), /said no, so nothing ran/)
    assert.equal(h.count(), 2)
  })

  test("a yes doesn't reach a machine that was put in place of the one that was asked about", { tags: ["machine.ask", "machine.identity"] }, async (t) => {
    const h = await home(t, "ask"), nas = await h.add()
    await h.use({ command: tally(h.tally), machine: "nas" })
    const q = await h.open()
    await h.a.ok(h.ana, "DELETE", `/v1/machines/${nas.id}`)
    await h.add()
    await h.say(q, "always")
    assert.match(await h.said(), /was removed from Fenir meanwhile/)
    assert.deepEqual([h.count(), await h.allowed()], [0, []])
  })

  test("a name that isn't one never means Fenir's own computer, and names that differ only in their case are one", { tags: ["machine.ask"] }, async (t) => {
    const h = await home(t, "trusted")
    await h.add("Étage")
    for (const machine of ["", " ", 5]) assert.match(await h.run({ command: tally(h.tally), machine }), /"machine" is the name of one/)
    assert.equal(h.count(), 0)
    assert.match(await h.run({ command: tally(h.tally), machine: "étage", give: ["x"] }), /^exit 0[^]*No file was given\. This ran on Étage/)
    await assert.rejects(h.add("E\u0301TAGE"), /already/)
  })

  test("one that is away gets its command once it is back, unless the machine was removed or the command stopped", { tags: ["machine.lost"] }, async (t) => {
    const h = await home(t, "trusted"), nas = await h.add(), last = async () => (await h.cards("command")).at(-1)!
    const waits = async () => {
      h.m.cut(true)
      await h.use({ command: tally(h.tally), machine: "nas" })
      await until("it to wait", async () => /nas is out of reach\. It begins there/.test((await h.cards("command")).at(-1)?.why ?? ""))
      const c = await last()
      assert.equal(c.began, undefined, "it doesn't run yet")
      assert.ok(!("timeoutMs" in JSON.parse(h.a.db(h.ana).prepare("SELECT command FROM commands WHERE id = ?").get(c.id)!.command as string)), "and nothing will end it for its length")
      return c
    }
    // Its watcher is lost, and the person stops it before the next one is there.
    const first = await waits()
    execFileSync("pkill", ["-KILL", "-f", path.join(h.at, "records", first.id)])
    await h.a.ok(h.ana, "POST", `/v1/chats/${h.chat}/commands/${first.id}/stop`, {})
    h.m.back()
    await until("its end", async () => (await last()).state === "stopped")
    await h.said()
    await waits()
    await h.a.ok(h.ana, "DELETE", `/v1/machines/${nas.id}`)
    h.m.back()
    await until("its end", async () => (await last()).state === "stopped")
    await h.said()
    assert.equal(h.count(), 0)
    await h.add()
    const third = await waits()
    execFileSync("pkill", ["-KILL", "-f", path.join(h.at, "records", third.id)])
    h.m.back()
    await until("its end", async () => (await last()).state === "ended")
    assert.equal(h.count(), 1)
  })

  test("what the person took back while a machine was away counts as soon as it is there", { tags: ["machine.lost", "machine.ask"] }, async (t) => {
    await Promise.all((["trusted", "contained"] as const).map(async (level) => {
      const h = await home(t, level), last = async () => (await h.cards("command")).at(-1)!
      await h.add()
      if (level === "contained") { await h.use({ command: "true", machine: "nas" }); await h.say(await h.open(), "always"); await h.said() }
      h.m.cut(true)
      await h.use({ command: tally(h.tally), machine: "nas" })
      await until("it to wait", async () => /begins there/.test((await last())?.why ?? ""))
      // Straight in the database, so that nobody tells the computer before the machine is back.
      h.m.back()
      if (level === "trusted") h.a.db(h.ana).prepare("UPDATE bots SET commands = 'off'").run()
      else h.a.db(h.ana).prepare("DELETE FROM allowed").run()
      await until("its end", async () => (await last())?.state === "stopped")
      assert.equal(h.count(), 0, level)
      await h.said()
    }))
    // One that the person allowed by itself still goes there.
    const h = await home(t, "contained")
    await h.add()
    h.m.cut(true)
    await h.use({ command: tally(h.tally), machine: "nas" })
    await h.say(await h.open(), "once")
    await until("it to wait", async () => /begins there/.test((await h.cards("command"))[0]?.why ?? ""))
    h.m.back()
    await until("its end", async () => (await h.cards("command"))[0]!.state === "ended")
    assert.equal(h.count(), 1)
  })

  test("a stop that a machine hasn't confirmed stays open until the person doesn't wait for it any more, and still goes there", { tags: ["machine.lost"] }, async (t) => {
    const h = await home(t, "trusted"), card = async () => (await h.cards("command"))[0]!
    await h.add()
    await h.use({ command: `${tally(h.tally)}; sleep 300`, machine: "nas" })
    await until("it to run", () => h.count() === 1)
    const { id } = await card(), stop = (body: object) => h.a.call(h.ana, "POST", `/v1/chats/${h.chat}/commands/${id}/stop`, body)
    await until("it to be known here", () => fs.existsSync(path.join(h.at, "records", id, "there.json")))
    const pid = Number(fs.readFileSync(path.join(h.m.folder(id), "run", "pid"), "utf8"))
    h.m.cut(true)
    await until("it to be away", async () => /out of reach/.test((await card()).why ?? ""))
    assert.equal((await stop({ wait: false })).status, 409)
    await stop({})
    assert.match((await card()).why!, /It is stopped there as soon as it is back/)
    assert.deepEqual([(await card()).state, (await card()).stopping], ["running", true])
    await until("the runner to know", () => fs.existsSync(path.join(h.at, "records", id, "stop.json")))
    assert.equal((await stop({ wait: false })).status, 200)
    assert.equal((await card()).state, "unknown")
    process.kill(pid, 0)
    h.m.back()
    await until("it to end there", () => { try { process.kill(pid, 0); return false } catch { return true } })
  })

  test("one that nobody knows the end of isn't offered again where the bot may run nothing now, or another machine has its name", { tags: ["machine.lost", "commands.doubt"] }, async (t) => {
    for (const change of ["off", "replaced"]) {
      const h = await home(t, "trusted"), nas = await h.add()
      await h.use({ command: `${tally(h.tally)}; sleep 3`, machine: "nas" })
      await until("it to run", () => h.count() === 1)
      const [c] = await h.cards("command")
      await until("it to be known here", () => fs.existsSync(path.join(h.at, "records", c!.id, "there.json")))
      h.m.cut(true)
      fs.rmSync(h.m.folder(c!.id), { recursive: true })
      if (change === "off") await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}`, { commands: "off" })
      h.m.back()
      if (change === "replaced") { await h.a.ok(h.ana, "DELETE", `/v1/machines/${nas.id}`); await h.add() }
      const q = await h.open()
      assert.deepEqual([q.of, q.may], ["doubt", ["happened"]], change)
      await h.say(q, "happened")
      await h.said()
      assert.equal(h.count(), 1)
    }
  })

  test("a trusted one runs them there without a question, and one that shows another identity gets nothing until the person confirms it", { tags: ["machine.ask", "machine.identity"] }, async (t) => {
    const h = await home(t, "trusted"), nas = await h.add()
    assert.match(await h.run({ command: tally(h.tally), machine: "nas" }), /^exit 0/)
    await h.m.other()
    assert.match(await h.run({ command: tally(h.tally), machine: "nas" }), /didn't run\. nas shows another identity/)
    const { key } = (await h.a.ok(h.ana, "POST", `/v1/machines/${nas.id}/look`)).look
    assert.notEqual(key, nas.key)
    assert.equal((await h.a.ok(h.ana, "POST", `/v1/machines/${nas.id}/key`, { key })).machine.key, key)
    assert.match(await h.run({ command: tally(h.tally), machine: "nas" }), /^exit 0/)
    assert.equal(h.count(), 2)
    assert.deepEqual(await h.cards("approval"), [])
  })

  test("with the connection lost and Fenir started again meanwhile, it runs once and its result comes", { tags: ["machine.lost"] }, async (t) => {
    const h = await home(t, "trusted")
    await h.add()
    await h.use({ command: `${tally(h.tally)}; sleep 4; echo over`, machine: "nas" })
    await until("it to run", () => h.count() === 1)
    h.m.cut(true)
    await until("it to be known as out of reach", async () => /nas is out of reach/.test((await h.cards("command"))[0]?.why ?? ""))
    await h.restart()
    h.m.back()
    await until("its end", async () => (await h.cards("command"))[0]?.state === "ended")
    const [c] = await h.cards("command")
    assert.deepEqual([c!.code, c!.why, c!.output!.head, h.count()], [0, null, "over\n", 1])
  })

  test("when nobody can say how one there ended, the person is asked, and nothing runs again by itself", { tags: ["machine.lost", "commands.doubt"] }, async (t) => {
    const h = await home(t, "trusted")
    await h.add()
    await h.use({ command: `${tally(h.tally)}; sleep 3`, machine: "nas" })
    await until("it to run", () => h.count() === 1)
    const [c] = await h.cards("command")
    await until("it to be known here", () => fs.existsSync(path.join(h.at, "records", c!.id, "there.json")))
    h.m.cut(true)
    fs.rmSync(h.m.folder(c!.id), { recursive: true })
    h.m.back()
    const q = await h.open()
    assert.deepEqual([q.of, q.title, q.may, h.count()], ["doubt", "Nobody knows how this command on nas ended, because the connection to that machine was lost, or it started anew meanwhile.", ["happened", "again"], 1])
    await h.say(q, "again")
    assert.match(await h.said(), /^exit 0/)
    assert.equal(h.count(), 2)
    assert.deepEqual((await h.cards("command")).map((x) => x.machine), ["nas", "nas"])
  })

  test("only the owner has any: a member's bot hears of none, and Fenir's computer isn't asked", { tags: ["machine.owner"] }, async (t) => {
    const h = await home(t, "contained", "member"), met = h.m.met(), key = h.m.key
    assert.deepEqual((await h.a.ok(h.ana, "GET", "/v1/machines")).machines, [])
    for (const [method, at, body] of [["GET", "/v1/machine-suggestions", undefined], ["POST", "/v1/machine-looks", h.address], ["POST", "/v1/machines", { id: randomUUID(), name: "nas", ...h.address, key }]] as const)
      assert.match((await h.a.call(h.ana, method, at, body)).body.error, /Only Fenir's owner/, at)
    // Even if it were in their own database.
    h.a.db(h.ana).prepare("INSERT INTO machines (id, name, host, user, port, key, plain, created) VALUES ('m', 'nas', '127.0.0.1', ?, ?, ?, 0, 1)").run(h.m.user, h.m.port, key)
    assert.deepEqual((await h.a.ok(h.ana, "GET", "/v1/machines")).machines, [])
    assert.match(await h.run({ command: tally(h.tally), machine: "nas" }), /no machine of this name/)
    // Nor by asking for the command itself.
    assert.equal((await h.a.call(h.ana, "POST", `/v1/spaces/${h.ana.space}/commands`, { job: h.chat, command: "true", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000, machine: { name: "nas", ...h.address, key } })).status, 400)
    assert.equal(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM commands").get()!.n, 0)
    assert.deepEqual([h.m.met(), h.count()], [met, 0])
  })
})
