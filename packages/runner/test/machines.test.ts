// Commands on another machine over SSH, against a real SSH server on this computer.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { test, type TestContext } from "node:test"
import type { Command, MachineAt } from "@fenir/protocol"
import { CantDo } from "../src/asks.ts"
import { asks, away, holdFar, letBegin } from "../src/far.ts"
import { askToStop, startHolder } from "../src/holder.ts"
import { wholeOutput } from "../src/output.ts"
import { gated, look, shellRuns, sshTo, startSsh, suggestions, writeKnown } from "../src/ssh.ts"
import { folder, holderFile, kill, lines, received, tally, until } from "./helpers.ts"
import { machine, noMachine } from "./machine.ts"

const never = new AbortController().signal, skip = noMachine

/** A runner that the machine lets in, and what it needs to run commands there. */
async function pair(t: TestContext, o: Parameters<typeof machine>[1] = {}) {
  const m = await machine(t, o), dir = folder(t), first = await look(dir, m.at(), never)
  assert.equal(first.in, false)
  assert.equal(first.key, m.key)
  m.let(first.line!)
  /** As the server does, unless a test is about that. */
  const lets = { now: true }, server = setInterval(() => { if (lets.now) for (const id of fs.existsSync(path.join(dir, "records")) ? fs.readdirSync(path.join(dir, "records")) : []) if (away(path.join(dir, "records", id)) === "ready") letBegin(path.join(dir, "records", id), asks(path.join(dir, "records", id))!) }, 100)
  t.after(() => clearInterval(server))
  const give = (id: string, command: string, change: Partial<Command> = {}, at: MachineAt = m.at()) => received(dir, id, command, { machine: at, shell: "bash", ...change })
  return { m, dir, give, lets, run(...x: Parameters<typeof give>) { const c = give(...x); startHolder(c.at); return { ...c, end: async () => { await until("the end", () => c.records.stage(x[0]) === "ended"); return c.records.outcome(x[0])! } } } }
}
const holder = (at: string, ...more: string[]) => spawn(process.execPath, [holderFile, at, ...more], { stdio: "inherit" })

test("a machine is looked at without signing in first, and Fenir's own key is made when it needs one", { skip }, async (t) => {
  const { m, dir } = await pair(t), again = await look(dir, m.at(), never)
  assert.equal(again.in, true)
  assert.equal(again.plain, undefined)
  assert.match(again.system!, /\w+ \w+/)
  assert.match(again.fingerprint, /^SHA256:[\w+/]{43}$/)
  assert.deepEqual(fs.readdirSync(path.join(dir, "ssh")).sort(), ["id_ed25519", "id_ed25519.pub"])
  await assert.rejects(look(dir, { host: "127.0.0.1", port: 1 }, never), (e) => e instanceof CantDo && /can't be reached/.test(e.message))
})

test("a command there gives its exit code and all that it printed, and leaves nothing behind", { skip }, async (t) => {
  const { m, run } = await pair(t)
  const c = run("c1", `echo "it's \\$HOME: $HOME"; cat <<'EOF'\nfrom here\nEOF\npwd; echo wrong >&2; read x || echo nobody types; exit 7`)
  const { outcome, output } = await c.end()
  assert.deepEqual(outcome, { kind: "ended", exitCode: 7 })
  assert.equal(output!.head, `it's $HOME: ${m.home}\nfrom here\n${m.home}\nwrong\nnobody types\n`)
  await until("the folder there to be gone", () => !fs.existsSync(m.folder("c1")))
})

test("one without a time of its own runs until it ends, or someone stops it", { skip }, async (t) => {
  const { m, run } = await pair(t), c = run("c1", "sleep 1; echo done; exit 4", { timeoutMs: undefined as unknown as number }), long = run("c2", "sleep 600", { timeoutMs: undefined as unknown as number })
  const { outcome, output } = await c.end()
  assert.deepEqual([outcome, output!.head], [{ kind: "ended", exitCode: 4 }, "done\n"])
  await until("the other to run", () => fs.existsSync(path.join(m.folder("c2"), "run", "pid")))
  await askToStop(long.at, "person")
  assert.deepEqual((await long.end()).outcome, { kind: "stopped", by: "person" })
})

test("one that loses its connection goes on, its result is picked up, and it runs once", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally")
  const c = run("c1", `${tally(file)}\nsleep 4\n${tally(file)}\necho done`)
  await until("it to run", () => lines(file).length === 1)
  m.cut(true)
  await until("it to be known as away", () => away(c.at) === "during")
  await until("it to end there", () => fs.existsSync(path.join(m.folder("c1"), "end")))
  assert.equal(c.records.stage("c1"), "claimed")
  m.back()
  const { outcome, output } = await c.end()
  assert.deepEqual([outcome, output!.head], [{ kind: "ended", exitCode: 0 }, "done\n"])
  assert.equal(lines(file).length, 2)
  assert.equal(fs.existsSync(path.join(c.at, "away")), false)
})

test("a connection that is cut again and again, at any moment, starts it once", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally")
  for (let i = 0; i < 6; i++) {
    const id = `c${i}`, c = run(id, `echo ${id} >> '${file}'; echo ${id}`)
    const before = m.met()
    await until("a connection", () => m.met() > before)
    await new Promise((r) => setTimeout(r, 60 + i * 60))
    m.cut()
    const { outcome, output } = await c.end()
    assert.deepEqual([outcome, output!.head], [{ kind: "ended", exitCode: 0 }, `${id}\n`])
  }
  assert.deepEqual(lines(file), ["c0", "c1", "c2", "c3", "c4", "c5"])
})

test("a new holder takes up what the last one, killed, had started there", { skip, tags: ["machine.lost"] }, async (t) => {
  const { dir, give } = await pair(t), file = path.join(dir, "tally")
  const c = give("c1", `${tally(file)}\nsleep 2\necho done`), first = holder(c.at)
  await until("it to run", () => lines(file).length === 1)
  await kill(first)
  await once(holder(c.at, "again"), "close")
  assert.deepEqual(c.records.outcome("c1"), { outcome: { kind: "ended", exitCode: 0 }, output: { bytes: 5, head: "done\n", tail: "" } })
  assert.equal(lines(file).length, 1)
})

test("one whose folder there is gone isn't started again: nobody knows how it ended", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally"), c = run("c1", `${tally(file)}\nsleep 3`)
  await until("it to run", () => lines(file).length === 1 && fs.existsSync(path.join(c.at, "there.json")))
  m.cut(true)
  fs.rmSync(m.folder("c1"), { recursive: true })
  m.back()
  assert.deepEqual((await c.end()).outcome, { kind: "unknown", why: "machine-lost" })
  assert.equal(lines(file).length, 1)
})

test("a machine that is away gets the command once it is back, and not if it was stopped meanwhile", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally")
  m.cut(true)
  const c = run("c1", tally(file)), stopped = run("c2", tally(file))
  for (const x of [c, stopped]) await until("it to wait", () => away(x.at) === "before")
  await askToStop(stopped.at, "person")
  assert.deepEqual((await stopped.end()).outcome, { kind: "stopped", by: "person" })
  m.back()
  assert.deepEqual((await c.end()).outcome, { kind: "ended", exitCode: 0 })
  assert.equal(lines(file).length, 1)
})

test("one that waited for its machine begins only once the server said again that it may", { skip, tags: ["machine.lost", "machine.ask"] }, async (t) => {
  const { m, dir, run, lets } = await pair(t), file = path.join(dir, "tally")
  lets.now = false
  m.cut(true)
  const c = run("c1", tally(file)), stopped = run("c2", tally(file))
  for (const x of [c, stopped]) await until("a try to fail", () => away(x.at) === "before")
  m.back()
  for (const x of [c, stopped]) await until("it to ask", () => away(x.at) === "ready")
  await new Promise((r) => setTimeout(r, 1000))
  assert.deepEqual([lines(file).length, fs.existsSync(path.join(c.at, "sent.json"))], [0, false])
  await askToStop(stopped.at, "person")
  assert.deepEqual((await stopped.end()).outcome, { kind: "stopped", by: "person" })
  letBegin(c.at, asks(c.at)!)
  assert.deepEqual((await c.end()).outcome, { kind: "ended", exitCode: 0 })
  assert.equal(lines(file).length, 1)
})

test("an answer to a connection that is gone lets no later one begin", { skip, tags: ["machine.lost", "machine.ask"] }, async (t) => {
  const { m, dir, run, lets } = await pair(t), file = path.join(dir, "tally")
  lets.now = false
  const c = run("c1", tally(file))
  await until("it to ask", () => away(c.at) === "ready")
  const first = asks(c.at)!
  m.cut()
  await until("the next to ask", () => away(c.at) === "ready" && asks(c.at) !== first)
  letBegin(c.at, first)
  await new Promise((r) => setTimeout(r, 1000))
  assert.deepEqual([lines(file).length, fs.existsSync(path.join(c.at, "sent.json"))], [0, false])
  letBegin(c.at, asks(c.at)!)
  assert.deepEqual((await c.end()).outcome, { kind: "ended", exitCode: 0 })
  assert.equal(lines(file).length, 1)
})

test("a connection that hangs is made anew, and one on which a long command only takes its time isn't", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, give } = await pair(t), file = path.join(dir, "tally"), ends = async (id: string, silentMs: number, then = async () => {}) => {
    const { at, records } = give(id, `${tally(file)}\nsleep 16\necho done`), before = m.met(), held = holdFar({ command: records.command(id), recordDir: at, runner: dir, asked: new Promise(() => {}), silentMs, save: async (outcome) => { assert.deepEqual(outcome, { kind: "ended", exitCode: 0 }) } })
    await until("it to be seen there", () => fs.existsSync(path.join(at, "there.json")))
    await then()
    await held
    return m.met() - before
  }
  assert.equal(await ends("c1", 14_000), 1)
  assert.equal(await ends("c2", 14_000, async () => m.stall()), 2)
  assert.equal(lines(file).length, 2)
})

test("one that was sent isn't started again after the machine lost its power, whatever is left of it there", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally")
  // Seen there before or not: its folder is back without the one that says that it was started.
  for (const [id, seen] of [["c1", true], ["c2", false]] as const) {
    const c = run(id, `echo ${id} >> '${file}'\nsleep 3`)
    await until("it to run", () => lines(file).includes(id) && fs.existsSync(path.join(c.at, "there.json")))
    m.cut(true)
    await until("it to be away", () => away(c.at) === "during")
    fs.rmSync(path.join(m.folder(id), "run"), { recursive: true })
    if (!seen) fs.rmSync(path.join(c.at, "there.json"))
    fs.writeFileSync(path.join(c.at, "sent.json"), JSON.stringify({ boot: "the start before" }))
    m.back()
    assert.deepEqual((await c.end()).outcome, { kind: "unknown", why: "machine-lost" })
  }
  assert.deepEqual(lines(file), ["c1", "c2"])
})

test("a stop waits for a machine that is away, also with a new holder, and ends the command there", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, give } = await pair(t), file = path.join(dir, "tally"), c = give("c1", `${tally(file)}\nsleep 300`), first = holder(c.at)
  await until("it to run", () => fs.existsSync(path.join(c.at, "there.json")) && lines(file).length === 1)
  const pid = Number(fs.readFileSync(path.join(m.folder("c1"), "run", "pid"), "utf8"))
  m.cut(true)
  await until("it to be away", () => away(c.at) === "during")
  await askToStop(c.at, "person")
  await until("the stop to be noted", () => fs.existsSync(path.join(c.at, "stop.json")))
  await new Promise((r) => setTimeout(r, 3000))
  assert.equal(c.records.stage("c1"), "claimed")
  await kill(first)
  const second = holder(c.at, "again")
  m.back()
  await once(second, "close")
  assert.deepEqual(c.records.outcome("c1")!.outcome, { kind: "stopped", by: "person" })
  assert.throws(() => process.kill(-pid, 0))
  assert.equal(lines(file).length, 1)
})

test("a folder that stayed there although its result is here goes with the next command, and no other does", { skip, tags: ["machine.lost"] }, async (t) => {
  const { m, dir, run } = await pair(t), old = new Date(2020, 1, 1)
  for (const id of ["got", "other"]) { fs.mkdirSync(m.folder(id), { recursive: true }); fs.utimesSync(m.folder(id), old, old) }
  const { host, user, port, key } = m.at()
  fs.mkdirSync(path.join(dir, "left"))
  fs.writeFileSync(path.join(dir, "left", "got"), JSON.stringify([host, user, port, key]))
  await run("c1", "true").end()
  await until("the folders there to be gone", () => !fs.existsSync(m.folder("got")) && !fs.existsSync(m.folder("c1")))
  assert.equal(fs.existsSync(m.folder("other")), true)
  await until("nothing to be left to do", () => fs.readdirSync(path.join(dir, "left")).length === 0)
})

test("a machine that shows another identity gets nothing", { skip, tags: ["machine.identity"] }, async (t) => {
  const { m, dir, run } = await pair(t), file = path.join(dir, "tally"), was = m.at()
  await m.other()
  const { outcome: other } = await run("c2", tally(file), {}, was).end()
  assert.match((other as { why: string }).why, /^nas shows another identity/)
  assert.equal(lines(file).length, 0)
  // Confirmed, it works again.
  assert.deepEqual((await run("c3", tally(file)).end()).outcome, { kind: "ended", exitCode: 0 })
})

test("a person can stop one there, with all that it started, and one that takes too long is ended there", { skip }, async (t) => {
  const { m, run } = await pair(t), beat = (name: string) => `(while :; do date +%s%N > "$HOME/${name}"; sleep 0.1; done) & wait`, still = async (name: string) => {
    const now = fs.readFileSync(path.join(m.home, name), "utf8")
    await new Promise((r) => setTimeout(r, 500))
    assert.equal(fs.readFileSync(path.join(m.home, name), "utf8"), now)
  }
  const c = run("c1", `echo begun; ${beat("one")}`)
  await until("it to run", () => fs.existsSync(path.join(m.home, "one")))
  await askToStop(c.at, "person")
  const end = await c.end()
  assert.deepEqual([end.outcome, end.output!.head], [{ kind: "stopped", by: "person" }, "begun\n"])
  await still("one")
  assert.deepEqual((await run("c2", beat("two"), { timeoutMs: 1000 }).end()).outcome, { kind: "stopped", by: "timeout" })
  await still("two")
})

test("a very long output is kept as one from here would be", { skip }, async (t) => {
  const { run } = await pair(t), c = run("c1", "awk 'BEGIN { for (i = 1; i <= 2000000; i++) print i }'"), { output } = await c.end(), all = Array.from({ length: 2_000_000 }, (_, i) => `${i + 1}\n`).join("")
  assert.equal(output!.bytes, all.length)
  assert.deepEqual([output!.head.slice(0, 4), output!.tail.slice(-8)], ["1\n2\n", "2000000\n"])
  const { text, gap } = await wholeOutput(c.records, "c1"), kept = text.split("\n[…]\n")
  assert.equal(kept.length, 2)
  assert.deepEqual([Number(kept[0]!.split("\n").at(-1)) + 1, Number(kept[1]!.split("\n")[0]) - 1], [gap!.from, gap!.to])
  assert.equal(gap!.bytes, all.length - Buffer.byteLength(`${kept[0]}\n${kept[1]}`))
})

test("a machine without an ordinary shell gets the command as it is, and a lost connection leaves it unknown", { skip }, async (t) => {
  const dir = folder(t), shell = path.join(dir, "router")
  fs.writeFileSync(shell, `#!/bin/sh\ncase "$SSH_ORIGINAL_COMMAND" in\n"show time") echo noon; exit 3;;\nwait) echo waiting; sleep 20;;\n*) echo "bad command";;\nesac\n`, { mode: 0o755 })
  const { m, dir: runner, run } = await pair(t, { shell })
  assert.equal((await look(runner, m.at(), never)).plain, true)
  const at: MachineAt = { ...m.at("router"), plain: true }, one = await run("c1", "show time", {}, at).end()
  assert.deepEqual([one.outcome, one.output!.head], [{ kind: "ended", exitCode: 3 }, "noon\n"])
  const two = run("c2", "wait", {}, at)
  await until("it to run", () => fs.existsSync(path.join(two.at, "output.log")) && fs.readFileSync(path.join(two.at, "output.log"), "utf8") === "waiting\n")
  m.cut()
  assert.deepEqual((await two.end()).outcome, { kind: "unknown", why: "machine-lost" })
  m.cut(true)
  const three = run("c3", "show time", {}, at)
  await until("it to wait", () => away(three.at) === "before")
  m.back()
  assert.deepEqual((await three.end()).outcome, { kind: "ended", exitCode: 3 })
})

test("what SSH runs before it sends a command waits, whatever its folder is called, also as Windows starts it", { tags: ["machine.ask"] }, async (t) => {
  const at = path.join(folder(t), "it's a 100% & own"), { set, env } = gated(at), line = set[1]!.slice("LocalCommand=".length).replaceAll("%%", "%"), more = { stdio: "inherit", env: { ...process.env, ...env } } as const
  fs.mkdirSync(at)
  const start = (change: Record<string, string> = {}) => process.platform === "win32" ? spawn("cmd.exe", ["/c", line], { ...more, env: { ...more.env, ...change }, windowsVerbatimArguments: true }) : spawn("/bin/sh", ["-c", line], { ...more, env: { ...more.env, ...change } })
  const gate = start(), over = new Promise<number | null>((r) => gate.on("exit", r))
  await until("it to wait", () => fs.existsSync(path.join(at, "met")))
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(gate.exitCode, null)
  fs.writeFileSync(path.join(at, "send"), "")
  assert.equal(await over, 0)
  // It can't do its work: then the shell waits, and nothing but the end of SSH ends that.
  const broken = start({ FENIR_GATE: path.join(at, "no such file") }), ended = new Promise((r) => broken.on("exit", r))
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(broken.exitCode, null)
  fs.rmSync(at, { recursive: true })
  await ended
})

test("it is known beforehand whether the shell that SSH waits in starts", async () => {
  assert.deepEqual([await shellRuns(), await shellRuns(path.join(os.tmpdir(), "no such shell"))], [true, false])
})

test("nothing is sent to one without an ordinary shell if what has to wait here can't start", { skip, tags: ["machine.ask"] }, async (t) => {
  const dir = folder(t), shell = path.join(dir, "router"), file = path.join(dir, "ran"), at = path.join(dir, "gate")
  fs.writeFileSync(shell, `#!/bin/sh\necho "$SSH_ORIGINAL_COMMAND" >> "${file}"\n`, { mode: 0o755 })
  const { m, dir: runner } = await pair(t, { shell }), known = path.join(dir, "known"), { set, env } = gated(at), log = path.join(dir, "log")
  writeKnown(known, m.key)
  fs.mkdirSync(at)
  const ssh = startSsh(["-E", log, ...sshTo(m.at(), { runner, known, set: ["LogLevel=DEBUG1", ...set] }), "one"], { ...env, FENIR_NODE: path.join(dir, "no such program") }), over = new Promise((r) => ssh.on("exit", r))
  await until("it to be let in", () => /^Authenticated to/m.test(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : ""))
  await new Promise((r) => setTimeout(r, 2000))
  assert.deepEqual([/Sending command/.test(fs.readFileSync(log, "utf8")), fs.existsSync(file)], [false, false])
  ssh.kill()
  await over
  fs.rmSync(at, { recursive: true })
})

test("one without an ordinary shell gets the command only once it let Fenir in and the server then said again that it may", { skip, tags: ["machine.lost", "machine.ask"] }, async (t) => {
  const dir = folder(t), shell = path.join(dir, "router"), file = path.join(dir, "ran")
  fs.writeFileSync(shell, `#!/bin/sh\necho "$SSH_ORIGINAL_COMMAND" >> "${file}"\n`, { mode: 0o755 })
  const { m, run, give, lets } = await pair(t, { shell }), at: MachineAt = { ...m.at("router"), plain: true }
  lets.now = false
  const on = m.hold(), c = run("c1", "one", {}, at), stopped = run("c2", "two", {}, at)
  await new Promise((r) => setTimeout(r, 500))
  on()
  for (const x of [c, stopped]) await until("it to ask", () => away(x.at) === "ready")
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal(fs.existsSync(file), false)
  await askToStop(stopped.at, "person")
  assert.deepEqual((await stopped.end()).outcome, { kind: "stopped", by: "person" })
  letBegin(c.at, asks(c.at)!)
  assert.deepEqual((await c.end()).outcome, { kind: "ended", exitCode: 0 })
  assert.equal(fs.readFileSync(file, "utf8"), "one\n")
  // Who asks is gone: SSH ends too, and sends nothing.
  const wait = m.hold(), held = give("c3", "three", {}, at), its = holder(held.at)
  wait()
  await until("it to ask", () => away(held.at) === "ready")
  const ssh = Number(fs.readFileSync(path.join(held.at, "gate", "ssh"), "utf8"))
  its.kill("SIGKILL")
  await until("SSH to end", () => { try { process.kill(ssh, 0); return false } catch { return true } })
  assert.equal(fs.readFileSync(file, "utf8"), "one\n")
})

test("the runner for everyone else uses no machine, whatever it is sent", { skip, tags: ["machine.owner"] }, async (t) => {
  const { m, dir, run } = await pair(t), before = m.met()
  assert.equal((await run("c1", "true", { level: "contained" }).end()).outcome.kind, "refused")
  fs.writeFileSync(path.join(dir, "identity.json"), JSON.stringify({ containedOnly: true }))
  assert.equal((await run("c2", "true").end()).outcome.kind, "refused")
  assert.equal(m.met(), before)
})

test("suggestions are the machines in the owner's SSH settings, and not those for Git", (t) => {
  const home = folder(t), ssh = path.join(home, ".ssh")
  fs.mkdirSync(path.join(ssh, "more"), { recursive: true })
  fs.writeFileSync(path.join(ssh, "config"), `Include more/*\nHost nas backup\n  HostName 192.168.1.5\n  User eve\nHost github.com\n  User git\nHost *.lan !x\n  User y\nHost -oProxyCommand=x\nHost "plain"\nHost *\n  ServerAliveInterval 5\n`)
  fs.writeFileSync(path.join(ssh, "more", "one"), "Host pi\n  Hostname=pi.local\n")
  assert.deepEqual(suggestions(home), [{ host: "pi", at: "pi.local" }, { host: "nas", at: "192.168.1.5" }, { host: "backup", at: "192.168.1.5" }, { host: "plain" }])
})
