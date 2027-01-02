import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import type { Cases, Household } from "../household.ts"

export const reads = (): string[] => ["/v1/machines"]
const key = `ssh-ed25519 ${"A".repeat(68)}`, address = { host: "nas.example", user: "eve", port: 22 }
const seen = async (h: Household) => JSON.stringify(await h.ok(h.people.ana.key, "GET", "/v1/machines"))

/** Only the owner has machines. Everyone else is told the same of theirs as of one that doesn't exist, and no computer hears of it. */
const theirs = (method: string, end = "", body?: unknown) => async (h: Household): Promise<void> => {
  const before = await seen(h), heard = await Promise.all([h.listen({ secret: h.localSecret }), h.listen({ secret: h.sharedSecret })])
  try {
    for (const me of [h.people.ben, h.people.gia]) await h.same(me.key, method, `/v1/machines/${h.people.ana.machine}${end}`, `/v1/machines/${h.madeUp}${end}`, body)
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, `/v1/machines/${h.people.ana.machine}${end}`, body)).status, 401)
    assert.deepEqual(heard.flatMap((x) => x.heard()), [])
  } finally { for (const x of heard) x.cut() }
  assert.equal(await seen(h), before)
}
const refused = (method: string, at: string, body?: () => unknown) => async (h: Household): Promise<void> => {
  const before = await seen(h), heard = await Promise.all([h.listen({ secret: h.localSecret }), h.listen({ secret: h.sharedSecret })])
  try {
    for (const me of [h.people.ben, h.people.gia]) assert.deepEqual(await h.call(me.key, method, at, body?.()), { status: 409, body: { error: "Only Fenir's owner can use other machines." } })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, at, body?.())).status, 401)
    assert.deepEqual(heard.flatMap((x) => x.heard()), [])
  } finally { for (const x of heard) x.cut() }
  assert.equal(await seen(h), before)
}

export const cases: Cases = {
  "machines": async (h) => {
    assert.deepEqual((await h.ok(h.people.ana.key, "GET", "/v1/machines")).machines.map((m: any) => m.id), [h.people.ana.machine])
    for (const me of [h.people.ben, h.people.gia]) assert.deepEqual(await h.ok(me.key, "GET", "/v1/machines"), { machines: [] })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/machines")).status, 401)
  },
  "machine-suggestions": refused("GET", "/v1/machine-suggestions"),
  "machine-look": refused("POST", "/v1/machine-looks", () => address),
  "machine-add": refused("POST", "/v1/machines", () => ({ id: randomUUID(), name: "nas", key, ...address })),
  "machine-again": theirs("POST", "/look"),
  "machine-trust": theirs("POST", "/key", { key }),
  "machine-remove": theirs("DELETE"),
}
