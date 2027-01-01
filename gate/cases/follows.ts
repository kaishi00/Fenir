import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { openChats } from "../../packages/server/src/chats.ts"
import { lookedAt, saveFollow } from "../../packages/server/src/follows/store.ts"
import { transaction } from "../../packages/server/src/storage.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => own(h).flatMap((p) => [`/v1/bots/${p.bot}/follows`, `/v1/bots/${p.bot}/follows?all=true`])

/** One thing that each person's bot means to come back to, with a marker in all that it says. */
async function set(h: Household): Promise<Map<string, string>> {
  const all = new Map<string, string>()
  for (const p of own(h)) {
    await h.ok(p.key, "PUT", `/v1/bots/${p.bot}/follows`, { on: true })
    const db = openChats(h.server).open(h.server.access(p.id, p.space)), id = randomUUID(), m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'person' ORDER BY created LIMIT 1").get(p.chat) as { id: string; text: string }
    transaction(db, () => {
      saveFollow(db, p.bot, { id, message: m.id, quote: m.text, made: "a reading", what: h.mark(p.name, "follow-up"), why: h.mark(p.name, "reason of a follow-up"), look: h.mark(p.name, "next look") }, Date.now())
      lookedAt(db, id, { came: "told", told: h.mark(p.name, "what was told"), known: h.mark(p.name, "what is known"), from: [] }, Date.now())
    })
    all.set(p.name, id)
  }
  return all
}
const seen = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", `/v1/bots/${p.bot}/follows?all=true`))))

export const cases: Cases = {
  "follows": async (h) => {
    const all = await set(h)
    for (const p of own(h)) { const ids = (await h.ok(p.key, "GET", `/v1/bots/${p.bot}/follows`)).follows.map((f: any) => f.id); for (const [name, id] of all) assert.equal(ids.includes(id), name === p.name) }
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/bots/${them.bot}/follows?all=true`, `/v1/bots/${h.madeUp}/follows?all=true`))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", `/v1/bots/${h.people.ana.bot}/follows`)).status, 401)
  },
  "follows-turn": async (h) => {
    await set(h)
    const before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "PUT", `/v1/bots/${them.bot}/follows`, `/v1/bots/${h.madeUp}/follows`, { on: false }))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "PUT", `/v1/bots/${h.people.ana.bot}/follows`, { on: false })).status, 401)
    assert.equal(await seen(h), before)
  },
  "follow-answer": async (h) => {
    const all = await set(h), before = await seen(h)
    await others(h, (me, them) => h.same(me.key, "POST", `/v1/follows/${all.get(them.name)!}/answer`, `/v1/follows/${h.madeUp}/answer`, { what: "dismiss" }))
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "POST", `/v1/follows/${all.get(h.people.ana.name)!}/answer`, { what: "dismiss" })).status, 401)
    assert.equal(await seen(h), before)
  },
}
