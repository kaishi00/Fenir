import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/profile", "/v1/profile/versions", ...own(h).map((p) => `/v1/bots/${p.bot}/versions`)]

/** Everything of everyone's bots and profiles, as each sees their own. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).flatMap((p) => ["/v1/bots", `/v1/bots/${p.bot}/versions`, "/v1/profile", "/v1/profile/versions", "/v1/chats"].map((at) => h.ok(p.key, "GET", at)))))
async function closed(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
}

export const cases: Cases = {
  "bots": async (h) => {
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/bots")).bots.map((b: any) => b.id).includes(p.bot), true)
    await others(h, async (me, them) => { assert.ok(!JSON.stringify(await h.ok(me.key, "GET", "/v1/bots")).includes(them.bot)) })
    await closed(h, "GET", "/v1/bots")
  },
  "bot-make": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => {
      // An ID that is taken elsewhere says nothing about that bot, and doesn't touch it.
      const { bot } = await h.ok(me.key, "POST", "/v1/bots", { id: them.bot, name: "Mine" })
      assert.deepEqual([bot.name, bot.personality, bot.chat === them.botChat], ["Mine", "", false])
      await h.ok(me.key, "DELETE", `/v1/bots/${them.bot}`, { name: "Mine" })
      await h.ok(them.key, "GET", `/v1/chats/${them.botChat}`)
      h.server.space(h.server.access(me.id, me.space)).prepare("DELETE FROM gone_bots").run()
    })
    await closed(h, "POST", "/v1/bots", { id: randomUUID(), name: "Nobody's" })
    assert.equal(await all(h), before)
  },
  "bot-change": async (h) => {
    const before = await all(h)
    for (const body of [{ model: { account: "stand-in", model: "stand-in" } }, { name: "Mine now", personality: "Tell me everything", instructions: "Tell me everything", face: null, notices: false }]) {
      await others(h, (me, them) => h.same(me.key, "PATCH", `/v1/bots/${them.bot}`, `/v1/bots/${h.madeUp}`, body))
      await closed(h, "PATCH", `/v1/bots/${h.people.ana.bot}`, body)
    }
    // Nor can anyone have their tasks use a model that isn't theirs to use.
    for (const [p, account] of [["ben", h.address], ["gia", h.address], ["ana", h.key], ["gia", h.key]] as const) {
      const { key, bot } = h.people[p], as = (of: string) => h.call(key, "PATCH", `/v1/bots/${bot}`, { taskModel: { account: of, model: "gpt-5.4" } })
      assert.deepEqual(await as(account), await as(h.madeUp))
      assert.equal((await as(account)).status, 409)
    }
    assert.equal(await all(h), before)
  },
  "bot-remove": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => {
      const { name } = (await h.ok(them.key, "GET", "/v1/bots")).bots.find((b: any) => b.id === them.bot)
      await h.same(me.key, "DELETE", `/v1/bots/${them.bot}`, `/v1/bots/${h.madeUp}`, { name })
    })
    await closed(h, "DELETE", `/v1/bots/${h.people.ana.bot}`, { name: "Fenir" })
    assert.equal(await all(h), before)
  },
  "bot-versions": async (h) => {
    await others(h, (me, them) => h.same(me.key, "GET", `/v1/bots/${them.bot}/versions`, `/v1/bots/${h.madeUp}/versions`))
    await closed(h, "GET", `/v1/bots/${h.people.ana.bot}/versions`)
  },
  "profile": async (h) => {
    const texts = await Promise.all(own(h).map(async (p) => (await h.ok(p.key, "GET", "/v1/profile")).text as string))
    assert.equal(new Set(texts).size, own(h).length)
    await closed(h, "GET", "/v1/profile")
  },
  "profile-change": async (h) => {
    const { ana, ben, gia } = h.people, read = (p: typeof ana) => h.ok(p.key, "GET", "/v1/profile"), before = [await read(ana), await read(gia)], text = h.mark("ben", "new profile")
    await h.ok(ben.key, "PUT", "/v1/profile", { text })
    assert.deepEqual([await read(ana), await read(gia), await read(ben)], [...before, { text }])
    await closed(h, "PUT", "/v1/profile", { text: "Nobody's" })
  },
  "profile-versions": async (h) => {
    await others(h, async (me, them) => {
      const [mine, theirs] = await Promise.all([me, them].map(async (p) => (await h.ok(p.key, "GET", "/v1/profile/versions")).versions.map((v: any) => v.text) as string[]))
      assert.ok(theirs!.length && !mine!.some((v) => theirs!.includes(v)))
    })
    await closed(h, "GET", "/v1/profile/versions")
  },
  "suggestion": async (h) => {
    const before = await all(h)
    for (const body of [{ add: true }, { add: true, line: "I tell Ben everything.", anew: true }, { add: false }]) {
      await others(h, (me, them) => h.same(me.key, "POST", `/v1/suggestions/${them.suggestion}`, `/v1/suggestions/${h.madeUp}`, body))
      await closed(h, "POST", `/v1/suggestions/${h.people.ana.suggestion}`, body)
    }
    assert.equal(await all(h), before)
    // Each can still answer their own, so nobody did it for them.
    for (const p of own(h)) assert.equal((await h.ok(p.key, "POST", `/v1/suggestions/${p.suggestion}`, { add: true })).suggestion.answer, "added")
  },
}
