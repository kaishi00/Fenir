import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { openLog, whatFailed } from "../src/log.ts"

test("what the server says is kept, the last lines of it, in as many parts as there may be", (t) => {
  let mb: number | null = 2
  const dir = folder(t), log = openLog(dir, { now: () => 0, part: 200, mb: () => mb })
  assert.deepEqual(log.read({ lines: 5 }), [])
  log.add("one\ntwo")
  assert.deepEqual(log.read({ lines: 5 }), ["1970-01-01T00:00:00.000Z one", "1970-01-01T00:00:00.000Z two"])
  for (let i = 0; i < 50; i++) log.add(`line ${i}`)
  assert.deepEqual(log.read({ lines: 2 }).map((l) => l.slice(25)), ["line 48", "line 49"])
  assert.deepEqual(log.read({ lines: 5, words: "LINE 49" }).length, 1)
  assert.ok(fs.readdirSync(dir).length === 2 && fs.readdirSync(dir).every((f) => fs.statSync(path.join(dir, f)).size <= 200))
  for (const more of ["", "x"]) { log.add(`${more}${"é".repeat(900)}`); assert.match(log.read({ lines: 1 })[0]!, /é$/) }
  assert.ok(fs.readdirSync(dir).every((f) => fs.statSync(path.join(dir, f)).size <= 200))
  log.add("line 49")
  // More room keeps more, no limit all, and less takes the oldest away.
  mb = null
  for (let i = 100; i < 200; i++) log.add(`line ${i}`)
  assert.deepEqual(log.read({ words: "line 1" }).map((l) => l.slice(25)), Array.from({ length: 100 }, (_, i) => `line ${100 + i}`))
  mb = 3
  log.add("line 49")
  assert.equal(fs.readdirSync(dir).length, 3)
  assert.deepEqual(log.read({ lines: 2 }).map((l) => l.slice(25)), ["line 199", "line 49"])
  // A new one goes on where that stopped, and a folder that is gone stops nobody.
  assert.equal(openLog(dir).read({ lines: 1 })[0]!.slice(25), "line 49")
  openLog(path.join(dir, "gone")).add("x")
})

test("what failed is named without an error's own words, unless Fenir wrote them", (t) => {
  const thrown = (f: () => unknown): unknown => { try { f() } catch (e) { return e } }
  assert.equal(whatFailed(thrown(() => fs.readFileSync(path.join(folder(t), "walnut")))), "Error ENOENT")
  assert.equal(whatFailed(thrown(() => JSON.parse("walnut"))), "SyntaxError")
  assert.equal(whatFailed(new Error("It hangs")), "Error It hangs")
})

// An administering bot reads the log for the owner, and it has lines about everyone. These are about Fenir itself or its computer, never about something of a person's.
test("no line of the log has an error's own words where it is about something of a person's", () => {
  const src = path.join(import.meta.dirname, "..", "src"), known = ["heard/hearing.ts: What hearing needs", "main.ts: ", "memory/meaning.ts: Search by meaning", "vm-make.ts: ", "vm.ts: ", "web/own.ts: The home's own address"]
  const lines = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).flatMap((f) => fs.readFileSync(path.join(src, f), "utf8").split("\n").filter((l) => /console\.(log|warn|error)\(.*(\.message|host)/.test(l)).map((l) => `${f.replaceAll("\\", "/")}: ${/console\.\w+\([`"]?(.*)/.exec(l)![1]}`))
  assert.ok(lines.length > 5)
  assert.deepEqual(lines.filter((l) => !known.some((k) => l.startsWith(k)) && !l.includes("e instanceof Passes ? e.message : whatFailed(e)")), [])
})
