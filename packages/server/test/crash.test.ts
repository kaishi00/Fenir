// The plan's crash table and its disconnect and shutdown table, with real processes.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { lines, running as processRuns, tally, until, windows } from "../../runner/test/helpers.ts"
import { rig } from "./rig.ts"

type Rig = Awaited<ReturnType<typeof rig>>
const pause = (seconds: number) => (windows ? `Start-Sleep -Milliseconds ${seconds * 1000}` : `sleep ${seconds}`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const count = (r: Rig) => lines(r.tally).length
const outcome = async (r: Rig, id: string) => (await r.view(id)).outcome

async function running(t: TestContext, command: (r: Rig) => string): Promise<{ r: Rig; id: string }> {
  const r = await rig(t)
  await r.startRunner()
  const id = await r.queue(command(r))
  await r.state(id, "running")
  return { r, id }
}

/** Restarts both sides and lets them talk. Nothing may start again. */
async function nothingMore(r: Rig, id: string, times: number): Promise<void> {
  const before = await outcome(r, id)
  const holder = r.holderPid(id)
  for (let i = 0; i < 3; i++) {
    await r.killRunner()
    await r.killServer()
    await r.startServer()
    await r.startRunner()
    await until("the runner to be back", async () => (await r.api("GET", "/v1/runners")).runners[0].connection === "connected")
    await sleep(300)
  }
  assert.deepEqual(await outcome(r, id), before)
  assert.equal(r.holderPid(id), holder, "another holder was started")
  assert.equal(count(r), times)
}

describe("crashes", { concurrency: 4 }, () => {
  test("the runner, after it receives a command and before the claim: it starts once", { tags: ["work.recover.result-arrives"] }, async (t) => {
    const r = await rig(t)
    await r.startRunner("after-receive")
    const id = await r.queue(tally(r.tally))
    await r.has(id, "paused")
    await r.killRunner()
    assert.equal(count(r), 0)
    await r.startRunner()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "ended", exitCode: 0 })
    assert.equal(count(r), 1)
  })

  test("the runner, while the command runs on: its result arrives", { tags: ["work.recover.result-arrives"] }, async (t) => {
    const { r, id } = await running(t, (r) => `${pause(3)}\n${tally(r.tally)}`)
    await r.killRunner()
    await r.startRunner()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "ended", exitCode: 0 })
    assert.equal(count(r), 1)
  })

  for (const [point, times] of [["after-claim", 0], ["before-save", 1]] as const)
    test(`the holder, ${point}: unknown, and never run again`, { tags: ["work.recover.no-redispatch"] }, async (t) => {
      const r = await rig(t)
      await r.startRunner(point)
      const id = await r.queue(tally(r.tally))
      await r.has(id, "paused")
      await r.killHolder(id)
      await r.state(id, "settled")
      assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "holder-lost" })
      assert.equal(count(r), times)
      if (times) assert.deepEqual((await r.view(id)).output, { bytes: 0, head: "", tail: "" }, "what it printed until then is told")
      await nothingMore(r, id, times)
    })

  test("the whole computer: waiting while it is away, then unknown", { tags: ["work.recover.no-redispatch"] }, async (t) => {
    const { r, id } = await running(t, (r) => `${windows ? "Set-Content -Value $PID -LiteralPath" : "echo $$ >"} '${path.join(r.dir, "pid")}'\n${pause(60)}\n${tally(r.tally)}`)
    await until("the command's process id", () => lines(path.join(r.dir, "pid")).length === 1)
    await r.killRunner()
    await r.killHolder(id)
    const pid = Number(lines(path.join(r.dir, "pid"))[0])
    // On Windows the command ends with its holder, so it can be gone already.
    if (windows) spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"])
    else process.kill(-pid, "SIGKILL")
    await until("the command to be gone", () => !processRuns(pid))
    await until("the wait to show", async () => /may still be running/.test((await r.view(id)).waiting ?? ""))
    assert.equal((await r.view(id)).state, "running")
    await r.startRunner()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "holder-lost" })
    await nothingMore(r, id, 0)
  })

  test("the server, while the command runs: the result arrives", { tags: ["work.recover.result-arrives"] }, async (t) => {
    const { r, id } = await running(t, (r) => `${pause(2)}\n${tally(r.tally)}`)
    await r.killServer()
    await r.has(id, "end.json")
    await r.startServer()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "ended", exitCode: 0 })
    assert.equal(count(r), 1)
  })

  for (const how of ["deleted", "put back from an old copy"])
    test(`the runner's record, ${how}: unknown, and never run again`, { tags: ["work.recover.no-redispatch"] }, async (t) => {
      const r = await rig(t)
      await r.startRunner()
      const first = await r.queue("echo first")
      await r.state(first, "settled")
      await r.has(first, "confirmed.json")
      await sleep(500) // nothing may be half written while it is copied
      const copy = path.join(r.dir, "copy")
      fs.cpSync(r.records, copy, { recursive: true, filter: (f) => !/[\\/](s[0-9a-f]{12})$/.test(f) })
      const id = await r.queue(`${pause(2)}\n${tally(r.tally)}`)
      await r.state(id, "running")
      await r.killRunner()
      await r.has(id, "end.json")
      await sleep(500)
      fs.rmSync(r.records, { recursive: true, maxRetries: 20, retryDelay: 100 })
      if (how !== "deleted") fs.cpSync(copy, r.records, { recursive: true })
      await r.startRunner()
      await r.state(id, "settled")
      assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "record-lost" })
      await sleep(1000)
      assert.equal(count(r), 1)
      assert.equal(fs.existsSync(r.record(id)), false, "it was sent again")
      assert.deepEqual(await outcome(r, first), { kind: "ended", exitCode: 0 })
      // The new record is good from here on.
      const next = await r.queue("echo next")
      await r.state(next, "settled")
      assert.deepEqual(await outcome(r, next), { kind: "ended", exitCode: 0 })
    })
})

describe("disconnects and shutdowns", { concurrency: 4 }, () => {
  test("a lost connection: waiting, nothing sent, and the result arrives after", { tags: ["work.disconnect.waits", "work.disconnect.result-arrives"] }, async (t) => {
    const { r, id } = await running(t, (r) => `${pause(6)}\n${tally(r.tally)}`)
    r.cut()
    await until("the wait to show", async () => /may still be running/.test((await r.view(id)).waiting ?? ""))
    const later = await r.queue(tally(r.tally))
    await r.has(id, "end.json")
    await sleep(500)
    assert.equal((await r.view(id)).state, "running", "the server can't know yet")
    assert.equal((await r.view(later)).state, "queued")
    r.mend()
    await r.state(id, "settled")
    await r.state(later, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "ended", exitCode: 0 })
    assert.equal(count(r), 2)
  })

  test("the holder is lost during a lost connection: waiting until it is back, then unknown", { tags: ["work.disconnect.waits"] }, async (t) => {
    const { r, id } = await running(t, () => pause(30))
    r.cut()
    await r.killHolder(id)
    await until("the wait to show", async () => (await r.view(id)).waiting !== undefined)
    assert.equal((await r.view(id)).state, "running")
    r.mend()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "holder-lost" })
  })

  test("a confirmed shutdown mid-command: unknown at once", { tags: ["work.shutdown.confirmed"] }, async (t) => {
    const { r, id } = await running(t, (r) => `${pause(60)}\n${tally(r.tally)}`)
    await r.shutRunner()
    const view = await r.view(id)
    assert.deepEqual([view.state, view.outcome, view.connection], ["settled", { kind: "unknown", why: "shutdown" }, "shut-down"])
    const later = await r.queue(tally(r.tally))
    assert.equal((await r.view(later)).waiting, `${os.hostname()} is asleep or away. This starts when it is back.`)
    await r.startRunner()
    await r.state(later, "settled")
    assert.equal(count(r), 1, "only the one that never started ran")
  })

  test("a shutdown while a slow holder hasn't claimed its command: it can't start afterwards", { tags: ["work.shutdown.confirmed"] }, async (t) => {
    const r = await rig(t)
    await r.startRunner("before-claim")
    const id = await r.queue(tally(r.tally))
    await r.has(id, "paused")
    await r.shutRunner()
    assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "shutdown" })
    assert.equal(count(r), 0)
  })

  test("a shutdown the server can't hear: waiting, and unknown at the next start", { tags: ["work.shutdown.confirmed"] }, async (t) => {
    const { r, id } = await running(t, () => pause(60))
    r.cut()
    await r.shutRunner()
    await until("the wait to show", async () => (await r.view(id)).connection === "disconnected")
    assert.equal((await r.view(id)).state, "running")
    r.mend()
    await r.startRunner()
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "unknown", why: "shutdown" })
  })

  test("a person's stop reaches the command", { tags: ["work.stop"] }, async (t) => {
    const { r, id } = await running(t, () => pause(60))
    await r.api("POST", `/v1/spaces/${r.space}/commands/${id}/stop`)
    await r.state(id, "settled")
    assert.deepEqual(await outcome(r, id), { kind: "stopped", by: "person" })
  })

  test("a second runner on the same folder is refused", async (t) => {
    const r = await rig(t)
    const first = await r.startRunner()
    await assert.rejects(r.startRunner(), /already uses this folder/)
    first.kill("SIGKILL")
  })
})

test("50 kills at random moments: every command ends as ended or unknown, and none runs twice", { tags: ["work.recover.no-redispatch"] }, async (t) => {
  const r = await rig(t)
  await r.startRunner()
  const ids: string[] = []
  const at = (i: number) => path.join(r.dir, `tally-${i}`)
  for (let i = 0; i < 50; i++) {
    const id = await r.queue(`${pause(0.1)}\n${tally(at(i))}`)
    ids.push(id)
    await sleep(Math.random() * (windows ? 1500 : 400))
    const victim = ["server", "runner", "holder"][i % 3]
    if (victim === "server") { await r.killServer(); await r.startServer() }
    else if (victim === "runner") { await r.killRunner(); await r.startRunner() }
    else if (fs.existsSync(path.join(r.record(id), "holder.pid"))) await r.killHolder(id)
  }
  const kinds: Record<string, number> = {}
  for (const id of ids) await r.state(id, "settled")
  await sleep(1000) // a command whose holder was killed may still be finishing
  for (const [i, id] of ids.entries()) {
    const o = (await outcome(r, id))!
    kinds[o.kind] = (kinds[o.kind] ?? 0) + 1
    const times = lines(at(i)).length
    if (o.kind === "ended") assert.equal(times, 1, `${id} ended with a tally of ${times}`)
    else {
      assert.equal(o.kind, "unknown")
      assert.ok(times <= 1, `${id} ran ${times} times`)
    }
  }
  t.diagnostic(JSON.stringify(kinds))
})
