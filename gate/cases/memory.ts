import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/reader", "/v1/meaning", "/v1/memory/download?as=json", "/v1/memory/download?as=markdown", ...own(h).flatMap((p) => [`/v1/bots/${p.bot}/memory`, `/v1/bots/${p.bot}/memory?words=mark`])]

/** Every person's bots remember something, with a marker in it. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", "/v1/memory/download?as=json"))))
const none = async (h: Household, method: string, rest: string, body?: unknown) => {
  for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, method, `/v1/bots/${h.people.ana.bot}/memory${rest}`, body)).status, 401)
}

export const cases: Cases = {
  "memories": async (h) => {
    await others(h, async (me, them) => {
      for (const rest of ["", "?words=mark", `?before=${them.memory}`]) await h.same(me.key, "GET", `/v1/bots/${them.bot}/memory${rest}`, `/v1/bots/${h.madeUp}/memory${rest}`)
      await h.same(me.key, "GET", `/v1/bots/${me.bot}/memory?before=${them.memory}`, `/v1/bots/${me.bot}/memory?before=${h.madeUp}`)
    })
    await none(h, "GET", "")
  },
  "memory-add": async (h) => {
    const before = await all(h), body = () => ({ id: randomUUID(), text: "Something" })
    await others(h, async (me, them) => {
      await h.same(me.key, "POST", `/v1/bots/${them.bot}/memory`, `/v1/bots/${h.madeUp}/memory`, body())
      const [{ id: message }] = (await h.ok(them.key, "GET", `/v1/chats/${them.chat}/messages`)).messages
      for (const from of [message, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", `/v1/bots/${me.bot}/memory`, { ...body(), message: from }), { status: 404, body: { error: "not found" } })
    })
    await none(h, "POST", "", body())
    assert.equal(await all(h), before)
  },
  "memory-correct": async (h) => {
    const before = await all(h), body = { id: randomUUID(), text: "Something" }
    await others(h, async (me, them) => { for (const bot of [me.bot, them.bot]) await h.same(me.key, "PATCH", `/v1/bots/${bot}/memory/${them.memory}`, `/v1/bots/${bot}/memory/${h.madeUp}`, body) })
    await none(h, "PATCH", `/${h.people.ana.memory}`, body)
    assert.equal(await all(h), before)
  },
  "ask": async (h) => {
    const before = await all(h), cards = async () => JSON.stringify(await Promise.all(own(h).map((p) => h.ok(p.key, "GET", `/v1/chats/${p.botChat}/messages`)))), was = await cards()
    for (const answer of ["done", "declined"]) {
      await others(h, (me, them) => h.same(me.key, "POST", `/v1/asks/${them.ask}`, `/v1/asks/${h.madeUp}`, { answer }))
      for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, "POST", `/v1/asks/${h.people.ana.ask}`, { answer })).status, 401)
    }
    await others(h, async (me, them) => { assert.ok(!JSON.stringify(await h.ok(me.key, "GET", `/v1/chats/${me.botChat}/messages`)).includes(them.ask)) })
    assert.deepEqual([await all(h), await cards()], [before, was])
    // Each can still answer their own, so nobody did it for them.
    for (const p of own(h)) assert.equal((await h.ok(p.key, "POST", `/v1/asks/${p.ask}`, { answer: "done" })).ask.answer, "done")
  },
  "memory-undo": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => { for (const bot of [me.bot, them.bot]) await h.same(me.key, "POST", `/v1/bots/${bot}/memory/${them.memory}/undo`, `/v1/bots/${bot}/memory/${h.madeUp}/undo`) })
    await none(h, "POST", `/${h.people.ana.memory}/undo`)
    assert.equal(await all(h), before)
  },
  "memory-places": async (h) => {
    await others(h, async (me, them) => { for (const bot of [me.bot, them.bot]) await h.same(me.key, "GET", `/v1/bots/${bot}/memory/${them.memory}/places`, `/v1/bots/${bot}/memory/${h.madeUp}/places`) })
    await none(h, "GET", `/${h.people.ana.memory}/places`)
  },
  "memory-forget": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => {
      for (const bot of [me.bot, them.bot]) await h.same(me.key, "DELETE", `/v1/bots/${bot}/memory/${them.memory}`, `/v1/bots/${bot}/memory/${h.madeUp}`)
      for (const chat of [them.chat, them.botChat]) await h.same(me.key, "DELETE", `/v1/chats/${chat}?forget=true`, `/v1/chats/${h.madeUp}?forget=true`)
    })
    await none(h, "DELETE", `/${h.people.ana.memory}`)
    assert.equal(await all(h), before)
  },
  "memory-forget-undo": async (h) => {
    // Each forgets something of their own that both of them had, and it leaves the other's alone.
    const forgets = new Map<string, string>()
    for (const p of own(h)) {
      const { memory } = await h.ok(p.key, "POST", `/v1/bots/${p.bot}/memory`, { id: randomUUID(), text: "Has a violet canoe" }), rest = await Promise.all(own(h).filter((x) => x !== p).map((x) => h.ok(x.key, "GET", "/v1/memory/download?as=json")))
      forgets.set(p.name, (await h.ok(p.key, "DELETE", `/v1/bots/${p.bot}/memory/${memory.id}`)).forget)
      assert.deepEqual(await Promise.all(own(h).filter((x) => x !== p).map((x) => h.ok(x.key, "GET", "/v1/memory/download?as=json"))), rest)
    }
    const before = await all(h)
    await others(h, async (me, them) => { for (const bot of [me.bot, them.bot]) await h.same(me.key, "POST", `/v1/bots/${bot}/forgets/${forgets.get(them.name)}/undo`, `/v1/bots/${bot}/forgets/${h.madeUp}/undo`) })
    for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, "POST", `/v1/bots/${h.people.ana.bot}/forgets/${forgets.get("ana")}/undo`)).status, 401)
    assert.equal(await all(h), before)
  },
  "reader": async (h) => {
    for (const p of own(h)) assert.deepEqual(await h.ok(p.key, "GET", "/v1/reader"), { model: null })
    for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, "GET", "/v1/reader")).status, 401)
  },
  "reader-change": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/reader", model = { account: h.family, model: "small" }
    for (const key of [undefined, ana.secret]) assert.equal((await h.call(key, "PUT", at, { model })).status, 401)
    // What isn't theirs to use is as good as made up, and what one chose counts for nobody else.
    for (const [p, account] of [[ben, h.address], [gia, h.address], [ana, h.key], [gia, h.key]] as const) assert.deepEqual(await h.call(p.key, "PUT", at, { model: { account, model: "gpt-5.4" } }), await h.call(p.key, "PUT", at, { model: { account: h.madeUp, model: "gpt-5.4" } }))
    await h.ok(ben.key, "PUT", at, { model })
    assert.deepEqual([await h.ok(ana.key, "GET", at), await h.ok(ben.key, "GET", at), await h.ok(gia.key, "GET", at)], [{ model: null }, { model }, { model: null }])
    await h.ok(ben.key, "PUT", at, { model: null })
  },
  "memory-download": async (h) => {
    for (const as of ["json", "markdown"]) {
      for (const p of own(h)) {
        const got = JSON.stringify(await h.ok(p.key, "GET", `/v1/memory/download?as=${as}`))
        for (const m of h.markers.filter((m) => m.where === "memory")) assert.equal(got.includes(m.text), m.owner === p.name)
      }
      for (const key of [undefined, h.people.ana.secret]) assert.equal((await h.call(key, "GET", `/v1/memory/download?as=${as}`)).status, 401)
    }
  },
  "meaning": async (h) => {
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/meaning")).status, 401)
    assert.deepEqual(await h.ok(h.people.ben.key, "GET", "/v1/meaning"), await h.ok(h.people.ana.key, "GET", "/v1/meaning"))
  },
  "meaning-allow": async (h) => {
    const { ana, ben, gia } = h.people, at = "/v1/meaning", now = () => h.ok(ana.key, "GET", at)
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "PUT", at, { on: true })).status, 401)
    for (const p of [ben, gia]) assert.equal((await h.call(p.key, "PUT", at, { on: true })).status, 409)
    assert.equal((await h.call(ana.key, "PUT", at, { on: "yes" })).status, 400)
    assert.equal((await now()).on, false)
    // The stand-in finds "vessel" and "canoe" alike. Each has one, and gets only their own.
    const mine = new Map(await Promise.all(own(h).map(async (p) => [p.name, (await h.ok(p.key, "POST", `/v1/bots/${p.bot}/memory`, { id: randomUUID(), text: `Has a canoe called ${p.name}boat` })).memory.id] as const)))
    await h.ok(ana.key, "PUT", at, { on: true })
    await until("it to be ready", async () => (await now()).ready)
    for (const p of own(h)) await until("their memory to be found by it", async () => {
      const chat = randomUUID(), before = h.canned.asked.length
      await h.ok(p.key, "POST", "/v1/chats", { id: chat, bot: p.bot, model: { account: "stand-in", model: "stand-in" } })
      await h.ok(p.key, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "What is my vessel?" })
      await until("the answer", async () => { const last = (await h.ok(p.key, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1); return last.from === "model" && last.state !== "writing" })
      await h.ok(p.key, "DELETE", `/v1/chats/${chat}`)
      const got = JSON.stringify(h.canned.notes.slice(before))
      for (const x of own(h)) if (x !== p) assert.ok(!got.includes(`${x.name}boat`), `${p.name} got what ${x.name}'s bot remembers`)
      return got.includes(`${p.name}boat`)
    })
    await h.ok(ana.key, "PUT", at, { on: false })
    for (const p of own(h)) await h.ok(p.key, "DELETE", `/v1/bots/${p.bot}/memory/${mine.get(p.name)}`)
  },
}
