// What one person's commands may take of a disk that others use too, and what is removed with a chat.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import type { Command } from "@fenir/protocol"
import { NoBox } from "../src/asks.ts"
import { openDesks } from "../src/desks.ts"
import { openJobs } from "../src/jobs.ts"
import { openRoom } from "../src/room.ts"
import { computer } from "./contained.ts"
import { folder, until, windows } from "./helpers.ts"

const mb = 1e6, how = { signal: new AbortController().signal, part: async () => {} }

test("removing a chat's files leaves another person's alone, whatever is asked for", { tags: ["work.files-go", "household.isolation"] }, async (t) => {
  const c = computer(t), { doing } = openJobs({ dir: c.runner, records: c.records })
  for (const space of ["s-ana", "s-ben"]) fs.writeFileSync(path.join(c.work("j1", space), "x"), space)
  await doing("s-ana", { do: "clear", job: "j1" }, how)
  assert.deepEqual(["s-ana", "s-ben"].map((s) => fs.readdirSync(path.join(c.runner, "jobs", s))), [[], ["j1"]])
  fs.writeFileSync(path.join(c.work("j1", "s-ana"), "x"), "x")
  await doing("s-ana", { do: "drop", job: "j1" }, how)
  assert.deepEqual(["s-ana", "s-ben"].map((s) => fs.readdirSync(path.join(c.runner, "jobs", s))), [[], ["j1"]])
  for (const job of ["../s-ben", "..", "", "../s-ben/j1"]) for (const what of ["drop", "clear"]) await assert.rejects(doing("s-ana", { do: what, job }, how))
  assert.equal(fs.readFileSync(path.join(c.work("j1", "s-ben"), "x"), "utf8"), "s-ben")
})

test("where nothing can run in a box, a file is handed over without one, but never while something may be in one", { tags: ["file.give"] }, async (t) => {
  const c = computer(t), desks = { ask: async () => { throw new NoBox("This computer can't contain commands") }, keep: () => () => {} }, { doing } = openJobs({ dir: c.runner, records: c.records, desks }), work = c.work("j1")
  fs.writeFileSync(path.join(work, "x.txt"), "two cups")
  fs.writeFileSync(path.join(c.dir, "secret.txt"), "a secret")
  const give = async (file: string) => { const all: unknown[] = []; await doing("s-ana", { do: "hand", job: "j1", file }, { ...how, part: async (x) => { all.push(x) } }); return all }
  assert.deepEqual(await give("x.txt"), [{ size: 8 }, Buffer.from("two cups").toString("base64")])
  for (const name of ["../../../../../secret.txt", path.join(c.dir, "secret.txt"), ".", "gone.txt"]) await assert.rejects(give(name), /There is no file/)
  fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true }))
  await assert.rejects(give("x.txt"), /can't contain/)
  fs.rmSync(path.join(c.runner, "identity.json"))
  c.records.receive({ id: "c-open", space: "s-ben", job: "j2", command: "x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })
  await assert.rejects(give("x.txt"), /can't contain/)
})

test("a file of the person comes into the folder of its chat and nowhere else, and never in place of another", { tags: ["file.take", "household.isolation"], timeout: 60_000 }, async (t) => {
  for (const boxes of [true, false]) {
    const c = computer(t), desks = boxes ? openDesks({ dir: c.runner, idleMs: 50 }) : { ask: async () => { throw new NoBox("This computer can't contain commands") }, keep: () => () => {}, close: () => {} }, { doing } = openJobs({ dir: c.runner, records: c.records, desks }), work = path.join(c.runner, "jobs", "s-ana", "j1", "work")
    t.after(() => desks.close())
    const take = (name: string, parts: string[], more: object = {}) => parts.reduce<Promise<unknown>>(async (before, x, i) => { await before; return doing("s-ana", { do: "take", job: "j1", file: "f1", name, size: parts.join("").length, from: parts.slice(0, i).join("").length, bytes: Buffer.from(x).toString("base64"), ...more }, how) }, Promise.resolve())
    try { await take("a.txt", ["two ", "cups"]) } catch (e) { if (boxes && e instanceof NoBox) continue; throw e } // a computer without boxes
    assert.equal(fs.readFileSync(path.join(work, "a.txt"), "utf8"), "two cups")
    assert.deepEqual(await take("a.txt", ["two cups"]), { name: "a.txt", had: true })
    assert.deepEqual(await take("a.txt", ["six cups"]), { name: "a (2).txt", had: false })
    for (const name of ["../b.txt", "..", ".", "", "/b.txt", "x\\b.txt"]) await assert.rejects(take(name, ["x"]), name)
    for (const job of ["../../s-ben/jobs", "..", ""]) await assert.rejects(take("b.txt", ["x"], { job }), job)
    await assert.rejects(take("b.txt", ["x"], { file: "../b" }))
    const left = `.fenir-coming-${randomUUID()}`, theirs = `.fenir-coming-${randomUUID()}`, note = path.join(work, "..", "coming.json")
    assert.ok(!fs.existsSync(note))
    for (const f of [left, theirs]) fs.writeFileSync(path.join(work, f), "half") // the last time it ended in between, and a file of somebody that is called the same way
    fs.writeFileSync(note, JSON.stringify([left]))
    fs.writeFileSync(path.join(work, "..", "tmp", theirs), "") // whatever a command says there
    await take("c.txt", ["x"])
    assert.deepEqual([left, theirs].map((f) => fs.existsSync(path.join(work, f))), [false, true])
    assert.ok(!fs.existsSync(note))
    for (const f of ["c.txt", theirs]) fs.rmSync(path.join(work, f))
    // A repository leaves it out of what it commits.
    fs.mkdirSync(path.join(work, ".git", "info"), { recursive: true })
    await take("b [1].txt", ["x"])
    assert.match(fs.readFileSync(path.join(work, ".git", "info", "exclude"), "utf8"), /^\/b\\ \\\[1\\\]\.txt$/m)
    assert.deepEqual([fs.readdirSync(work).sort(), fs.existsSync(path.join(c.runner, "jobs", "s-ben"))], [[".git", "a (2).txt", "a.txt", "b [1].txt"], false])
    await doing("s-ana", { do: "drop", job: "j1" }, how)
    await assert.rejects(take("a.txt", ["x"]), /deleted/)
  }
})

test("a file goes on after a pause that is longer than what reads it stays without work", { tags: ["file.give"], timeout: 60_000 }, async (t) => {
  const c = computer(t), desks = openDesks({ dir: c.runner, idleMs: 50 }), { doing } = openJobs({ dir: c.runner, records: c.records, desks }), data = Buffer.alloc(2_500_000, "cups"), got: Buffer[] = []
  t.after(() => desks.close())
  fs.writeFileSync(path.join(c.work("j1"), "x.bin"), data)
  await doing("s-ana", { do: "hand", job: "j1", file: "x.bin" }, { ...how, part: async (x) => { if (typeof x === "string") got.push(Buffer.from(x, "base64")); await pause(1000) } })
  assert.ok(Buffer.concat(got).equals(data))
  await until("it to end", () => !desks.busy())
})

test("a command waits until its folder is empty, and others don't", { tags: ["work.clear"] }, async (t) => {
  const c = computer(t), { doing, waits } = openJobs({ dir: c.runner, records: c.records }), of = (space: string, job: string) => ({ space, job }) as Command
  fs.writeFileSync(path.join(c.work("j1", "s-ana"), "x"), "x")
  const done = doing("s-ana", { do: "clear", job: "j1" }, how)
  assert.deepEqual([of("s-ana", "j1"), of("s-ana", "j2"), of("s-ben", "j1")].map(waits), [true, false, false]) // at once
  await assert.rejects(doing("s-ana", { do: "clear", job: "j1" }, how), /already/)
  await done
  assert.equal(waits(of("s-ana", "j1")), false)
})

test("contained commands go on after another chat's files were removed", { tags: ["work.files-go"] }, async (t) => {
  const c = computer(t), { doing } = openJobs({ dir: c.runner, records: c.records }), write = windows ? "Set-Content x y" : "echo y > x"
  const id = c.start(write)
  assert.deepEqual((await c.end(id)).outcome, { kind: "ended", exitCode: 0 })
  c.records.confirm([id])
  await doing("s-ana", { do: "drop", job: "j1" }, how)
  assert.ok(!fs.existsSync(path.join(c.runner, "jobs", "s-ana", "j1")))
  for (const space of ["s-ana", "s-ben"]) { // on Windows, another person's has to take back what the last one's was given
    const end = await c.end(c.start(write, { job: "j2", space }))
    assert.deepEqual(end.outcome, { kind: "ended", exitCode: 0 }, end.printed)
  }
})

test("what a command that isn't confirmed left goes, and it is asked for again", async (t) => {
  const c = computer(t), { doing } = openJobs({ dir: c.runner, records: c.records, endMs: 300 })
  c.work("j1")
  c.records.receive({ id: "c-open", space: "s-ana", job: "j1", command: "x", shell: "bash", level: "trusted", hosts: [], timeoutMs: 1 })
  await assert.rejects(doing("s-ana", { do: "drop", job: "j1" }, how)) // the server never confirmed it
  assert.deepEqual([fs.existsSync(path.join(c.runner, "jobs", "s-ana", "j1")), c.records.stage("c-open")], [false, "ended"])
  c.records.confirm(["c-open"])
  await doing("s-ana", { do: "drop", job: "j1" }, how)
  assert.deepEqual([c.records.all(), fs.readdirSync(c.records.folder("c-open")).sort()], [[], ["confirmed.json", "gone.json"]])
})

test("a removed command never runs again, also for a server that forgot that it did", { tags: ["work.recover.no-redispatch"] }, async (t) => {
  const c = computer(t), jobs = openJobs({ dir: c.runner, records: c.records }), order = { id: "c-old", space: "s-ana", job: "j1", command: "secret words", shell: "bash", level: "trusted", hosts: [], timeoutMs: 1 } as const
  c.records.receive({ ...order, hosts: [] })
  c.records.settle("c-old", { kind: "ended", exitCode: 3 }, { bytes: 6, head: "secret", tail: "" })
  c.records.confirm(["c-old"])
  await jobs.doing("s-ana", { do: "drop", job: "j1" }, how)
  assert.doesNotMatch(fs.readdirSync(c.records.folder("c-old")).map((f) => fs.readFileSync(path.join(c.records.folder("c-old"), f), "utf8")).join(), /secret/)
  assert.equal(c.records.receive({ ...order, hosts: [] }), "known")
  assert.deepEqual([c.records.stage("c-old"), c.records.open(), c.records.outcome("c-old")], ["ended", ["c-old"], { outcome: { kind: "ended", exitCode: 3 } }])
  assert.deepEqual([jobs.late({ ...order, id: "c-new", hosts: [] }), jobs.late({ ...order, space: "s-ben", hosts: [] })], [true, false])
})

describe("room for each person", { skip: process.platform !== "linux", tags: ["work.room"], concurrency: 3 }, () => {
  /** The runner for everyone but the owner, with room for 30 MB. */
  function shared(t: Parameters<typeof computer>[0]) {
    const c = computer(t)
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true, room: 30 * mb }))
    return c
  }
  test("one that writes too much is stopped and says why, and room can be made", async (t) => {
    const c = shared(t), ben = c.start("head -c 5M /dev/zero > a; sleep 4; echo fine", { space: "s-ben" })
    const end = await c.end(c.start("for i in $(seq 45); do head -c 1M /dev/zero > f$i; sleep 0.05; done; sleep 60"))
    assert.deepEqual(end.outcome, { kind: "stopped", by: "disk" })
    assert.match(end.printed, /\[Fenir\] Stopped\. Files from commands take [\d.]+ GB on Fenir's computer, and each person has room for 0 GB\. Delete files/)
    assert.deepEqual((await c.end(ben)).outcome, { kind: "ended", exitCode: 0 }, "another person's goes on")
    assert.deepEqual((await c.end(c.start("rm f*; ls | wc -l"))).outcome, { kind: "ended", exitCode: 0 })
    assert.equal((await c.end(c.start("head -c 5M /dev/zero > g; sleep 3"))).outcome.kind, "ended")
  })
  test("one that is over before anyone looks says so too, and what others print counts", async (t) => {
    const c = shared(t), end = await c.end(c.start("head -c 45M /dev/zero > a"))
    assert.deepEqual(end.outcome, { kind: "ended", exitCode: 0 })
    assert.match(end.printed, /\[Fenir\] It ended, but/)
    await c.end(c.start("rm a"))
    const talks = c.start("head -c 25M /dev/zero | tr '\\0' x; sleep 6", { job: "j2" }), both = await c.end(c.start("sleep 1; head -c 10M /dev/zero > b; sleep 20"))
    assert.deepEqual(both.outcome, { kind: "stopped", by: "disk" })
    await c.end(talks)
  })
  test("one that ends right after a look is looked at again, also when others made room meanwhile", async (t) => {
    const dir = folder(t), over = new AbortController()
    let left = 1e11
    const room = await openRoom({ folder: dir, outputs: () => [], most: mb, free: () => left += 50 * mb })
    if (!("watch" in room)) return assert.fail(room.why)
    const watching = room.watch(over.signal).catch(() => undefined)
    await new Promise((r) => setTimeout(r, 30))
    fs.writeFileSync(path.join(dir, "big"), Buffer.alloc(20 * mb, 1))
    assert.match((await room.after?.()) ?? "", /Files from commands take/)
    over.abort()
    await watching
  })
  test("the owner can give more, or take the limit away", async (t) => {
    const c = computer(t), portion = (disk: number | null) => ({ portion: { memory: 50, processes: 1024, disk, hours: null } })
    fs.writeFileSync(path.join(c.runner, "identity.json"), JSON.stringify({ containedOnly: true }))
    for (const disk of [1, null]) assert.deepEqual((await c.end(c.start("head -c 5M /dev/zero > a; echo fine", portion(disk)))).outcome, { kind: "ended", exitCode: 0 })
  })
  test("nothing more starts with twice as much, or with the disk full", async (t) => {
    const c = shared(t)
    fs.writeFileSync(path.join(c.work("j2"), "big"), Buffer.alloc(70 * mb, 1))
    const { outcome } = await c.end(c.start("echo x"))
    assert.match(outcome.kind === "refused" ? outcome.why : "", /each person has room for/)
    const dir = folder(t), full = await openRoom({ folder: dir, outputs: () => [], free: () => 5e8 })
    assert.match("why" in full ? full.why : "", /almost no room left/)
  })
  test("what a command shut away, or made empty, counts too", async (t) => {
    const dir = folder(t), shut = path.join(dir, "shut"), o = { folder: dir, outputs: () => [], alone: true, most: 4 * mb }
    fs.mkdirSync(shut)
    fs.writeFileSync(path.join(shut, "big"), Buffer.alloc(10 * mb, 1))
    fs.chmodSync(shut, 0)
    if (process.getuid!() !== 0) assert.ok("watch" in await openRoom({ ...o, alone: false })) // another command of theirs could need it shut
    assert.equal(fs.statSync(shut).mode & 0o777, 0)
    assert.ok("why" in await openRoom(o))
    fs.chmodSync(shut, 0o700)
    fs.rmSync(shut, { recursive: true })
    for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(dir, `e${i}`), "")
    assert.ok("why" in await openRoom(o))
  })
})
