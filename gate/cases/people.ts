import assert from "node:assert/strict"
import { others, type Cases, type Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/me"]

export const cases: Cases = {
  "me": (h) => others(h, async (me) => {
    assert.deepEqual(await h.ok(me.key, "GET", "/v1/me"), { person: me.id, space: me.space })
  }),
}
