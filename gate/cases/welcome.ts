import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/welcome"]
const at = "/v1/welcome", none = { chat: null, left: [] }

export const cases: Cases = {
  "welcome": async (h) => {
    const { ana, ben, gia } = h.people
    for (const who of [undefined, ana.secret]) assert.equal((await h.call(who, "GET", at)).status, 401)
    // Only whoever set Fenir up gets it, with their own chat.
    for (const p of [ben, gia]) assert.deepEqual(await h.ok(p.key, "GET", at), none)
  },
  "welcome-change": async (h) => {
    const { ana, ben, gia } = h.people
    for (const who of [undefined, ana.secret]) assert.equal((await h.call(who, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: true })).status, 400)
    assert.deepEqual(await h.ok(ana.key, "PUT", at, { on: false }), none)
  },
}
