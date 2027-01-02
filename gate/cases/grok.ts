import assert from "node:assert/strict"
import { until } from "../../packages/runner/test/helpers.ts"
import type { Cases, Household } from "../household.ts"

/** Who is signed in to a Grok plan of their own. */
async function signedIn(h: Household): Promise<string[]> {
  const all = Object.values(h.people), answers = await Promise.all(all.map((p) => h.ok(p.key, "GET", "/v1/grok")))
  return all.filter((_, i) => answers[i].signedIn).map((p) => p.name)
}

/** While it is off for others, they are all refused. A computer's secret, or nothing, is never enough. */
async function offForOthers(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  const { ana, ben, gia } = h.people, asked = h.ai.sent.length, before = await signedIn(h)
  for (const none of [undefined, ana.secret, ben.secret, gia.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
  await h.ok(ana.key, "PUT", "/v1/grok/others", { on: false })
  for (const p of [ben, gia])
    assert.deepEqual(await h.call(p.key, method, at, body), { status: 409, body: { error: "The owner turned off Grok plans for others." } }, `${p.name}: ${method} ${at}`)
  await h.ok(ana.key, "PUT", "/v1/grok/others", { on: true })
  assert.equal(h.ai.sent.length, asked)
  assert.deepEqual(await signedIn(h), before)
}

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/grok", "/v1/grok/models"]

export const cases: Cases = {
  "grok": async (h) => {
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/grok")).status, 401)
  },
  "grok-others": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/grok/others"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "yes" })).status, 400)
    assert.equal((await h.ok(gia.key, "GET", "/v1/grok")).allowed, true)
    await h.ok(ana.key, "PUT", at, { on: false })
    for (const p of [ben, gia]) {
      assert.equal((await h.call(p.key, "PUT", at, { on: true })).status, 409)
      assert.equal((await h.ok(p.key, "GET", "/v1/grok")).allowed, false)
    }
    await h.ok(ana.key, "PUT", at, { on: true })
  },
  "grok-models": async (h) => {
    const at = "/v1/grok/models"
    await offForOthers(h, "GET", at)
    for (const p of [h.people.ana, h.people.ben]) {
      const before = h.ai.sent.length
      assert.ok((await h.ok(p.key, "GET", at)).models.length > 0)
      assert.deepEqual(h.ai.sent.slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner), [p.name])
    }
    const before = h.ai.sent.length
    assert.equal((await h.call(h.people.gia.key, "GET", at)).status, 409) // she has no plan
    assert.equal(h.ai.sent.length, before)
  },
  "grok-check": async (h) => {
    const { ana, ben, gia } = h.people, ask = { model: "grok-4.7" }
    await offForOthers(h, "POST", "/v1/grok/check", ask)
    for (const p of [ana, ben]) {
      const before = h.ai.asks().length
      await h.ok(p.key, "POST", "/v1/grok/check", ask)
      const used = h.ai.asks().slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner)
      assert.ok(used.length > 0 && used.every((owner) => owner === p.name), `${p.name} used the plan of ${used}`)
    }
    const before = h.ai.sent.length
    assert.equal((await h.call(gia.key, "POST", "/v1/grok/check", ask)).status, 409) // she has none
    assert.equal(h.ai.sent.length, before)
  },
  "grok-sign-in": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/grok/sign-in"
    await offForOthers(h, "POST", at)
    // Each has a page and a code of their own, and sees nothing of the others'.
    const [anas, gias] = await Promise.all([h.ok(ana.key, "POST", at), h.ok(gia.key, "POST", at)])
    assert.notEqual(anas.code, gias.code)
    assert.deepEqual([(await h.ok(ana.key, "GET", at)).now?.id, (await h.ok(gia.key, "GET", at)).now?.id, (await h.ok(ben.key, "GET", at)).now], [anas.id, gias.id, null])
    await until("Gia's sign-in", async () => (await h.ok(gia.key, "GET", at)).signedIn)
    await h.ok(gia.key, "DELETE", "/v1/grok")
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
  },
  "grok-sign-in-now": async (h) => {
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/grok/sign-in")).status, 401)
    assert.equal((await h.ok(h.people.gia.key, "GET", "/v1/grok/sign-in")).signedIn, false)
  },
  "grok-sign-out": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/grok", before = await signedIn(h)
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "DELETE", at)).status, 401)
    await h.ok(gia.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), before)
    await h.ok(ben.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), ["ana"])
    const told = h.ai.sent.filter((s) => s.url === "https://auth.x.ai/oauth2/revoke" && s.body.token.startsWith("mark/")).map((s) => h.markers.find((m) => m.text === s.body.token)?.owner)
    assert.deepEqual(told, ["ben"])
  },
}
