import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { model } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (): string[] => ["/v1/handing"]

/** Each person lets their first bot hand the web to a second one. Gives the exception and that bot. */
async function allowed(h: Household) {
  const all = new Map<string, { id: string; second: string }>()
  for (const p of own(h)) {
    const { bot } = await h.ok(p.key, "POST", "/v1/bots", { id: randomUUID(), name: `Second of ${p.name}`, model }), { handing } = await h.ok(p.key, "POST", "/v1/handing", { giver: p.bot, doer: bot.id, of: "web" })
    all.set(p.name, { id: handing.id, second: bot.id })
  }
  return all
}
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/handing"))))
/** Or the next case would find them. */
async function ended(h: Household, all: Map<string, { id: string; second: string }>): Promise<void> {
  for (const p of own(h)) await h.ok(p.key, "DELETE", `/v1/bots/${all.get(p.name)!.second}`, { name: `Second of ${p.name}` })
}

export const cases: Cases = {
  "handing": async (h) => {
    const all = await allowed(h)
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/handing")).handing.map((x: any) => [x.id, x.giver]), [[all.get(p.name)!.id, p.bot]])
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/handing")).status, 401)
    await ended(h, all)
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/handing")).handing, [], "they go with the bot")
  },
  "handing-allow": async (h) => {
    const all = await allowed(h), before = await seen(h)
    // Neither side can be another person's bot, and it reads like one that doesn't exist.
    await others(h, async (me, them) => {
      const mine = all.get(me.name)!.second
      for (const theirs of [them.bot, all.get(them.name)!.second, h.madeUp]) for (const [giver, doer] of [[mine, theirs], [theirs, mine], [them.bot, theirs]]) {
        assert.deepEqual(await h.call(me.key, "POST", "/v1/handing", { giver, doer, of: "commands" }), { status: 404, body: { error: "not found" } })
      }
    })
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", "/v1/handing", { giver: h.people.ana.bot, doer: all.get(h.people.ana.name)!.second, of: "commands" })).status, 401)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
  "handing-remove": async (h) => {
    const all = await allowed(h), before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "DELETE", `/v1/handing/${all.get(them.name)!.id}`, `/v1/handing/${h.madeUp}`))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "DELETE", `/v1/handing/${all.get(h.people.ana.name)!.id}`)).status, 401)
    assert.equal(await seen(h), before)
    await ended(h, all)
  },
}
