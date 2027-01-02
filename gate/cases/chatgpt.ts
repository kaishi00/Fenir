import assert from "node:assert/strict"
import type { Cases, Household } from "../household.ts"

/** Who is signed in to a ChatGPT plan of their own. */
async function signedIn(h: Household): Promise<string[]> {
  const all = Object.values(h.people), answers = await Promise.all(all.map((p) => h.ok(p.key, "GET", "/v1/chatgpt")))
  return all.filter((_, i) => answers[i].signedIn).map((p) => p.name)
}

/** While it is off for others, they are all refused. A computer's secret, or nothing, is never enough. */
async function offForOthers(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  const { ana, ben, gia } = h.people, asked = h.ai.sent.length, before = await signedIn(h)
  for (const none of [undefined, ana.secret, ben.secret, gia.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
  await h.ok(ana.key, "PUT", "/v1/chatgpt/others", { on: false })
  for (const p of [ben, gia])
    assert.deepEqual(await h.call(p.key, method, at, body), { status: 409, body: { error: "The owner hasn't turned on ChatGPT plans for others." } }, `${p.name}: ${method} ${at}`)
  await h.ok(ana.key, "PUT", "/v1/chatgpt/others", { on: true })
  assert.equal(h.ai.sent.length, asked)
  assert.deepEqual(await signedIn(h), before)
}

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/chatgpt", "/v1/chatgpt/models"]

export const cases: Cases = {
  "chatgpt": async (h) => {
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/chatgpt")).status, 401)
  },
  "chatgpt-others": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/chatgpt/others"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "yes" })).status, 400)
    assert.equal((await h.ok(gia.key, "GET", "/v1/chatgpt")).allowed, true)
    await h.ok(ana.key, "PUT", at, { on: false })
    for (const p of [ben, gia]) {
      assert.equal((await h.call(p.key, "PUT", at, { on: true })).status, 409)
      assert.equal((await h.ok(p.key, "GET", "/v1/chatgpt")).allowed, false)
    }
    await h.ok(ana.key, "PUT", at, { on: true })
  },
  "chatgpt-models": async (h) => {
    const at = "/v1/chatgpt/models"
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
  "chatgpt-check": async (h) => {
    const { ana, ben, gia } = h.people, ask = { model: "gpt-5.4" }
    await offForOthers(h, "POST", "/v1/chatgpt/check", ask)
    for (const p of [ana, ben]) {
      const before = h.ai.asks().length
      await h.ok(p.key, "POST", "/v1/chatgpt/check", ask)
      const used = h.ai.asks().slice(before).map((s) => h.markers.find((m) => m.text === s.token)?.owner)
      assert.ok(used.length > 0 && used.every((owner) => owner === p.name), `${p.name} used the plan of ${used}`)
    }
    const before = h.ai.sent.length
    assert.equal((await h.call(gia.key, "POST", "/v1/chatgpt/check", ask)).status, 409) // she has none
    assert.equal(h.ai.sent.length, before)
  },
  // Two people signing in at once are tried in chatgpt.test.ts, since a sign-in holds a port of the whole computer.
  "chatgpt-sign-in": (h) => offForOthers(h, "POST", "/v1/chatgpt/sign-in"),
  "chatgpt-finish": (h) => offForOthers(h, "POST", "/v1/chatgpt/sign-in/finish", { address: "http://127.0.0.1:1455/auth/callback?code=x&state=y" }),
  "chatgpt-sign-out": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/chatgpt", before = await signedIn(h)
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "DELETE", at)).status, 401)
    await h.ok(gia.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), before)
    await h.ok(ben.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), ["ana"])
    const told = h.ai.sent.filter((s) => s.url.endsWith("/oauth/revoke")).map((s) => h.markers.find((m) => m.text === s.body.token)?.owner)
    assert.deepEqual(told, ["ben"])
  },
}
