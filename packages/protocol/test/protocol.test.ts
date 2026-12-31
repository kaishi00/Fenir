import assert from "node:assert/strict"
import { test } from "node:test"
import { parseSyncRequest, parseSyncResponse } from "@fenir/protocol"

const id = "0f8b5c1e-1111-4222-8333-444455556666"
const command = { id, space: "s-ana", job: "j1", command: "echo hi", shell: "bash", level: "contained", hosts: ["example.com"], timeoutMs: 1000 }
const request = { protocol: 1, record: { id: "r1", changes: 3 }, turn: { start: "t1", n: 0 }, reports: [{ id, space: "s-ana", state: "running" }] }

test("a valid request and answer come back unchanged", () => {
  assert.deepEqual(parseSyncRequest(request), request)
  assert.deepEqual(parseSyncRequest({ ...request, closing: true }), { ...request, closing: true })
  const answer = { run: [command], stop: [id], settled: [], send: [], notFound: [] }
  assert.deepEqual(parseSyncResponse(answer), answer)
})

test("a settled report carries every kind of outcome", () => {
  const outcomes = [
    { kind: "ended", exitCode: 0 },
    { kind: "stopped", by: "timeout" },
    { kind: "refused", why: "no containment" },
    { kind: "unknown", why: "holder-lost" },
  ]
  for (const outcome of outcomes) {
    const settled = { ...request, reports: [{ id, space: "s-ana", state: "settled", outcome, output: { bytes: 2, head: "hi", tail: "" } }] }
    assert.deepEqual(parseSyncRequest(settled), settled)
  }
})

test("anything else is refused", () => {
  const report = (r: object) => ({ ...request, reports: [{ id, space: "s-ana", ...r }] })
  const bad: unknown[] = [
    null, [], "x", {}, { ...request, protocol: 2 }, { ...request, record: { id: "r1", changes: -1 } },
    { ...request, closing: "yes" }, { ...request, reports: "none" },
    report({ state: "lost" }),
    report({ state: "settled" }),                                          // no outcome
    report({ state: "running", outcome: { kind: "ended", exitCode: 0 } }), // an outcome too early
    report({ state: "running", output: { bytes: 0, head: "", tail: "" } }),
    report({ state: "settled", outcome: { kind: "unknown", why: "because" } }),
    report({ state: "settled", outcome: { kind: "ended", exitCode: 1.5 } }),
    report({ id: "../../etc", state: "running" }),
  ]
  for (const x of bad) assert.throws(() => parseSyncRequest(x), JSON.stringify(x))
  for (const change of [{ id: "a/b" }, { shell: "zsh" }, { level: "all" }, { hosts: [1] }, { timeoutMs: 0 }, { timeoutMs: 2 ** 31 }, { command: 5 }, { space: ".." }])
    assert.throws(() => parseSyncResponse({ run: [{ ...command, ...change }], stop: [], settled: [], send: [], notFound: [] }), JSON.stringify(change))
})
