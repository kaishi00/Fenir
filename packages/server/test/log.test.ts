import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { openLog } from "../src/log.ts"

test("what the server says is kept, the last lines of it, and never more than two files", (t) => {
  const dir = folder(t), log = openLog(dir, { now: () => 0, most: 200 })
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
  // A new one goes on where that stopped, and a folder that is gone stops nobody.
  assert.equal(openLog(dir).read({ lines: 1 })[0]!.slice(25), "line 49")
  openLog(path.join(dir, "gone")).add("x")
})
