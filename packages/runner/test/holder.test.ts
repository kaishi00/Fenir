import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { askToStop, probe, startHolder } from "../src/holder.ts"
import { fixture, folder, holderFile, kill, lines, node, pausedHolder, received, running, tally, until, windows } from "./helpers.ts"

const pause = (seconds: number) => (windows ? `Start-Sleep ${seconds}` : `sleep ${seconds}`)

test("a command finishes after the process that started it is killed", async (t) => {
  const dir = folder(t)
  const file = path.join(dir, "tally")
  const { records, at } = received(dir, "c1", `${pause(2)}\n${tally(file)}\necho done`)
  const starter = spawn(process.execPath, [fixture("start-and-wait.ts"), at], { stdio: ["ignore", "pipe", "inherit"] })
  await once(starter.stdout, "data")
  await until("the claim", () => records.stage("c1") === "claimed")
  assert.equal(await probe(at), "alive")
  await kill(starter)
  await until("the end", () => records.stage("c1") === "ended")
  const end = records.outcome("c1")!
  assert.deepEqual(end.outcome, { kind: "ended", exitCode: 0 })
  assert.equal(end.output!.head.trim(), "done")
  assert.equal(lines(file).length, 1)
  await until("the holder to leave", async () => (await probe(at)) === "gone")
})

test("ending a command leaves one with the same id in another runner's folder alone", async (t) => {
  const [first, second] = [folder(t), folder(t)].map((dir) => received(dir, "c1", pause(60)))
  for (const c of [first!, second!]) startHolder(c.at)
  await until("both", () => [first!, second!].every((c) => fs.existsSync(path.join(c.at, "output.log"))))
  await askToStop(first!.at, "person")
  await until("the first to end", () => first!.records.stage("c1") === "ended")
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(second!.records.stage("c1"), "claimed")
  await askToStop(second!.at, "person")
  await until("the second to end", () => second!.records.stage("c1") === "ended")
})

test("two holders for one command run it once", async (t) => {
  const dir = folder(t)
  const file = path.join(dir, "tally")
  const { records, at } = received(dir, "c1", tally(file))
  const holders = [1, 2].map(() => spawn(process.execPath, [holderFile, at], { stdio: "inherit" }))
  await Promise.all(holders.map((h) => once(h, "close")))
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "ended", exitCode: 0 })
  assert.equal(lines(file).length, 1)
})

for (const [point, count] of [["after-claim", 0], ["before-save", 1]] as const)
  test(`a holder killed at ${point} leaves a tally of ${count}, and nothing runs it again`, async (t) => {
    const dir = folder(t)
    const file = path.join(dir, "tally")
    const { records, at } = received(dir, "c1", tally(file))
    const holder = await pausedHolder(at, point)
    assert.equal(await probe(at), "alive")
    await kill(holder)
    assert.equal(lines(file).length, count)
    assert.equal(records.stage("c1"), "claimed")
    assert.equal(await probe(at), "gone")
    const again = spawn(process.execPath, [holderFile, at], { stdio: "inherit" })
    await once(again, "close")
    assert.equal(lines(file).length, count)
    assert.equal(records.stage("c1"), "claimed")
    assert.equal(await probe(at), "gone")
  })

test("a person can stop a command, and all it started", { tags: ["work.stop"] }, async (t) => {
  const dir = folder(t)
  const pids = path.join(dir, "pids")
  const { records, at } = received(dir, "c1", node("family.ts", pids, "2", "polite"))
  startHolder(at)
  await until("two processes", () => lines(pids).length === 2)
  await askToStop(at, "person")
  await until("the end", () => records.stage("c1") === "ended")
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "stopped", by: "person" })
  for (const pid of lines(pids)) assert.equal(running(Number(pid)), false)
})

test("a command is stopped at its time limit", async (t) => {
  const dir = folder(t)
  const { records, at } = received(dir, "c1", pause(60), { timeoutMs: 1500 })
  startHolder(at)
  await until("the end", () => records.stage("c1") === "ended", 30_000)
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "stopped", by: "timeout" })
})

test("without a limit, or with one longer than a timer can wait, a command ends by itself", async (t) => {
  for (const change of [{ timeoutMs: undefined as never }, { timeoutMs: 2 ** 31 + 5 }]) {
    const { records, at } = received(folder(t), "c1", pause(1), change)
    startHolder(at)
    await until("the end", () => records.stage("c1") === "ended", 30_000)
    assert.deepEqual(records.outcome("c1")!.outcome, { kind: "ended", exitCode: 0 })
  }
})

test("a command stopped before its holder claims it never runs", async (t) => {
  const dir = folder(t)
  const file = path.join(dir, "tally")
  const { records, at } = received(dir, "c1", tally(file))
  await askToStop(at, "person")
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "stopped", by: "person" })
  const late = spawn(process.execPath, [holderFile, at], { stdio: "inherit" })
  await once(late, "close")
  assert.equal(lines(file).length, 0)
})

test("2 GB of output doesn't fill the holder's memory", async (t) => {
  const dir = folder(t)
  const { records, at } = received(dir, "c1", node("print.ts", "big"))
  // It says itself how much it ever had. Asking from outside can take longer than the command.
  const says = `data:text/javascript,import fs from "node:fs"; process.on("exit", () => { fs.writeFileSync(process.env.MOST, String(process.resourceUsage().maxRSS / 1024)) })`
  const most = path.join(dir, "most"), holder = spawn(process.execPath, ["--import", says, holderFile, at], { stdio: "inherit", env: { ...process.env, MOST: most } })
  await once(holder, "exit")
  const { outcome, output } = records.outcome("c1")!
  assert.deepEqual(outcome, { kind: "ended", exitCode: 0 })
  assert.equal(output!.bytes, 2048 * 2 ** 20 + 9)
  assert.equal(output!.head.length, 1000)
  assert.ok(output!.head.startsWith("first0123"))
  assert.equal(output!.tail.length, 1200)
  assert.ok(output!.tail.endsWith("cdeflast"))
  const mb = Number(fs.readFileSync(most, "utf8"))
  assert.ok(mb > 0 && mb < 150, `${mb} MB`)
})

test("output that isn't text still gives a result", async (t) => {
  const dir = folder(t)
  const { records, at } = received(dir, "c1", node("print.ts", "odd"))
  startHolder(at)
  await until("the end", () => records.stage("c1") === "ended")
  const { output } = records.outcome("c1")!
  assert.equal(output!.bytes, 11)
  assert.equal(output!.head, "héllo \ufffd\ufffd\0\ufffd")
  assert.equal(output!.tail, "")
})

test("a result that can't be saved is kept until there is room", async (t) => {
  const dir = folder(t)
  const file = path.join(dir, "tally")
  const { records, at } = received(dir, "c1", tally(file))
  fs.writeFileSync(path.join(at, "full"), "")
  const holder = spawn(process.execPath, ["--import", pathToFileURL(fixture("full-disk.ts")).href, holderFile, at], { stdio: ["ignore", "pipe", "inherit"] })
  const closed = once(holder, "close")
  await once(holder.stdout, "data") // the first try was refused
  assert.equal(records.stage("c1"), "claimed")
  assert.equal(await probe(at), "alive")
  fs.rmSync(path.join(at, "full"))
  await closed
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "ended", exitCode: 0 })
  assert.equal(lines(file).length, 1)
})

test("a command that reads its input finds none and ends", async (t) => {
  const dir = folder(t)
  const { records, at } = received(dir, "c1", windows ? "[Console]::In.ReadToEnd()" : "cat")
  startHolder(at)
  await until("the end", () => records.stage("c1") === "ended", 20_000)
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "ended", exitCode: 0 })
})

test("before a runner is removed, a command that doesn't end when it is asked to is ended anyway", async (t) => {
  const dir = folder(t), { records, at } = received(dir, "c1", windows ? "echo $PID\nStart-Sleep 986" : "trap '' TERM\necho $$\nwhile true; do sleep 986; done")
  startHolder(at)
  const pid = () => Number.parseInt(fs.readFileSync(path.join(at, "output.log"), "utf8"))
  await until("the command to print", () => records.stage("c1") === "claimed" && fs.existsSync(path.join(at, "output.log")) && pid())
  const command = pid(), leaving = spawn(process.execPath, [path.join(path.dirname(holderFile), "main.ts"), "leave", "--dir", dir], { stdio: "inherit" })
  assert.deepEqual(await once(leaving, "exit"), [0, null])
  assert.deepEqual([records.outcome("c1")?.outcome.kind, running(command)], ["stopped", false])
})

test("before a runner is removed, a command whose holder is gone is said, and one that wasn't begun never is", async (t) => {
  const dir = folder(t), file = path.join(dir, "tally"), { records, at } = received(dir, "c1", tally(file)), leave = async () => {
    const [code] = await once(spawn(process.execPath, [path.join(path.dirname(holderFile), "main.ts"), "leave", "--dir", dir], { stdio: "inherit" }), "exit")
    return code
  }
  assert.equal(await leave(), 0)
  await once(spawn(process.execPath, [holderFile, at], { stdio: "inherit" }), "exit")
  assert.deepEqual([records.outcome("c1")?.outcome.kind, lines(file).length], ["stopped", 0])
  await kill(await pausedHolder(received(dir, "c2", tally(file)).at, "after-claim"))
  const began = Date.now()
  assert.equal(await leave(), 1)
  assert.ok(Date.now() - began < 12_000, "it doesn't wait for a holder that is gone")
})

test("a folder too deep for the holder to listen in is a refusal, not a silent loop", { skip: windows && "names there don't depend on the folder" }, async (t) => {
  const { records, at } = received(path.join(folder(t), "deep".repeat(30)), "c1", "echo x")
  startHolder(at)
  await until("the refusal", () => records.outcome("c1"), 10_000)
  assert.equal(records.outcome("c1")!.outcome.kind, "refused")
})

test("the exit code comes through", async (t) => {
  const dir = folder(t)
  const { records, at } = received(dir, "c1", windows ? "cmd /c exit 7" : "exit 7")
  startHolder(at)
  await until("the end", () => records.stage("c1") === "ended")
  assert.deepEqual(records.outcome("c1")!.outcome, { kind: "ended", exitCode: 7 })
})

test("a command that needs an approval is refused while there is none", async (t) => {
  const dir = folder(t)
  const file = path.join(dir, "tally")
  const { records, at } = received(dir, "c1", tally(file), { level: "ask" })
  startHolder(at)
  await until("the end", () => records.stage("c1") === "ended")
  assert.equal(records.outcome("c1")!.outcome.kind, "refused")
  assert.equal(lines(file).length, 0)
})
