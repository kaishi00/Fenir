import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { movingPng, png } from "../../packages/server/test/made.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/profile", "/v1/profile/versions", ...own(h).map((p) => `/v1/bots/${p.bot}/versions`)]

/** Everything of everyone's bots and profiles, as each sees their own. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).flatMap((p) => ["/v1/bots", `/v1/bots/${p.bot}/versions`, "/v1/profile", "/v1/profile/versions", "/v1/chats"].map((at) => h.ok(p.key, "GET", at)))))
async function closed(h: Household, method: string, at: string, body?: unknown): Promise<void> {
  for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, method, at, body)).status, 401)
}

/** Everyone's bot has a picture of its own meanwhile, and each is still as it was after `f`, for whoever it belongs to. */
async function withPictures(h: Household, f: (them: Household["people"]["ana"], picture: string) => Promise<void>): Promise<void> {
  const given = own(h).map((p) => ({ p, id: randomUUID(), still: png(`the still of ${p.id}`), moving: movingPng(`what moves of ${p.id}`) })), before = await all(h)
  for (const { p, id, still, moving } of given) await h.ok(p.key, "PUT", `/v1/bots/${p.bot}/picture?id=${id}&still=${still.length}`, Buffer.concat([still, moving]))
  const there = await all(h)
  for (const { p, id } of given) await f(p, id)
  assert.equal(await all(h), there)
  for (const { p, id } of given) {
    assert.match((await h.call(p.key, "GET", `/v1/bots/${p.bot}/picture/${id}`)).body, new RegExp(`the still of ${p.id}`))
    assert.match((await h.call(p.key, "GET", `/v1/bots/${p.bot}/picture/${id}?moving=true`)).body, new RegExp(`what moves of ${p.id}`))
    await h.ok(p.key, "DELETE", `/v1/bots/${p.bot}/picture?id=${randomUUID()}`)
  }
  const bare = (x: string) => x.replace(/"n":\d+/g, "")
  assert.equal(bare(await all(h)), bare(before))
}

export const cases: Cases = {
  "bots": async (h) => {
    for (const p of own(h)) assert.deepEqual((await h.ok(p.key, "GET", "/v1/bots")).bots.map((b: any) => b.id).includes(p.bot), true)
    await others(h, async (me, them) => { assert.ok(!JSON.stringify(await h.ok(me.key, "GET", "/v1/bots")).includes(them.bot)) })
    await closed(h, "GET", "/v1/bots")
  },
  "room": async (h) => {
    await others(h, async (me, them) => { assert.ok(!JSON.stringify(await h.ok(me.key, "GET", "/v1/room")).includes(them.bot)) })
    // Nor does it say anything of a model that is only someone else's.
    const { models } = await h.ok(h.people.ana.key, "GET", "/v1/models"), ben = (await h.ok(h.people.ben.key, "GET", "/v1/models")).models
    for (const { ref } of models) if (!ben.some((m: any) => m.ref.account === ref.account && m.ref.model === ref.model)) assert.deepEqual((await h.ok(h.people.ben.key, "GET", `/v1/room?account=${encodeURIComponent(ref.account)}&model=${encodeURIComponent(ref.model)}`)).bots, [])
    await others(h, async (me, them) => { for (const chat of [them.chat, h.madeUp]) assert.deepEqual(await h.call(me.key, "GET", `/v1/room?chat=${chat}`), { status: 404, body: { error: "not found" } }) })
    await closed(h, "GET", "/v1/room")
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
    assert.equal(await all(h), before)
    // Nor can anyone have their tasks use a model that isn't theirs to use.
    const { ana, ben, gia } = h.people, as = (p: typeof ana, account: string, model: string) => h.call(p.key, "PATCH", `/v1/bots/${p.bot}`, { taskModel: { account, model } })
    let hers: any
    await until("the address's list", async () => hers = (await h.ok(ana.key, "GET", "/v1/models")).models.find((m: any) => m.ref.account === h.address))
    const { model } = hers.ref
    assert.equal((await as(ana, h.address, model)).status, 200)
    await h.ok(ana.key, "PATCH", `/v1/bots/${ana.bot}`, { taskModel: null })
    for (const p of [ben, gia]) {
      const tried = await as(p, h.address, model)
      assert.equal(tried.status, 409)
      assert.deepEqual(tried, await as(p, h.madeUp, model))
    }
  },
  "bot-picture-put": (h) => withPictures(h, async (them) => {
    const body = png("mine"), rest = `picture?id=${randomUUID()}&still=${body.length}`
    await others(h, async (me, p) => { if (p === them) await h.same(me.key, "PUT", `/v1/bots/${p.bot}/${rest}`, `/v1/bots/${h.madeUp}/${rest}`, body) })
    await closed(h, "PUT", `/v1/bots/${them.bot}/${rest}`, body)
  }),
  "bot-picture-remove": (h) => withPictures(h, async (them) => {
    const rest = `picture?id=${randomUUID()}`
    await others(h, async (me, p) => { if (p === them) await h.same(me.key, "DELETE", `/v1/bots/${p.bot}/${rest}`, `/v1/bots/${h.madeUp}/${rest}`) })
    await closed(h, "DELETE", `/v1/bots/${them.bot}/${rest}`)
  }),
  "bot-picture": (h) => withPictures(h, async (them, id) => {
    for (const rest of ["", "?moving=true"]) {
      await others(h, async (me, p) => {
        if (p !== them) return
        await h.same(me.key, "GET", `/v1/bots/${p.bot}/picture/${id}${rest}`, `/v1/bots/${h.madeUp}/picture/${id}${rest}`)
        await h.same(me.key, "GET", `/v1/bots/${me.bot}/picture/${id}${rest}`, `/v1/bots/${me.bot}/picture/${h.madeUp}${rest}`) // not through a bot of their own either
      })
      await closed(h, "GET", `/v1/bots/${them.bot}/picture/${id}${rest}`)
    }
  }),
  "bots-order": async (h) => {
    const before = await all(h)
    // Someone else's bot in the list is as one that there isn't: it says nothing, and moves nothing of theirs.
    await others(h, async (me, them) => {
      const mine = (await h.ok(me.key, "GET", "/v1/bots")).bots, [with1, without] = [await h.ok(me.key, "PUT", "/v1/bots/order", { bots: [them.bot, me.bot] }), await h.ok(me.key, "PUT", "/v1/bots/order", { bots: [h.madeUp, me.bot] })]
      assert.deepEqual(with1, without)
      assert.deepEqual(with1.bots.map((b: any) => b.id).sort(), mine.map((b: any) => b.id).sort())
      for (const b of mine) h.server.space(h.server.access(me.id, me.space)).prepare("UPDATE bots SET place = NULL, n = ? WHERE id = ?").run(b.n, b.id)
    })
    await closed(h, "PUT", "/v1/bots/order", { bots: [h.people.ana.bot] })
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
