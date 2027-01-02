import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/awake"]
const at = "/v1/awake"

export const cases: Cases = {
  "awake": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", at)).status, 401)
    for (const p of [ben, gia]) assert.deepEqual(await h.ok(p.key, "GET", at), { on: null })
    assert.deepEqual(await h.ok(ana.key, "GET", at), { on: true })
  },
  "awake-change": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "no" })).status, 400)
    assert.deepEqual(await h.ok(ana.key, "GET", at), { on: true })
    for (const on of [false, true]) { await h.ok(ana.key, "PUT", at, { on }); assert.deepEqual(await h.ok(ana.key, "GET", at), { on }) }
  },
}
