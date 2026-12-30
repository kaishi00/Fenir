import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import type { Cases, Household, Person } from "../household.ts"

/** Who is signed in to a Claude plan of their own. */
async function signedIn(h: Household): Promise<string[]> {
  const all = Object.values(h.people), answers = await Promise.all(all.map((p) => h.ok(p.key, "GET", "/v1/claude")))
  return all.filter((_, i) => answers[i].signedIn).map((p) => p.name)
}
/** Asks Claude in a new chat, and gives the finished message. The stand-in answers with the sign-in that it was given. */
async function ask(h: Household, p: Person): Promise<{ state: string; text: string }> {
  const id = randomUUID()
  await h.ok(p.key, "POST", "/v1/chats", { id, bot: p.bot, model: { account: "claude", model: "sonnet" } })
  await h.ok(p.key, "POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: "who" })
  let last: any
  await until("the answer", async () => { last = (await h.ok(p.key, "GET", `/v1/chats/${id}/messages`)).messages.at(-1); return last.from === "model" && last.state !== "writing" })
  await h.ok(p.key, "DELETE", `/v1/chats/${id}`)
  return last
}

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/claude"]

export const cases: Cases = {
  "claude": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/claude")).status, 401)
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    // Both at once, each with their own. Gia has none, and gets nobody else's.
    const [a, b, g] = await Promise.all([ask(h, ana), ask(h, ben), ask(h, gia)])
    assert.deepEqual([a.text, b.text, g.text, g.state], [ana.claude, ben.claude, "", "failed"])
  },
  "claude-plans": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/claude/plans"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: false })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: false })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "yes" })).status, 400)
    await h.ok(ana.key, "PUT", at, { on: false })
    assert.equal((await h.call(ben.key, "PUT", at, { on: true })).status, 409)
    assert.deepEqual([(await ask(h, ben)).state, (await h.ok(ben.key, "GET", "/v1/claude")).on], ["failed", false])
    await h.ok(ana.key, "PUT", at, { on: true })
  },
  "claude-sign-in": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/claude/sign-in"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "POST", at)).status, 401)
    // Gia starts one. What Ben types reaches nobody's, and she is the one signed in at the end.
    const { id, open } = await h.ok(gia.key, "POST", at)
    assert.equal(open, true)
    assert.equal((await h.call(ben.key, "POST", `${at}/type`, { id, text: "good#ben" })).status, 409)
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    assert.equal((await h.ok(gia.key, "POST", `${at}/type`, { id, text: "good#gia" })).signedIn, true)
    assert.match((await ask(h, gia)).text, /^login-good#gia/)
    assert.deepEqual([(await ask(h, ana)).text, (await ask(h, ben)).text], [ana.claude, ben.claude])
    await h.ok(gia.key, "DELETE", "/v1/claude")
  },
  "claude-sign-in-now": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/claude/sign-in"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", at)).status, 401)
    const { id } = await h.ok(gia.key, "POST", at)
    assert.equal((await h.ok(gia.key, "GET", at)).id, id)
    for (const p of [ana, ben]) assert.deepEqual(await h.ok(p.key, "GET", at), {})
    await h.ok(gia.key, "DELETE", "/v1/claude")
  },
  "claude-type": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/claude/sign-in"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "POST", `${at}/type`, { text: "good#1" })).status, 401)
    const { id } = await h.ok(gia.key, "POST", at)
    for (const p of [ana, ben]) assert.equal((await h.call(p.key, "POST", `${at}/type`, { id, text: "good#1" })).status, 409)
    for (const text of ["two\nlines", 1]) assert.equal((await h.call(gia.key, "POST", `${at}/type`, { id, text })).status, 400)
    assert.equal((await h.ok(gia.key, "POST", `${at}/type`, { id, text: "bad#1" })).signedIn, false)
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
  },
  "claude-sign-out": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/claude"
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "DELETE", at)).status, 401)
    await h.ok(gia.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), ["ana", "ben"])
    await h.ok(ben.key, "DELETE", at)
    assert.deepEqual(await signedIn(h), ["ana"])
    assert.equal((await ask(h, ana)).text, ana.claude)
  },
}
