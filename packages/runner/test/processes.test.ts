import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { startTree } from "../src/processes.ts"
import { fixture, folder, lines, running, until, windows } from "./helpers.ts"

const env = process.env as Record<string, string>

for (const mood of ["polite", "stubborn"])
  test(`stopping ends a ${mood} command, its child and its grandchild`, async (t) => {
    const dir = folder(t)
    const pids = path.join(dir, "pids")
    const output = fs.openSync(path.join(dir, "out"), "a")
    const tree = startTree({ file: process.execPath, args: [fixture("family.ts"), pids, "3", mood], cwd: dir, env, mark: path.basename(dir), output })
    fs.closeSync(output)
    await until("three processes", () => lines(pids).length === 3)
    const start = Date.now()
    assert.equal(await tree.stop(5000), true)
    const took = Date.now() - start
    assert.ok(took < 7000, `took ${took} ms`)
    if (mood === "stubborn" && !windows) assert.ok(took >= 5000, `only gave it ${took} ms`)
    for (const pid of lines(pids)) assert.equal(running(Number(pid)), false, `${pid} is still running`)
    await tree.exited
  })

test("a program that isn't there is an error, not an exit", async (t) => {
  const dir = folder(t)
  const output = fs.openSync(path.join(dir, "out"), "a")
  const tree = startTree({ file: path.join(dir, "nothing"), args: [], cwd: dir, env, mark: path.basename(dir), output })
  fs.closeSync(output)
  await assert.rejects(tree.exited, { code: "ENOENT" })
  assert.equal(await tree.stop(100), true)
})

test("stopping also ends what left its group and lost its parent", { skip: windows && "containment ends it there" }, async (t) => {
  const dir = folder(t)
  const pids = path.join(dir, "pids")
  const output = fs.openSync(path.join(dir, "out"), "a")
  const tree = startTree({ file: process.execPath, args: [fixture("leaver.ts"), pids], cwd: dir, env, mark: path.basename(dir), output })
  fs.closeSync(output)
  assert.equal(await tree.exited, 0)
  await until("the one that left", () => lines(pids).length === 1)
  assert.equal(running(Number(lines(pids)[0])), true)
  assert.equal(await tree.stop(1000), true)
  assert.equal(running(Number(lines(pids)[0])), false)
})
