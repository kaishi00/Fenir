import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { model } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household, type Person } from "../household.ts"

/** The addresses that everyone asks for in the marker search. */
export const reads = (_: Household): string[] => ["/v1/web"]

/** Has a bot of theirs search for a marker, and gives the answer and its chat. */
async function search(h: Household, p: Person): Promise<{ chat: string; text: string; did: any[]; mark: string }> {
  const chat = randomUUID(), mark = h.mark(p.name, "search")
  await h.ok(p.key, "POST", "/v1/chats", { id: chat, bot: p.bot, model })
  await h.ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: `use search_web 1 ${JSON.stringify({ goal: "Find out what this is", words: [mark] })}` })
  let last: any
  await until("the answer", async () => { last = (await h.ok(p.key, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1); return last.from === "model" && last.state !== "writing" })
  return { chat, mark, ...last }
}

export const cases: Cases = {
  "web": async (h) => {
    const all = Object.values(h.people), { ana, ben, gia } = h.people, count = async (p: Person) => (await h.ok(p.key, "GET", "/v1/web")).today as number
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", "/v1/web")).status, 401)
    const before = await Promise.all(all.map(count)), asked = h.web.asked.length
    // At once, each about something of their own. Each gets their own answer, and no request holds anything of another's or says whose it is.
    const found = await Promise.all(all.map((p) => search(h, p)))
    for (const [i, p] of all.entries()) {
      assert.match(found[i]!.text, /When to sow beans/)
      assert.deepEqual(found[i]!.did.filter((d) => d.kind === "web").map((d) => d.searches.length), [1])
      await h.same(all[(i + 1) % 3]!.key, "GET", `/v1/chats/${found[i]!.chat}/messages`, `/v1/chats/${h.madeUp}/messages`)
      assert.equal(await count(p), before[i]! + 1)
    }
    const sent = h.web.asked.slice(asked).map((q) => JSON.stringify([q.path, q.headers, q.raw]))
    assert.equal(sent.length, 3)
    for (const s of sent) {
      assert.equal(h.markers.filter((m) => s.includes(m.text)).filter((m) => m.where !== "key for searching").length, 1)
      for (const p of all) for (const id of [p.id, p.space, p.bot, p.session, p.key]) assert.ok(!s.includes(id))
      for (const f of found) assert.ok(!s.includes(f.chat))
    }
    // Only the owner gets the rest, and even they only how often.
    for (const p of [ben, gia]) assert.equal((await h.ok(p.key, "GET", "/v1/web")).owner, null)
    const { owner } = await h.ok(ana.key, "GET", "/v1/web")
    assert.deepEqual(owner.people.map((p: any) => Object.keys(p)), all.map(() => ["person", "today", "month"]))
    // What one of them found, or was linked to by it, is nothing to the others.
    await others(h, async (me, them) => {
      const f = found[all.indexOf(them)]!, mine = found[all.indexOf(me)]!, code = /f-[\w-]{8}/.exec(f.text)![0]
      await h.ok(me.key, "POST", `/v1/chats/${mine.chat}/messages`, { id: randomUUID(), text: `use read 1 ${JSON.stringify({ what: code })}` })
      await until("the answer", async () => { const last = (await h.ok(me.key, "GET", `/v1/chats/${mine.chat}/messages`)).messages.at(-1); return last.from === "model" && last.state !== "writing" && /^There is nothing here with this code/.test(last.text) })
    })
  },
  "web-change": async (h) => {
    const { ana, ben, gia } = h.people, before = h.server.setting("web", () => ""), asked = h.web.asked.length
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", "/v1/web", { on: false })).status, 401)
    for (const p of [ben, gia]) for (const body of [{ on: false }, { key: "a-key-of-someone-else" }, { searxng: h.web.base }, { firecrawl: h.web.base, outside: true }, { home: [] }, { limit: 1 }, {}]) assert.equal((await h.call(p.key, "PUT", "/v1/web", body)).status, 409)
    assert.equal(h.web.asked.length, asked) // nor was anything tried for them
    for (const body of [{ on: "yes" }, { service: "other" }, { limit: -1 }, { home: "x" }, { key: 1 }]) assert.equal((await h.call(ana.key, "PUT", "/v1/web", body)).status, 400)
    assert.equal(h.server.setting("web", () => ""), before)
    await h.ok(ana.key, "PUT", "/v1/web", { limit: 1000 })
    await h.ok(ana.key, "PUT", "/v1/web", { limit: null })
  },
}
