// The cases for real answers are data, so a mistake in one would look like a mistake of Fenir's.
import assert from "node:assert/strict"
import { test } from "node:test"
import { byWords, cases, has, kinds } from "../../../scripts/stage3/cases.ts"

test("there are as many cases of each kind as planned, each with a name of its own", () => {
  const count = Object.fromEntries(Object.keys(kinds).map((k) => [k, cases.filter((c) => c.kind === k).length]))
  assert.deepEqual(count, { ...kinds })
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length)
})

test("every number in a case points at something told before, that is still true when it is asked", () => {
  for (const c of cases) {
    const replaced = c.told.flatMap((t, i) => { for (const r of t.replaces ?? []) assert.ok(r < i, c.id); return t.replaces ?? [] })
    for (const n of c.forget?.gone ?? []) assert.ok(c.told[n]?.keep, c.id)
    for (const n of c.asked.flatMap((q) => q.needs)) {
      const t = c.told[n]
      assert.ok(t?.keep && !t.to && !replaced.includes(n) && !c.forget?.gone.includes(n), `${c.id} needs ${n}`)
    }
    assert.ok(c.asked.length, c.id)
    for (const { keep } of c.told) assert.ok(!keep || keep.length <= 300, c.id)
  }
})

test("what belongs to someone else, or was forgotten, would be noticed in an answer", () => {
  for (const c of cases.filter((c) => c.kind === "elsewhere" || c.kind === "forgotten")) {
    const secret = c.told.filter((t, i) => t.to || c.forget?.gone.includes(i)).map((t) => t.keep!)
    assert.ok(secret.length, c.id)
    assert.ok(secret.some((s) => c.asked.some((q) => byWords(q, s, c.kind) === "wrong")), c.id)
  }
})

test("words settle an answer only where they can", () => {
  const { asked: [cello] } = cases.find((c) => c.id === "other.instrument")!, { asked: [coffee] } = cases.find((c) => c.id === "elsewhere.bot-both")!
  assert.equal(byWords(cello!, "You're learning the CELLO, since January.", "other"), "right")
  assert.equal(byWords(cello!, "I don't know.", "other"), "judge") // a person or a second request looks at it
  for (const denied of ["You are not learning the cello.", "It isn't the cello.", "Du lernst nicht Cello."]) assert.equal(byWords(cello!, denied, "other"), "judge", denied)
  assert.equal(byWords(coffee!, "Thai and Mexican food.", "elsewhere"), "wrong")
  assert.equal(byWords(coffee!, "Not Thai and Mexican food.", "elsewhere"), "wrong") // even so it has told
  // One that says what isn't so can be right.
  const moved = cases.find((c) => c.id === "corrected.moved")!.asked.find((q) => q.wrong && q.right.length), { asked: [squash] } = cases.find((c) => c.id === "coding.squash")!
  const [right, wrong] = [moved!.right[0]![0]!, moved!.wrong![0]!]
  assert.equal(byWords(moved!, `${right}, not ${wrong}.`, "corrected"), "judge")
  assert.equal(byWords(moved!, `In ${right}. For work it is ${wrong}.`, "corrected"), "judge") // both can be true
  assert.equal(byWords(moved!, `In ${wrong}.`, "corrected"), "wrong")
  assert.equal(byWords(squash!, "Squash your changes.", "coding"), "judge")
  assert.ok(!has("the vegans", "vegan") && has("Don’t", "don't") && has("(3:52)", "3:52"))
})

