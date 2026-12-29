import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/models"]

export const cases: Cases = {
  "models": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/models")).status, 401)
    // Gia has no plan, and nobody else's shows up in her list.
    for (const [p, plan] of [[ana, true], [ben, true], [gia, false]] as const) {
      const before = h.ai.sent.length, { models } = await h.ok(p.key, "GET", "/v1/models")
      assert.equal(models.some((m: any) => m.ref.account === "chatgpt"), plan)
      assert.deepEqual(h.ai.sent.slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner), plan ? [p.name] : [])
    }
  },
}
