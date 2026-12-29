import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../packages/runner/test/helpers.ts"
import type { Behavior } from "./behaviors.ts"
import { read, record, type Check } from "./checks.ts"
import { matrix, type TestResult } from "./matrix.ts"
import reporter from "./reporter.ts"

const passed = (behavior: string, ...systems: TestResult["system"][]): TestResult[] => systems.map((system) => ({ behavior, system, test: "it holds", result: "passed" }))
const check = (system: Check["system"], shows: Check["shows"]): Check => ({ system, check: "Restarted", date: "2026-12-29", commit: "711c65b", saw: "ran once", shows })
const everywhere = passed("a.b", "Linux", "Mac", "Windows")

test("a behavior is complete once a test passed on every system", () => {
  const it: Record<string, Behavior> = { "a.b": { promise: "It holds." } }
  const { text, problems } = matrix(it, everywhere, [])
  assert.deepEqual(problems, [])
  assert.match(text, /`a\.b`.*It holds\..*\| complete \|/)
  assert.deepEqual(matrix(it, passed("a.b", "Linux", "Mac"), []).problems, ["a.b: no test passed on Windows"])
  assert.deepEqual(matrix(it, [], []).problems, ["a.b: no test passed on Linux, no test passed on Mac, no test passed on Windows"])
})

test("a skipped test shows nothing, and a failed one counts against it", () => {
  const it = { "a.b": { promise: "It holds." } }
  const but = (result: TestResult["result"]) => matrix(it, [...passed("a.b", "Linux", "Mac"), { ...everywhere[2]!, result }], []).problems
  assert.deepEqual(but("skipped"), ["a.b: no test passed on Windows"])
  assert.deepEqual(matrix(it, [...everywhere, { ...everywhere[2]!, result: "failed" }], []).problems, ["a.b: a test failed on Windows"])
})

test("tests don't stand in for a real computer", () => {
  const it: Record<string, Behavior> = { "a.b": { promise: "It holds.", real: ["Mac", "Windows"] } }
  assert.deepEqual(matrix(it, everywhere, [check("Mac", { "a.b": "passed" })]).problems, ["a.b: not tried on a real Windows computer"])
  assert.deepEqual(matrix(it, everywhere, [check("Mac", { "a.b": "passed" }), check("Windows", { "a.b": "failed" })]).problems, ["a.b: doesn't work on a real Windows computer"])
  assert.deepEqual(matrix(it, everywhere, [check("Mac", { "a.b": "passed" }), check("Windows", { "a.b": "passed" })]).problems, [])
})

test("a behavior that needs several parts needs a joined test, and only that counts as one", () => {
  const it: Record<string, Behavior> = { "a.b": { promise: "It holds.", joined: true } }
  const joined = (result: TestResult["result"]): TestResult => ({ ...everywhere[0]!, result, joined: true })
  assert.deepEqual(matrix(it, everywhere, []).problems, ["a.b: no joined test passed"])
  assert.deepEqual(matrix(it, [...everywhere, joined("skipped")], []).problems, ["a.b: no joined test passed"])
  assert.deepEqual(matrix(it, [...everywhere, joined("failed")], []).problems, ["a.b: a joined test failed"])
  assert.deepEqual(matrix(it, [...everywhere.slice(1), joined("passed")], []).problems, ["a.b: no test passed on Linux"])
  const { text, problems } = matrix(it, [...everywhere, joined("passed")], [])
  assert.deepEqual(problems, [])
  assert.match(text, /Windows: 1 passed<br>Joined: 1 passed/)
})

test("what isn't complete says why, and what is complete doesn't", () => {
  const it: Record<string, Behavior> = { "a.b": { promise: "It holds.", open: "Comes later." } }
  const { text, problems } = matrix(it, [], [])
  assert.deepEqual(problems, [])
  assert.match(text, /not complete: Comes later\./)
  assert.deepEqual(matrix(it, everywhere, []).problems, ["a.b: complete, so take out its `open`"])
})

test("an id that isn't in the contract is a problem", () => {
  const it = { "a.b": { promise: "It holds." } }
  assert.deepEqual(matrix(it, [...everywhere, ...passed("a.c", "Mac", "Linux")], [check("Mac", { "a.d": "passed" })]).problems, ["a.c isn't in contract/behaviors.ts", "a.d isn't in contract/behaviors.ts"])
})

test("each test with an id becomes one line, and groups and other labels none", async () => {
  const event = (type: string, name: string, tags: string[], more: object = {}) => ({ type, data: { name, tags, details: { type: "test" }, ...more } })
  async function* events() {
    yield event("test:start", "one", ["a.b"])
    yield event("test:pass", "one", ["a.b", "slow", "c.d"])
    yield event("test:pass", "two", ["a.b"], { skip: "not here" })
    yield event("test:fail", "three", ["a.b"])
    yield event("test:pass", "none", [])
    yield event("test:pass", "together", ["a.b"], { file: path.join(import.meta.dirname, "..", "e2e", "chat.test.ts") })
    yield event("test:pass", "alone", ["a.b"], { file: path.join(import.meta.dirname, "e2e.test.ts") })
    yield event("test:pass", "group", ["a.b"], { details: { type: "suite" } })
  }
  const lines: TestResult[] = []
  for await (const line of reporter(events() as never)) lines.push(JSON.parse(line))
  assert.deepEqual(lines.map((l) => [l.behavior, l.test, l.result]), [["a.b", "one", "passed"], ["c.d", "one", "passed"], ["a.b", "two", "skipped"], ["a.b", "three", "failed"], ["a.b", "together", "passed"], ["a.b", "alone", "passed"]])
  assert.deepEqual(lines.filter((l) => l.joined).map((l) => l.test), ["together"])
})

test("a check on a real computer replaces the one before it", (t) => {
  const file = path.join(folder(t), "checks.json")
  record(file, check("Mac", { "a.b": "failed" }))
  record(file, check("Linux", { "a.b": "passed" }))
  record(file, check("Mac", { "a.b": "passed" }))
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), [check("Linux", { "a.b": "passed" }), check("Mac", { "a.b": "passed" })])
})

test("a check that says neither passed nor failed isn't read as one", (t) => {
  const file = path.join(folder(t), "checks.json")
  const wrong = check("Mac", { "a.b": "pass" as never }), why = /Mac, Restarted: a\.b has to be "passed" or "failed", not "pass"/
  assert.throws(() => record(file, wrong), why)
  assert.ok(!fs.existsSync(file))
  fs.writeFileSync(file, JSON.stringify([wrong]))
  assert.throws(() => read(file), why)
})
