import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/newer"]
const at = "/v1/newer"

export const cases: Cases = {
  "newer": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", at)).status, 401)
    for (const p of [ben, gia]) assert.deepEqual(await h.ok(p.key, "GET", at), { version: "0.1.0", owner: null })
    // The owner learns how much is at work in the household, so that they don't end it unseen, and not whose it is or what about.
    const { owner } = await h.ok(ana.key, "GET", at)
    assert.deepEqual(Object.keys(owner.work).sort(), ["answers", "browsers", "commands", "tasks"])
    assert.ok(Object.values(owner.work).every((n) => typeof n === "number"))
    const said = JSON.stringify(owner)
    for (const p of [ben, gia]) for (const x of [p.id, p.space, p.bot, p.name]) assert.ok(!said.includes(x))
  },
  "newer-change": async (h) => {
    const { ana, ben, gia } = h.people, { owner: { hours } } = await h.ok(ana.key, "GET", at)
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { update: "now" })).status, 401)
    for (const p of [ben, gia]) for (const body of [{ update: "now" }, { update: "idle", version: "0.2.0" }, { hours: { ...hours, alone: true } }, {}]) assert.equal((await h.call(p.key, "PUT", at, body)).status, 409)
    for (const body of [{ update: "soon" }, { hours: { ...hours, zone: "Nowhere" } }, { hours: { ...hours, from: "3" } }, { hours: { ...hours, copies: 0 } }]) assert.equal((await h.call(ana.key, "PUT", at, body)).status, 400)
    assert.deepEqual((await h.ok(ana.key, "GET", at)).owner.hours, hours)
    assert.equal((await h.call(ana.key, "PUT", at, { update: "now", version: "9.9.9" })).status, 409) // another one than they saw
    assert.equal((await h.ok(ana.key, "PUT", at, { hours: { ...hours, alone: true, copies: null } })).owner.hours.copies, null)
    await h.ok(ana.key, "PUT", at, { hours })
  },
}
