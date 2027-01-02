// Commands on another machine over SSH, against a real SSH server on this computer.
import assert from "node:assert/strict"
import { execFileSync, spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import type { Command, MachineAt } from "@fenir/protocol"
import { CantDo } from "../src/asks.ts"
import { asks, away, holdFar, letBegin } from "../src/far.ts"
import { askToStop, startHolder } from "../src/holder.ts"
import { wholeOutput } from "../src/output.ts"
import { between, settingsOf } from "../src/between.ts"
import { look, settingsFor, sshTo, startSsh, suggestions, writeKnown } from "../src/ssh.ts"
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

test("one is ended with all that it started also where a machine has neither setsid nor bash", { skip, tags: ["machine.lost"] }, async (t) => {
  const dir = folder(t), tools = path.join(dir, "tools"), shell = path.join(dir, "shell")
  fs.mkdirSync(tools)
  for (const from of ["/usr/bin", "/bin"]) for (const f of fs.readdirSync(from)) if (!["setsid", "bash"].includes(f) && !fs.existsSync(path.join(tools, f))) try { fs.symlinkSync(path.join(from, f), path.join(tools, f)) } catch { /* it is there */ }
  fs.writeFileSync(shell, `#!/bin/sh\nPATH="${tools}"; export PATH\nexec sh -c "$SSH_ORIGINAL_COMMAND"\n`, { mode: 0o755 })
  const { run } = await pair(t, { shell })
  /** Its own process, one that is deaf to a friendly end, and one that this one started. Each goes on writing while it lives. */
  const all = (to: string) => `on() { while :; do echo x >> "${to}"; sleep 0.1; done; }; (trap "" TERM; on) & sh -c 'while :; do echo x >> "${to}-2"; sleep 0.1; done' & on`
  const over = async (to: string) => { const size = () => [to, `${to}-2`].map((f) => fs.statSync(f).size), now = size(); await new Promise((r) => setTimeout(r, 1000)); assert.deepEqual(size(), now) }
  const first = path.join(dir, "first"), one = run("c1", all(first))
  await until("it to run", () => fs.existsSync(`${first}-2`))
  await askToStop(one.at, "person")
  assert.deepEqual((await one.end()).outcome, { kind: "stopped", by: "person" })
  await over(first)
  const second = path.join(dir, "second"), two = run("c2", all(second), { timeoutMs: 2000 })
  assert.deepEqual((await two.end()).outcome, { kind: "stopped", by: "timeout" })
  await over(second)
  assert.deepEqual((await run("c3", "echo fine; exit 4", { timeoutMs: 60_000 }).end()).outcome, { kind: "ended", exitCode: 4 })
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

test("what SSH sends once a machine let it in waits for a yes, also if its log says nothing, and no shell takes part", { skip, tags: ["machine.ask"] }, async (t) => {
  const dir = folder(t), shell = path.join(dir, "router"), file = path.join(dir, "ran"), known = path.join(dir, "known")
  fs.writeFileSync(shell, `#!/bin/sh\necho "$SSH_ORIGINAL_COMMAND" >> "${file}"\n`, { mode: 0o755 })
  const { m, dir: runner } = await pair(t, { shell }), ran = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
  writeKnown(known, m.key)
  const said = settingsOf((await settingsFor(m.at(), { runner, known }, never))!)
  for (const logs of [true, false]) {
    const log = path.join(dir, `log-${logs}`), yes = Promise.withResolvers<void>()
    let asked = 0
    const line = await between(said, "nas", log, async () => { asked++; await yes.promise }, (set) => sshTo(m.at(), { runner, known, set }))
    // Without a log every answer of the machine can be the one that lets SSH in, so each time it is asked.
    const ssh = startSsh([...(logs ? ["-E", log] : []), ...sshTo(m.at(), { runner, known, set: line.set }), `log ${logs}`]), over = new Promise((r) => ssh.on("exit", r))
    await until("it to ask", () => asked > 0)
    await new Promise((r) => setTimeout(r, 1000))
    assert.deepEqual([line.past(), ran().includes(`log ${logs}`)], [false, false])
    if (logs) assert.match(fs.readFileSync(log, "utf8"), /^Authenticated to/m)
    yes.resolve()
    assert.equal(await over, 0)
    assert.deepEqual([line.past(), ran().includes(`log ${logs}`), logs ? asked === 1 : asked > 1], [true, true, true])
    line.close()
  }
  // A no, and nobody there any more.
  const no = await between(said, "nas", path.join(dir, "no"), () => Promise.reject(new Error("no")), (set) => sshTo(m.at(), { runner, known, set }))
  assert.equal(await new Promise((r) => startSsh(["-E", path.join(dir, "no"), ...sshTo(m.at(), { runner, known, set: no.set }), "three"]).on("exit", r)), 255)
  assert.equal(await new Promise((r) => startSsh([...sshTo(m.at(), { runner, known, set: no.set }), "three"]).on("exit", r)), 255)
  assert.deepEqual([no.past(), ran()], [false, "log true\nlog false\n"])
})

test("one without an ordinary shell still has to show its own key, and is reached the way that the owner's settings say", { skip, tags: ["machine.identity"] }, async (t) => {
  const dir = folder(t), known = path.join(dir, "known"), config = path.join(dir, "config"), used = path.join(dir, "used"), pipe = path.join(dir, "pipe.mjs"), log = path.join(dir, "log")
  const { m, dir: runner } = await pair(t), at = { ...m.at(), host: "far.example" }
  fs.writeFileSync(pipe, `import fs from "node:fs"\nimport net from "node:net"\nfs.writeFileSync(process.argv[2], process.argv.slice(3).join(" "))\nconst s = net.connect(${m.port}, "127.0.0.1")\nprocess.stdin.pipe(s).pipe(process.stdout)\n`)
  fs.writeFileSync(config, `Match host far.example\n  ProxyCommand "${process.execPath}" "${pipe}" "${used}" %h %p 100%%\nHost *\n  NoHostAuthenticationForLocalhost yes\n`)
  const go = async (key: string) => {
    writeKnown(known, key)
    fs.rmSync(log, { force: true })
    const all = ["-F", config, ...sshTo(at, { runner, known })], line = await between(settingsOf(execFileSync("ssh", ["-G", ...all], { encoding: "utf8" })), at.host, log, async () => {}, (set) => sshTo(at, { runner, known, set }))
    try { return await new Promise((r) => startSsh(["-F", config, "-E", log, ...sshTo(at, { runner, known, set: line.set }), "exit 7"]).on("exit", r)) } finally { line.close() }
  }
  assert.deepEqual([await go(m.key), fs.readFileSync(used, "utf8")], [7, `far.example ${m.port} 100%`])
  const first = m.key
  await m.other()
  assert.equal(await go(first), 255)
  assert.match(fs.readFileSync(log, "utf8"), /Host key verification failed/)
})

test("one without an ordinary shell waits for a yes also where a proxy hands over its connection", { skip: skip || (spawnSync("python3", ["--version"]).status === 0 ? false : "This needs Python"), tags: ["machine.ask"] }, async (t) => {
  const dir = folder(t), shell = path.join(dir, "router"), file = path.join(dir, "ran"), known = path.join(dir, "known"), config = path.join(dir, "config"), hands = path.join(dir, "hands.py")
  fs.writeFileSync(shell, `#!/bin/sh\necho "$SSH_ORIGINAL_COMMAND" >> "${file}"\nexit 255\n`, { mode: 0o755 })
  const { m, dir: runner } = await pair(t, { shell }), at = { ...m.at(), host: "far.example" }, ran = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")
  fs.writeFileSync(hands, `import array, socket\ns = socket.create_connection(("127.0.0.1", ${m.port}))\nsocket.socket(fileno=1).sendmsg([b"\\0"], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [s.fileno()]))])\n`)
  fs.writeFileSync(config, `Host far.example\n  ProxyCommand python3 "${hands}"\n  ProxyUseFdpass yes\n  ControlPersist yes\n`)
  writeKnown(known, m.key)
  const to = (set: string[]) => ["-F", config, ...sshTo(at, { runner, known, set })], said = settingsOf(execFileSync("ssh", ["-G", ...to([])], { encoding: "utf8" }))
  const way = async (name: string, may: Parameters<typeof between>[3]) => { const log = path.join(dir, name), line = await between(said, at.host, log, may, to); t.after(line.close); return { line, log, run: () => new Promise((r) => startSsh(["-E", log, ...to(line.set), name]).on("exit", r)) } }
  assert.equal(said.handsOver, true)
  const yes = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>(), one = await way("one", () => { asked.resolve(); return yes.promise }), open = one.line.open(() => false)
  await asked.promise
  await new Promise((r) => setTimeout(r, 500))
  assert.deepEqual([one.line.past(), ran()], [false, ""])
  yes.resolve()
  assert.deepEqual([await open, await one.run(), one.line.past(), ran()], [true, 255, true, "one\n"])
  assert.match(fs.readFileSync(one.log, "utf8"), /^debug1: client_input_channel_req: .*rtype exit-status/m) // it ended with that itself, and wasn't lost
  one.line.close()
  await until("its connection to end", () => m.open() === 0) // whatever the owner set for their own use
  const no = await way("no", () => Promise.reject(new Error("no")))
  assert.deepEqual([await no.line.open(() => false), no.line.past()], [false, false])
  // The connection is lost while the answer is still out: nobody waits for that any more, and it is tried anew.
  let noticed = false
  const cut = Promise.withResolvers<void>(), gone = await way("gone", async (lost) => { cut.resolve(); await until("it to be lost", lost); noticed = true; throw new Error("lost") }), waits = gone.line.open(() => false)
  await cut.promise
  m.cut()
  assert.deepEqual([await waits, noticed, gone.line.past(), ran()], [false, true, false, "one\n"])
  // The open connection is gone: there is no other way to send it.
  const lost = await way("lost", async () => {})
  assert.equal(await lost.line.open(() => false), true)
  lost.line.close()
  assert.deepEqual([await lost.run(), ran()], [255, "one\n"])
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
  its.kill("SIGKILL")
  await until("the connection to end", () => m.open() === 0)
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
