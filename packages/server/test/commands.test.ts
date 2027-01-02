import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import type { Command, Report, SyncRequest } from "@fenir/protocol"
import { folder } from "../../runner/test/helpers.ts"
import { decide, openCommands, Refused, type Decision, type Seen, type State } from "../src/commands.ts"
import { setPortion } from "../src/portion.ts"
import { openPairing } from "../src/pairing.ts"
import { NotFound, openServer } from "../src/storage.ts"

type Said = Report["state"] | undefined
const table: [State[], Seen[], Said[], Decision][] = [
  [["settled"], ["same", "replaced"], [undefined, "received", "running", "settled"], "wait"],
  [["queued"], ["same", "replaced"], [undefined], "send"],
  [["sent", "received", "running"], ["replaced"], [undefined, "received", "running", "settled"], "unknown"],
  [["sent"], ["same"], [undefined], "send"],
  [["sent", "received"], ["same"], ["received"], "send"],
  [["received", "running"], ["same"], [undefined], "unknown"],
  [["sent", "received", "running"], ["same"], ["running", "settled"], "take"],
  // Not in the plan's table: a record that went back without its count going down.
  [["running"], ["same"], ["received"], "unknown"],
]
for (const [states, records, reports, decision] of table)
  test(`${states.join("/")}, ${records.join("/")} record, reported ${reports.map((r) => r ?? "nothing").join("/")}: ${decision}`, () => {
    for (const s of states) for (const r of records) for (const x of reports) assert.equal(decide(s, r, x), decision, `${s} ${r} ${x}`)
  })

const work: Omit<Command, "id" | "space"> = { job: "j1", command: "echo hi", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 }

function setup(t: Parameters<typeof folder>[0]) {
  const server = openServer(folder(t))
  t.after(() => server.close())
  const clock = { now: 1_000_000 }
  const commands = openCommands(server, { now: () => clock.now, home: () => ["198.51.100.0/24"] })
  const pairing = openPairing(server)
  const ana = server.addPerson("Ana", "owner"), ben = server.addPerson("Ben", "member")
  const { runner } = pairing.pair(pairing.newCode(ana), "mac", "darwin")
  const mine = server.access(ana, server.personalSpace(ana))
  let n = 0
  const say = (reports: Report[] = [], change: Partial<SyncRequest> = {}): SyncRequest =>
    ({ protocol: 1, record: { id: "r1", changes: 1 }, turn: { start: "t1", n: n++ }, reports, ...change })
  return { server, clock, commands, pairing, ana, ben, runner, mine, say }
}
const settled = (id: string, space: string): Report => ({ id, space, state: "settled", outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 2, head: "hi", tail: "" } })

test("a command is sent, runs, and its result is confirmed", (t) => {
  const { commands, runner, mine, say } = setup(t)
  const id = commands.queue(mine, runner, work)
  assert.deepEqual(commands.sync(runner, say()).run, [{ ...work, id, space: mine.space }])
  assert.equal(commands.view(mine, id).state, "sent")
  assert.deepEqual(commands.sync(runner, say([{ id, space: mine.space, state: "running" }])), { run: [], stop: [], settled: [], send: [], notFound: [] })
  assert.equal(commands.view(mine, id).state, "running")
  assert.deepEqual(commands.sync(runner, say([settled(id, mine.space)])).settled, [id])
  const view = commands.view(mine, id)
  assert.deepEqual([view.state, view.outcome, view.output?.head], ["settled", { kind: "ended", exitCode: 0 }, "hi"])
  assert.deepEqual(commands.sync(runner, say([settled(id, mine.space)])).settled, [id], "a repeated result is confirmed again")
})

test("silence changes what is shown, not what is saved", (t) => {
  const { commands, runner, mine, say, clock } = setup(t)
  const id = commands.queue(mine, runner, work)
  commands.sync(runner, say())
  commands.sync(runner, say([{ id, space: mine.space, state: "running" }]))
  clock.now += 59_999
  assert.equal(commands.view(mine, id).waiting, undefined)
  clock.now += 1
  const view = commands.view(mine, id)
  assert.deepEqual([view.state, view.connection], ["running", "disconnected"])
  assert.match(view.waiting!, /may still be running/)
})

test("a closing request that lists a running command is refused", (t) => {
  const { commands, runner, mine, say } = setup(t)
  const id = commands.queue(mine, runner, work)
  commands.sync(runner, say())
  assert.throws(() => commands.sync(runner, say([{ id, space: mine.space, state: "running" }], { closing: true })), Refused)
  assert.equal(commands.connection(runner), "connected")
})

test("a runner that closes is sent nothing, and gets the command when it is back", (t) => {
  const { commands, runner, mine, say } = setup(t)
  const queued = commands.queue(mine, runner, work)
  assert.deepEqual(commands.sync(runner, say([], { closing: true })).run, [])
  assert.equal(commands.connection(runner), "shut-down")
  const view = commands.view(mine, queued)
  assert.deepEqual([view.state, view.waiting], ["queued", "mac is asleep or away. This starts when it is back."])
  assert.equal(commands.sync(runner, say()).run.length, 1)
  assert.equal(commands.connection(runner), "connected")
})

test("stopping works before, during and after sending", (t) => {
  const { commands, runner, mine, say } = setup(t)
  const queued = commands.queue(mine, runner, work)
  commands.requestStop(mine, queued)
  assert.deepEqual(commands.view(mine, queued).outcome, { kind: "stopped", by: "person" })

  const lost = commands.queue(mine, runner, work) // the answer that sent it never arrived
  commands.sync(runner, say())
  commands.requestStop(mine, lost)
  assert.deepEqual(commands.sync(runner, say()).run, [])
  assert.deepEqual(commands.view(mine, lost).outcome, { kind: "stopped", by: "person" })

  const busy = commands.queue(mine, runner, work)
  commands.sync(runner, say())
  commands.requestStop(mine, busy)
  assert.deepEqual(commands.sync(runner, say([{ id: busy, space: mine.space, state: "running" }])).stop, [busy])
})

test("removing a computer leaves what it was sent unknown, and what it wasn't unstarted", (t) => {
  const { commands, runner, mine, say, pairing } = setup(t)
  const sent = commands.queue(mine, runner, work)
  commands.sync(runner, say())
  const queued = commands.queue(mine, runner, work)
  commands.removeRunner(runner)
  assert.deepEqual(commands.view(mine, sent).outcome, { kind: "unknown", why: "computer-removed" })
  assert.equal(commands.view(mine, queued).outcome!.kind, "refused")
  assert.throws(() => commands.queue(mine, runner, work), NotFound)
  assert.throws(() => pairing.own(mine.person, runner), NotFound)
})

test("a runner reports only on commands it has access to", (t) => {
  const { server, commands, pairing, runner, mine, ben, say } = setup(t)
  const id = commands.queue(mine, runner, work)
  commands.sync(runner, say())
  const his = pairing.pair(pairing.newCode(ben), "pc", "win32").runner
  const answer = commands.sync(his, say([settled(id, mine.space), settled("made-up", "nowhere")]))
  assert.deepEqual(answer, { run: [], stop: [], settled: [], send: [], notFound: [id, "made-up"] })
  assert.equal(commands.view(mine, id).state, "sent")
  assert.throws(() => commands.queue(server.access(ben, server.personalSpace(ben)), runner, work), NotFound)
})

test("only Fenir's owner runs without containment, and nobody opens a whole network", (t) => {
  const { server, commands, pairing, runner, mine, ana, ben, say } = setup(t)
  const his = pairing.pair(pairing.newCode(ben), "pc", "linux").runner, space = server.access(ben, server.personalSpace(ben))
  for (const level of ["ask", "trusted"] as const) {
    commands.queue(mine, runner, { ...work, level })
    assert.throws(() => commands.queue(space, his, { ...work, level }), /Only Fenir's owner/, "on his own computer")
  }
  // One by one, in the form that it is compared in. Where they lead is the runner's to look at.
  const home = ["*", "127.1", "2130706433", "0x7f.1", "127.0.0.0x1", "[::1]", "[fd00::1]:443", "::1", "LOCALHOST.", "*.com", "*.local", "192.168.1.*", "192.168.1.0/24", "", " ", "exa mple.com", "nas evil"]
  for (const host of home) assert.throws(() => commands.queue(space, his, { ...work, hosts: ["example.com", host] }), Refused, host)
  commands.queue(space, his, { ...work, hosts: ["example.com", "*.npmjs.org", "github.com:443", "Xn--Bcher-kva.example."], timeoutMs: 7 * 24 * 3600_000 })
  commands.queue(mine, runner, { ...work, hosts: ["127.0.0.1", "nas"] })
  // Nobody's computer works for a project.
  const project = server.addProject("Garden", [ana, ben])
  for (const [who, on] of [[ana, runner], [ben, his], [ben, runner]] as const) assert.throws(() => commands.queue(server.access(who, project), on, work), NotFound)

  // One that was saved before a rule was there, or while its person still had the right, is refused when its turn comes.
  const old = commands.queue(space, his, work), db = server.space(space)
  db.prepare("UPDATE commands SET command = ? WHERE id = ?").run(JSON.stringify({ ...work, id: old, space: space.space, level: "trusted" }), old)
  assert.ok(!commands.sync(his, say()).run.some((c) => c.id === old))
  assert.equal(commands.view(space, old).outcome!.kind, "refused")
})

test("where Fenir can't tell its own computer's address, nobody but its owner opens anything in a home", { tags: ["computers.near"] }, (t) => {
  const { server, pairing, runner, mine, ben, say } = setup(t), his = pairing.pair(pairing.newCode(ben), "pc", "linux").runner, space = server.access(ben, server.personalSpace(ben)), at = { hidden: false }
  const commands = openCommands(server, { fenir: () => ({ port: 8420, doors: ["nas:8420"], addresses: ["192.168.1.10"] }), hidden: () => at.hidden })
  const sent = commands.queue(space, his, { ...work, hosts: ["example.com", "nas"] })
  const [c] = commands.sync(his, say()).run
  assert.deepEqual([c?.id, c?.hosts, c?.near], [sent, ["example.com"], { hosts: ["nas"], fenir: { port: 8420, doors: ["nas:8420"], addresses: ["192.168.1.10"] } }])
  const waits = commands.queue(space, his, { ...work, hosts: ["nas"] })
  at.hidden = true
  assert.throws(() => commands.queue(space, his, { ...work, hosts: ["nas"] }), /runs in a container/)
  // The first one was sent, and the answer that had it never arrived.
  assert.deepEqual(commands.sync(his, say()).run.map((r) => [r.id, r.near?.hosts]), [[sent, []]])
  assert.equal(commands.view(space, waits).outcome?.kind, "refused")
  commands.queue(mine, runner, { ...work, hosts: ["nas"] })
  commands.queue(space, his, { ...work, hosts: ["example.com"] })
})

test("Fenir has one owner", (t) => {
  const { server, ben } = setup(t)
  assert.throws(() => server.addPerson("Eve", "owner"), /UNIQUE/)
  assert.throws(() => server.db.prepare("UPDATE people SET role = 'owner' WHERE id = ?").run(ben), /UNIQUE/)
  assert.deepEqual(server.db.prepare("SELECT name FROM people").all().map((p) => p.name), ["Ana", "Ben"])
})

test("a command that names no computer runs on Fenir's own, contained, and only for the owner", (t) => {
  const { server, commands, pairing, mine, ana, ben, runner, say } = setup(t)
  assert.throws(() => commands.queue(mine, undefined, work), /started without/)
  const first = pairing.local(ana, "home", "linux"), again = pairing.local(ana, "home", "linux")
  assert.equal(first.runner, again.runner)
  assert.deepEqual([pairing.checkSecret(first.secret!), pairing.checkSecret(again.secret!)], [undefined, first.runner])
  const id = commands.queue(mine, undefined, work)
  assert.deepEqual(commands.sync(runner, say()).run, [])
  assert.deepEqual(commands.sync(first.runner, say()).run.map((c) => c.id), [id])
  // Another account's runner brings the secret it was handed, from before or after there was an owner.
  const handed = pairing.handOver()
  assert.deepEqual([pairing.checkSecret(again.secret!), pairing.checkSecret(handed)], [undefined, first.runner])
  assert.deepEqual(pairing.local(ana, "home", "linux"), { runner: first.runner })
  assert.equal(pairing.checkSecret(handed), first.runner)
  const project = server.addProject("Garden", [ana, ben])
  for (const [who, space] of [[ben, server.personalSpace(ben)], [ben, project], [ana, project]] as const) assert.throws(() => commands.queue(server.access(who, space), undefined, work), Refused)
  assert.throws(() => commands.queue(server.access(ben, server.personalSpace(ben)), first.runner, work), NotFound)
  assert.throws(() => commands.removeRunner(first.runner), Refused)
})

test("a held request ends when there is work, and when a later one comes", async (t) => {
  const { commands, runner, mine, say } = setup(t)
  const o = { gone: new AbortController().signal, allowed: () => true }
  const held = commands.syncHeld(runner, say(), o)
  const id = commands.queue(mine, runner, work)
  assert.deepEqual((await held).run.map((c) => c.id), [id])

  const running: Report[] = [{ id, space: mine.space, state: "running" }]
  const early = say(running)
  const first = commands.syncHeld(runner, say(running), o)
  const outrun = assert.rejects(first, Refused)
  const second = commands.syncHeld(runner, say(running), o)
  await outrun
  await assert.rejects(commands.syncHeld(runner, early, o), Refused, "one that was stuck on the way changes nothing")
  commands.requestStop(mine, id)
  assert.deepEqual((await second).stop, [id])
})

test("a wrong --gone-after is refused", (t) => {
  for (const wrong of ["0", "-1", "Infinity", "86401", "soon"]) {
    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", folder(t), "--port", "0", `--gone-after=${wrong}`], { encoding: "utf8", timeout: 20_000 })
    assert.match(run.stderr, /--gone-after takes/, wrong)
  }
})

test("whoever needs Fenir's own computer gets the runner that works for them there, started if it isn't", { tags: ["work.household"] }, (t) => {
  const { server, commands, pairing, ana, ben, mine, say } = setup(t), bens = server.access(ben, server.personalSpace(ben)), wanted = path.join(server.dir, "household-wanted")
  for (const a of [mine, bens]) assert.throws(() => commands.ready(a), Refused)
  const local = pairing.local(ana, "here", "linux").runner
  pairing.handOver("household")
  const household = pairing.local(ana, "here", "linux", "household").runner
  assert.equal(commands.ready(mine), local)
  assert.equal(fs.existsSync(wanted), false)
  assert.equal(commands.ready(bens), household)
  assert.equal(fs.existsSync(wanted), true)
  // Stopping one that never got there needs nobody there, and neither does a server that runs nothing.
  const id = commands.queue(bens, undefined, { job: "j1", command: "echo x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })
  fs.rmSync(wanted)
  for (const _ of [1, 2]) commands.requestStop(bens, id)
  assert.equal(fs.existsSync(wanted), false)
  // It hears what else the owner calls home, as it is when the command goes there.
  const next = commands.queue(bens, undefined, { job: "j1", command: "echo x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })
  assert.deepEqual(commands.sync(household, say()).run.map((c) => [c.id, c.home]), [[next, ["198.51.100.0/24"]]])
  // And what its person may take of the computer. The owner's own commands have no such limits.
  setPortion(server, ana, { memory: null, processes: 50, disk: 100, hours: 2 })
  assert.deepEqual(commands.sync(household, say()).run.map((c) => c.portion), [{ memory: null, processes: 50, disk: 100, hours: 2 }])
  assert.throws(() => commands.queue(bens, undefined, { ...work, timeoutMs: 2 * 3600_000 + 1 }), /2 hours at most/)
  const hers = commands.queue(mine, undefined, { ...work, timeoutMs: 3 * 3600_000 })
  assert.deepEqual(commands.sync(local, say()).run.map((c) => [c.id, c.portion]), [[hers, undefined]])
  // On a computer of Ben's own those limits don't count, and it isn't told what is in the owner's home. The owner's own is.
  const at = (a: typeof mine, person: string) => { const { runner } = pairing.pair(pairing.newCode(person), "own", "linux"); commands.queue(a, runner, { ...work, web: true, timeoutMs: 3 * 3600_000 }); return commands.sync(runner, say()).run.map((c) => [c.web, c.home, c.portion]) }
  assert.deepEqual([at(bens, ben), at(mine, ana)], [[[true, undefined, undefined]], [[true, ["198.51.100.0/24"], undefined]]])
  commands.ready(bens)
  pairing.localOff()
  assert.equal(fs.existsSync(wanted), false)
  assert.throws(() => commands.ready(server.access(ben, server.addProject("p", [ben]))), Refused)
})
