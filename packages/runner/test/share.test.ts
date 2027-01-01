import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { ownPart, takeShare } from "../src/share.ts"
import { folder } from "./helpers.ts"

test("a runner has a part of its own only where the system gave it one", () => {
  assert.equal(ownPart("0::/system.slice/fenir-household.service/runner\n"), "/sys/fs/cgroup/system.slice/fenir-household.service")
  assert.equal(ownPart("0::/system.slice/fenir-household.service/person-a1-b2\n"), "/sys/fs/cgroup/system.slice/fenir-household.service")
  for (const lines of ["", "0::/\n", "0::/runner\n", "0::/user.slice/session-1.scope\n", "4:memory:/runner\n"]) assert.equal(ownPart(lines), undefined, lines)
})

// The files are ordinary ones here. That the system obeys them is checked where it is installed (scripts/stage4/own-account.ts).
test("a person gets half of what everyone has together, or what the owner says", (t) => {
  const part = folder(t)
  assert.equal(takeShare("ben", undefined, 42, undefined), false)
  assert.equal(takeShare("ben", undefined, 42, part), false)
  fs.writeFileSync(path.join(part, "memory.max"), "8000\n")
  assert.equal(takeShare("ben", undefined, 42, part), true)
  const read = (name: string) => fs.readFileSync(path.join(part, "person-ben", name), "utf8")
  assert.deepEqual([read("memory.max"), read("pids.max"), read("cgroup.procs")], ["4000", "1024", "42"])
  takeShare("ben", { memory: 25, processes: null }, 42, part)
  assert.deepEqual([read("memory.max"), read("pids.max")], ["2000", "max"])
})
