import { planAccounts } from "@fenir/protocol"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import type { Cases, Household } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/models", "/v1/accounts", `/v1/accounts/${h.family}/uses`]

/** Whatever was tried, Ana's address and Ben's key are as they were, and nobody has another. */
async function untouched(h: Household): Promise<void> {
  const { ana, ben, gia } = h.people, { accounts } = await h.ok(ana.key, "GET", "/v1/accounts")
  assert.deepEqual(accounts.map((a: any) => [a.id, a.name, a.address, a.share]), [
    [h.address, h.markers.find((m) => m.where === "address's name")!.text, h.home.address, null],
    [h.family, "Family", h.home.address, { limits: [{ person: gia.id, tokens: 1_000_000, days: 30 }], fast: false, kept: 20 }],
  ])
  const [his, ...more] = (await h.ok(ben.key, "GET", "/v1/accounts")).accounts, marker = (where: string) => h.markers.find((m) => m.where === where)!.text
  assert.deepEqual([his.id, his.name, his.key, his.pending, more], [h.key, marker("key's name"), marker("key").slice(-4), null, []])
  assert.deepEqual((await h.ok(gia.key, "GET", "/v1/accounts")).accounts, [])
}

export const cases: Cases = {
  "models": async (h) => {
    const { ana, ben, gia } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/models")).status, 401)
    // Gia has no plan, and nobody else's plan or address shows up in her list.
    for (const [p, has] of [[ana, ["chatgpt", planAccounts.grok, "claude", h.address, h.family]], [ben, ["chatgpt", planAccounts.grok, "claude", h.family]], [gia, [h.family]]] as const) {
      const before = h.ai.sent.length
      let accounts: string[] = []
      await until("the list", async () => {
        const { models, loading } = await h.ok(p.key, "GET", "/v1/models")
        accounts = [...new Set<string>(models.map((m: any) => m.ref.account))].filter((a) => a !== "stand-in")
        return !loading.length
      })
      assert.deepEqual(accounts, has)
      for (const s of h.ai.sent.slice(before)) assert.equal(h.markers.find((m) => m.text === s.token)?.owner, p.name)
    }
    // Knowing its ID doesn't help either.
    for (const [p, account] of [[ben, h.address], [ana, h.key], [gia, h.key]] as const) {
      const asked = h.home.asked.length, chat = randomUUID()
      await h.ok(p.key, "POST", "/v1/chats", { id: chat, bot: p.bot, model: { account, model: "gpt-5.4" } })
      await h.ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say Hi" })
      let last: any
      await until("the answer", async () => { last = (await h.ok(p.key, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1); return last.from === "model" && last.state !== "writing" })
      assert.deepEqual([last.state, last.problem], ["failed", "This model isn't there any more. Choose another one."])
      assert.equal(h.home.asked.length, asked)
      await h.ok(p.key, "DELETE", `/v1/chats/${chat}`)
    }
  },
  "model-pin": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/models/pins", pins = async (p: typeof ana) => (await h.ok(p.key, "GET", "/v1/models")).pins, family = { account: h.family, model: "small" }
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { model: family, on: true })).status, 401)
    // What isn't theirs to use is as good as made up, and the same model is pinned for each on their own.
    for (const [p, account] of [[ben, h.address], [gia, h.address], [ana, h.key], [gia, h.key]] as const) assert.deepEqual(await h.call(p.key, "PUT", at, { model: { account, model: "gpt-5.4" }, on: true }), await h.call(p.key, "PUT", at, { model: { account: h.madeUp, model: "gpt-5.4" }, on: true }))
    await h.ok(ben.key, "PUT", at, { model: family, on: true })
    assert.deepEqual([await pins(ana), await pins(ben), await pins(gia)], [[], [family], []])
    await h.ok(gia.key, "PUT", at, { model: family, on: false })
    assert.deepEqual(await pins(ben), [family])
    await h.ok(ben.key, "PUT", at, { model: family, on: false })
    await untouched(h)
  },
  "accounts": async (h) => {
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/accounts")).status, 401)
    await untouched(h)
  },
  "account-add": async (h) => {
    const { ana, ben, gia } = h.people, looks = h.home.looks, given = { id: randomUUID(), kind: "address", address: h.home.address }
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "POST", "/v1/accounts", given)).status, 401)
    for (const p of [ben, gia]) for (const id of [given.id, h.address])
      assert.deepEqual(await h.call(p.key, "POST", "/v1/accounts", { ...given, id }), { status: 409, body: { error: "Only the owner can add an address." } })
    assert.equal(h.home.looks, looks)
    await untouched(h)
  },
  "account-change": async (h) => {
    const { ana, ben, gia } = h.people, at = (id: string) => `/v1/accounts/${id}`
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at(h.address), { name: "Mine" })).status, 401)
    for (const p of [ben, gia]) for (const id of [h.address, h.family]) await h.same(p.key, "PUT", at(id), at(h.madeUp), { name: "Mine" })
    // Not the owner either.
    for (const p of [ana, gia]) for (const change of [{ name: "Mine" }, { key: "a-key-of-someone-else" }, { pending: null }]) await h.same(p.key, "PUT", at(h.key), at(h.madeUp), change)
    await untouched(h)
  },
  "account-share": async (h) => {
    const { ana, ben, gia } = h.people, at = (id: string) => `/v1/accounts/${id}/share`
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at(h.family), { on: false })).status, 401)
    // Neither one that is shared with them nor one that isn't, and Ana can't share Ben's.
    for (const p of [ben, gia]) for (const id of [h.address, h.family]) for (const body of [{ on: true }, { on: false }, { on: true, limits: [] }]) await h.same(p.key, "PUT", at(id), at(h.madeUp), body)
    await h.same(ana.key, "PUT", at(h.key), at(h.madeUp), { on: true })
    assert.deepEqual(await h.call(ben.key, "PUT", at(h.key), { on: true }), { status: 409, body: { error: "Only the owner can share a model." } })
    await untouched(h)
  },
  "account-uses": async (h) => {
    const { ana, ben, gia } = h.people, at = (id: string) => `/v1/accounts/${id}/uses`
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", at(h.family))).status, 401)
    for (const p of [ben, gia]) for (const id of [h.address, h.family]) await h.same(p.key, "GET", at(id), at(h.madeUp))
    await h.same(ana.key, "GET", at(h.key), at(h.madeUp))
    // Who, when and how much, and nothing of any chat.
    const { uses } = await h.ok(ana.key, "GET", at(h.family)), text = JSON.stringify(uses)
    assert.deepEqual(uses.map((u: any) => [u.person, Object.keys(u).sort()]), [ben, gia].map((p) => [p.id, ["day", "name", "person", "totals"]]))
    for (const m of h.markers) assert.ok(!text.includes(m.text), m.where)
    for (const p of [ben, gia]) for (const { id } of (await h.ok(p.key, "GET", "/v1/chats")).chats) assert.ok(!text.includes(id))
    const saved = JSON.stringify(["shares", "limits", "uses"].map((table) => h.server.db.prepare(`SELECT * FROM ${table}`).all()))
    for (const m of h.markers) assert.ok(!saved.includes(m.text), m.where)
  },
  "account-remove": async (h) => {
    const { ana, ben, gia } = h.people, at = (id: string) => `/v1/accounts/${id}`
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "DELETE", at(h.address))).status, 401)
    for (const p of [ben, gia]) for (const id of [h.address, h.family]) await h.same(p.key, "DELETE", at(id), at(h.madeUp))
    for (const p of [ana, gia]) await h.same(p.key, "DELETE", at(h.key), at(h.madeUp))
    await untouched(h)
  },
}
