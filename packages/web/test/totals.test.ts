// How much was reused, in words that never claim more than the providers said.
import assert from "node:assert/strict"
import { test } from "node:test"
import { parseSpent, type Spent } from "@fenir/protocol"
import { makeupOf, reused, together } from "../src/settings/totals.ts"

const spent = (input: number, cached: number | null, told = cached === null ? 0 : input): Spent => ({ day: "2026-01-05", account: "one", purpose: "chat", totals: { final: { input, output: 1, cached }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } }, made: { parts: {}, split: 0, told, thought: 0 } })
test("what only some requests said about reuse isn't said of all of them", { tags: ["tokens.where-they-went"] }, () => {
  const said = (...all: Spent[]) => reused(makeupOf(all), together(all))
  assert.deepEqual([said(spent(100, 40)), said(spent(100, 0)), said(spent(100, null))], ["40% reused", "Nothing reused", "Reuse not known"])
  assert.equal(said(spent(10, 10), spent(990, null)), "at least 1% reused")
  assert.equal(said(spent(10, 0), spent(990, null)), "Reuse not known")
  assert.deepEqual([said(spent(5, 5), spent(995, null)), said(spent(406, 406), spent(594, null))], ["Some reused", "at least 40% reused"])
  assert.equal(said(spent(290, 290), spent(710, null)), "at least 29% reused")
  const { made: _, ...older } = spent(100, 40)
  assert.equal(said(...parseSpent({ days: [older] })), "at least 40% reused", "a server from before this says only what was reused")
})
