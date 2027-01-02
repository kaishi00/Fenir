// The computer stays awake while Fenir runs. What holds it is a stand-in here; GitHub's Mac and Windows show the real one.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { folder, until } from "../../runner/test/helpers.ts"
import { holds, openAwake } from "../src/awake.ts"
import { openServer } from "../src/storage.ts"

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
function standIn(t: TestContext) {
  const dir = folder(t), log = path.join(dir, "pids"), server = openServer(path.join(dir, "server"))
  const open = () => openAwake(server, { does: { file: process.execPath, args: ["-e", `require("fs").appendFileSync(${JSON.stringify(log)}, process.pid + "\\n"); setInterval(() => {}, 1000)`] }, againMs: 50 })
  t.after(() => server.close())
  return { server, open, pids: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").slice(0, -1).map(Number) : []) }
}

test("it is held awake from when there is an owner until they turn that off or Fenir ends", { tags: ["computer.awake"] }, async (t) => {
  const s = standIn(t), a = s.open()
  t.after(() => a.close())
  a.set(true)
  await new Promise((go) => setTimeout(go, 300))
  assert.deepEqual(s.pids(), []) // nobody set it up yet
  a.start()
  a.start()
  await until("the first", () => s.pids().length === 1)
  a.set(false)
  await until("it to end", () => !alive(s.pids()[0]!))
  a.close()

  // What the owner chose still counts when Fenir starts again.
  const b = s.open()
  t.after(() => b.close())
  b.start()
  assert.equal(b.on(), false)
  await new Promise((go) => setTimeout(go, 300))
  assert.equal(s.pids().length, 1)
  b.set(true)
  await until("the second", () => s.pids().length === 2)
  process.kill(s.pids()[1]!)
  await until("another, since that one ended by itself", () => s.pids().length === 3)
  b.close()
  await until("the last to end", () => !alive(s.pids()[2]!))
})

test("where Fenir can't, it says so and starts nothing", { tags: ["computer.awake"] }, (t) => {
  const { server } = standIn(t), a = openAwake(server, { does: holds("linux", 1) })
  a.start()
  assert.equal(a.on(), null)
})

test("what can't hold it awake is tried later each time", { tags: ["computer.awake"] }, async (t) => {
  const { server } = standIn(t), says = t.mock.method(console, "error", () => {}), waits = () => says.mock.calls.map((c) => Number(/in ([\d.]+) s$/.exec(String(c.arguments[0]))![1]))
  const a = openAwake(server, { does: { file: process.execPath, args: ["-e", "process.exit(1)"] }, againMs: 10 })
  t.after(() => a.close())
  a.start()
  await until("four tries", () => waits().length >= 4)
  assert.deepEqual(waits().slice(0, 4), [0.01, 0.02, 0.04, 0.08])
})

test("the system's own way starts, and ends when it is told to", { skip: !holds(process.platform, 1), tags: ["computer.awake"], timeout: 120_000 }, async () => {
  const its = holds(process.platform, process.pid)!, p = spawn(its.file, its.args, { cwd: path.parse(process.cwd()).root, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
  let said = "", closed = false
  p.stderr.on("data", (x) => { said += x })
  p.on("close", () => { closed = true })
  try {
    await new Promise((go) => setTimeout(go, 8000))
    assert.deepEqual([p.exitCode, p.signalCode, closed], [null, null, false], said)
    p.kill()
    await until("its process to end", () => p.exitCode !== null || p.signalCode !== null, 20_000)
    await until("what it says to end", () => closed, 20_000)
  } finally { p.kill("SIGKILL"); p.stderr.destroy() }
})
