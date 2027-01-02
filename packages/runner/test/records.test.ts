import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { once } from "node:events"
import { test, type TestContext } from "node:test"
import type { Command } from "@fenir/protocol"
import { openRecords, writeDurable } from "../src/records.ts"

const child = path.join(import.meta.dirname, "fixtures", "write-child.ts")

function folder(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-records-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}
const command = (id: string): Command =>
  ({ id, space: "s-ana", job: "j1", command: "echo hi", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })

test("receiving the same command twice keeps one", (t) => {
  const dir = folder(t)
  const records = openRecords(dir)
  assert.equal(records.stage("command-1"), "none")
  assert.equal(records.receive(command("command-1")), "new")
  assert.equal(records.receive(command("command-1")), "known")
  assert.equal(records.stage("command-1"), "received")
  assert.deepEqual(records.command("command-1"), command("command-1"))
  assert.deepEqual(records.open(), ["command-1"])
  assert.deepEqual(openRecords(dir).open(), ["command-1"])
})

test("a command that comes back is the same one when other networks are home by then", (t) => {
  const records = openRecords(folder(t))
  records.receive({ ...command("command-1"), home: ["203.0.113.0/24"] })
  assert.equal(records.receive({ ...command("command-1"), home: [] }), "known")
  assert.deepEqual(records.command("command-1").home, []) // it hasn't begun, so it goes by what is home now
  assert.equal(records.receive(command("command-1")), "known")
})

test("a command that comes back with another key or none is the same one, and keeps what it came with", (t) => {
  const records = openRecords(folder(t))
  records.receive({ ...command("command-1"), key: "one" })
  assert.equal(records.receive({ ...command("command-1"), key: "two" }), "known")
  assert.equal(records.receive(command("command-1")), "known")
  assert.equal(records.command("command-1").key, "one")
})

test("one that comes again after Fenir moved goes by where it is now, and opens nothing else", (t) => {
  const records = openRecords(folder(t)), near = (address: string, host = "nas"): Command => ({ ...command("command-1"), near: { hosts: [host], fenir: { port: 8420, doors: [], addresses: [address] } } })
  records.receive(near("192.168.1.10"))
  assert.equal(records.receive(near("192.168.1.11")), "known")
  assert.deepEqual(records.command("command-1"), near("192.168.1.11"))
  assert.throws(() => records.receive(near("192.168.1.11", "printer")), /another command/)
  const less = { ...near("192.168.1.11"), near: { ...near("192.168.1.11").near!, hosts: [] } }
  assert.equal(records.receive(less), "known")
  assert.deepEqual(records.command("command-1"), less)
  assert.throws(() => records.receive(near("192.168.1.11")), /another command/)
  assert.throws(() => records.receive(command("command-1")), /another command/)
})

test("an id that comes back with another command is refused", (t) => {
  const records = openRecords(folder(t))
  records.receive(command("command-1"))
  assert.throws(() => records.receive({ ...command("command-1"), command: "echo other" }), /another command/)
  assert.equal(records.command("command-1").command, "echo hi")
})

test("a damaged record says which file it is", (t) => {
  const dir = folder(t)
  openRecords(dir)
  for (const damaged of ["{\"id\":", "null", "{}"]) {
    fs.writeFileSync(path.join(dir, "record.json"), damaged)
    assert.throws(() => openRecords(dir), /record\.json is damaged/, damaged)
  }
})

test("a damaged count of changes says which file it is, and a lost one counts as older", (t) => {
  const dir = folder(t)
  const records = openRecords(dir)
  records.receive(command("command-1"))
  const file = path.join(dir, "changes.json")
  for (const damaged of ["{\"changes\":", "null", "{}"]) {
    fs.writeFileSync(file, damaged)
    assert.throws(() => openRecords(dir), /changes\.json is damaged/, damaged)
  }
  fs.rmSync(file)
  assert.equal(openRecords(dir).id, records.id)
  assert.ok(openRecords(dir).changes < records.changes)
})

test("no file that was made once is ever replaced", (t) => {
  const dir = folder(t), made = new Set<string>(), replaced = new Set<string>()
  const [link, rename] = [fs.linkSync, fs.renameSync]
  t.mock.method(fs, "linkSync", ((from, to) => { link(from, to); made.add(String(to)) }) as typeof fs.linkSync)
  t.mock.method(fs, "renameSync", ((from, to) => { rename(from, to); replaced.add(String(to)) }) as typeof fs.renameSync)
  const records = openRecords(dir)
  for (const id of ["command-1", "command-2"]) {
    records.receive(command(id))
    records.noteStart(id)
    records.settle(id, { kind: "ended", exitCode: 0 })
    records.confirm([id])
    records.receive(command(id))
    records.confirm([id])
  }
  openRecords(dir)
  assert.ok(made.size && replaced.size)
  assert.deepEqual([...replaced].filter((f) => made.has(f)), [])
})

test("one of 20 processes gets the claim", async (t) => {
  const file = path.join(folder(t), "claim.json")
  const results = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const p = spawn(process.execPath, [child, "claim", file, String(i)], { stdio: ["ignore", "pipe", "inherit"] })
    let out = ""
    p.stdout.on("data", (d) => (out += d))
    await once(p, "close")
    return out.trim()
  }))
  assert.equal(results.filter((r) => r === "true").length, 1)
  assert.equal(results.filter((r) => r === "false").length, 19)
  assert.equal(fs.readFileSync(file, "utf8"), String(results.indexOf("true")))
})

test("a write killed at any moment leaves the old file or the new one", async (t) => {
  const dir = folder(t)
  const whole = new Set(["a".repeat(200_000), "b".repeat(200_000)])
  const seen = new Set<string>()
  const round = async (i: number) => {
    const file = path.join(dir, `file-${i}`)
    const p = spawn(process.execPath, [child, "loop", file], { stdio: ["ignore", "pipe", "inherit"] })
    // Every other round waits for the second write, so a slow disk is killed on both contents too.
    for (let written = 0; written < 1 + (i % 2);) written += (await once(p.stdout, "data"))[0].length
    await new Promise((r) => setTimeout(r, Math.random() * 20))
    p.kill("SIGKILL")
    await once(p, "close")
    const text = fs.readFileSync(file, "utf8")
    assert.ok(whole.has(text), `round ${i}: ${text.length} characters`)
    seen.add(text[0]!)
  }
  for (let i = 0; i < 200; i += 8) await Promise.all(Array.from({ length: 8 }, (_, k) => round(i + k)))
  assert.equal(seen.size, 2, "the kills should land on both contents")
})

test("the first outcome stays", (t) => {
  const records = openRecords(folder(t))
  records.receive(command("command-1"))
  const output = { bytes: 2, head: "hi", tail: "" }
  assert.equal(records.settle("command-1", { kind: "ended", exitCode: 0 }, output), true)
  assert.equal(records.settle("command-1", { kind: "unknown", why: "holder-lost" }), false)
  assert.equal(records.stage("command-1"), "ended")
  assert.deepEqual(records.outcome("command-1"), { outcome: { kind: "ended", exitCode: 0 }, output })
  records.confirm(["command-1", "never-seen"])
  assert.deepEqual(records.open(), [])
  assert.equal(records.receive(command("command-1")), "known")
  assert.deepEqual(records.open(), ["command-1"], "a server that asks again is told again")
})

test("a lost or older record can be told from the real one", (t) => {
  const dir = folder(t)
  const live = path.join(dir, "live")
  const records = openRecords(live)
  records.receive(command("command-1"))
  fs.cpSync(live, path.join(dir, "copy"), { recursive: true })
  const before = records.changes
  records.noteStart("command-1")
  assert.ok(records.changes > before)
  assert.equal(openRecords(live).changes, records.changes)

  const older = openRecords(path.join(dir, "copy"))
  assert.equal(older.id, records.id)
  assert.ok(older.changes < records.changes)

  fs.rmSync(live, { recursive: true })
  assert.notEqual(openRecords(live).id, records.id)
})

test("a full disk refuses a command instead of half keeping it", (t) => {
  const records = openRecords(folder(t))
  const real = fs.writeSync
  t.mock.method(fs, "writeSync", ((...args: Parameters<typeof fs.writeSync>) => {
    if (String(args[1]).includes("echo hi")) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })
    return real(...args)
  }) as typeof fs.writeSync)
  assert.throws(() => records.receive(command("command-1")), { code: "ENOSPC" })
  assert.equal(records.stage("command-1"), "none")
  assert.deepEqual(records.open(), [])
  t.mock.restoreAll()
  assert.equal(records.receive(command("command-1")), "new")
})

test("an id can't name a path outside the record", (t) => {
  const records = openRecords(folder(t))
  assert.throws(() => records.receive(command("../outside")))
  assert.throws(() => records.stage(".."))
})

test("a failed exclusive write leaves nothing behind", (t) => {
  const dir = folder(t)
  assert.equal(writeDurable(path.join(dir, "x"), "1", { exclusive: true }), true)
  assert.equal(writeDurable(path.join(dir, "x"), "2", { exclusive: true }), false)
  assert.deepEqual(fs.readdirSync(dir), ["x"])
  assert.equal(fs.readFileSync(path.join(dir, "x"), "utf8"), "1")
})
