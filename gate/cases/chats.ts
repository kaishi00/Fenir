import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { until } from "../../packages/runner/test/helpers.ts"
import { follow } from "../../packages/server/test/app.ts"
import { others, type Cases, type Household } from "../household.ts"

const own = (h: Household) => Object.values(h.people)
/** The addresses that everyone asks for in the marker search. */
export const reads = (h: Household): string[] => ["/v1/bots", "/v1/chats", ...own(h).flatMap((p) => [p.botChat, p.chat]).flatMap((c) => [`/v1/chats/${c}`, `/v1/chats/${c}/messages`, `/v1/chats/${c}/summary`])]

/** Another person's Bot Chat and session. */
async function closed(h: Household, method: string, rest = "", body?: unknown): Promise<void> {
  await others(h, async (me, them) => {
    for (const chat of [them.botChat, them.chat]) await h.same(me.key, method, `/v1/chats/${chat}${rest}`, `/v1/chats/${h.madeUp}${rest}`, body)
  })
  const { ana } = h.people
  for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, method, `/v1/chats/${ana.chat}${rest}`, body)).status, 401)
}
/** Everything in everyone's chats, as each sees their own. */
const all = async (h: Household) => JSON.stringify(await Promise.all(own(h).flatMap((p) => ["/v1/bots", ...[p.botChat, p.chat].flatMap((c) => [`/v1/chats/${c}`, `/v1/chats/${c}/messages`])].map((at) => h.ok(p.key, "GET", at)))))

export const cases: Cases = {
  "updates": async (h) => {
    const { ana, gia } = h.people
    for (const none of [undefined, ana.secret, "made-up"]) assert.equal((await h.call(none, "GET", "/v1/updates")).status, 401)
    const device = (p: typeof ana) => ({ person: p.id, space: p.space, session: p.session, secret: p.key })
    const each = own(h).map((p) => ({ p, f: follow(h.base, device(p)) }))
    for (const { f } of each) await f.has("start")
    // Another's place shows nothing of theirs. It isn't a place here at all.
    const stolen = follow(h.base, device(gia), { after: h.places.get("ana")! })
    await stolen.has("start-over")
    each.push({ p: gia, f: stolen })
    for (const p of own(h)) {
      await h.ok(p.key, "PATCH", `/v1/bots/${p.bot}`, { model: { account: "stand-in", model: "stand-in" } })
      await h.ok(p.key, "POST", `/v1/chats/${p.chat}/messages`, { id: randomUUID(), text: "say One piece after another" })
    }
    for (const { p, f } of each) {
      await until("their own answer", () => { const m = f.state.messages[p.chat]?.at(-1); return m?.from === "model" && m.state === "done" })
      const named = f.got.flatMap((u) => (u.kind === "bot" ? [u.bot.id] : u.kind === "chat" ? [u.chat.id] : u.kind === "message" ? [u.message.chat] : u.kind === "text" ? [u.chat] : []))
      assert.deepEqual([...new Set(named)].sort(), [p.bot, p.chat].sort(), p.name)
      assert.ok(f.got.some((u) => u.kind === "text"))
      await f.cut()
    }
  },
  "chats": async (h) => {
    for (const p of own(h)) {
      const ids = (await h.ok(p.key, "GET", "/v1/chats")).chats.map((c: any) => c.id)
      assert.ok(ids.includes(p.chat) && ids.includes(p.botChat))
      for (const them of own(h)) if (them !== p) assert.ok(!ids.includes(them.chat) && !ids.includes(them.botChat))
    }
    for (const none of [undefined, h.people.ana.secret]) assert.equal((await h.call(none, "GET", "/v1/chats")).status, 401)
  },
  "message-steps": async (h) => {
    const answerIn = async (p: ReturnType<typeof own>[number], chat: string) => (await h.ok(p.key, "GET", `/v1/chats/${chat}/messages`)).messages.findLast((m: any) => m.from === "model").id
    await others(h, async (me, them) => {
      const theirs = await answerIn(them, them.chat)
      await h.ok(them.key, "GET", `/v1/chats/${them.chat}/messages/${theirs}/steps`)
      // Another's answer reads like one that doesn't exist, in their chat and in one's own.
      for (const chat of [them.chat, me.chat]) await h.same(me.key, "GET", `/v1/chats/${chat}/messages/${theirs}/steps`, `/v1/chats/${me.chat}/messages/${h.madeUp}/steps`)
    })
    const { ana } = h.people
    for (const none of [undefined, ana.secret]) assert.equal((await h.call(none, "GET", `/v1/chats/${ana.chat}/messages/${await answerIn(ana, ana.chat)}/steps`)).status, 401)
  },
  "chat-make": async (h) => {
    await others(h, async (me, them) => {
      // A session with another's bot reads like one with a bot that doesn't exist.
      for (const bot of [them.bot, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", "/v1/chats", { id: randomUUID(), bot }), { status: 404, body: { error: "not found" } })
      // An ID that is taken elsewhere says nothing about that chat, and doesn't touch it.
      const { chat } = await h.ok(me.key, "POST", "/v1/chats", { id: them.chat, bot: me.bot })
      assert.deepEqual([chat.bot, chat.title], [me.bot, ""])
      await h.ok(me.key, "DELETE", `/v1/chats/${them.chat}`)
      await h.ok(them.key, "GET", `/v1/chats/${them.chat}`)
      h.server.space(h.server.access(me.id, me.space)).prepare("DELETE FROM gone").run()
    })
    // Two chats with one ID are answered apart, and deleting one doesn't stop the other's answer.
    const { ana, ben } = h.people, id = randomUUID()
    for (const p of [ana, ben]) await h.ok(p.key, "POST", "/v1/chats", { id, bot: p.bot, model: { account: "stand-in", model: "stand-in" } })
    const last = async (p: typeof ana) => (await h.ok(p.key, "GET", `/v1/chats/${id}/messages`)).messages.at(-1)
    const long = "0123456789".repeat(8)
    await h.ok(ana.key, "POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: `slow ${long}` })
    await h.ok(ben.key, "POST", `/v1/chats/${id}/messages`, { id: (await last(ana)).id, text: "say Mine" }) // the ID of the answer Ana is getting
    assert.equal((await last(ana)).state, "writing")
    assert.equal((await h.ok(ben.key, "GET", `/v1/chats/${id}/messages`)).messages[0].text, "say Mine")
    await until("Ben's answer", async () => (await last(ben)).state === "done")
    await h.ok(ben.key, "DELETE", `/v1/chats/${id}`)
    await until("Ana's answer", async () => (await last(ana)).state !== "writing")
    const { state, text } = await last(ana)
    assert.deepEqual([state, text], ["done", long])
    await h.ok(ana.key, "DELETE", `/v1/chats/${id}`)
  },
  "chat": (h) => closed(h, "GET"),
  "chat-summary": async (h) => {
    await closed(h, "GET", "/summary")
    for (const p of own(h)) assert.deepEqual(await h.ok(p.key, "GET", `/v1/chats/${p.chat}/summary`), { summary: { upto: 0, text: `## Facts needed to go on\n\n${h.markers.find((m) => m.owner === p.name && m.where === "summary")!.text}` } })
  },
  "chat-change": async (h) => {
    const before = await all(h)
    await closed(h, "PATCH", "", { title: "Mine now" })
    assert.equal(await all(h), before)
  },
  "chat-remove": async (h) => {
    const before = await all(h)
    await closed(h, "DELETE")
    assert.equal(await all(h), before)
  },
  "messages": async (h) => {
    await closed(h, "GET", "/messages")
    await others(h, async (me, them) => {
      const [first] = (await h.ok(them.key, "GET", `/v1/chats/${them.chat}/messages`)).messages, at = `/v1/chats/${me.chat}/messages?before=`
      await h.same(me.key, "GET", `${at}${first.id}`, `${at}${h.madeUp}`)
    })
  },
  "chat-read": async (h) => {
    const before = await all(h)
    await others(h, async (me, them) => {
      const last = (await h.ok(them.key, "GET", `/v1/chats/${them.chat}/messages`)).messages.at(-1).id
      for (const chat of [them.botChat, them.chat]) await h.same(me.key, "PUT", `/v1/chats/${chat}/read`, `/v1/chats/${h.madeUp}/read`, { message: last })
      // Theirs through a chat of one's own reads like a message that doesn't exist.
      for (const message of [last, h.madeUp]) assert.deepEqual(await h.call(me.key, "PUT", `/v1/chats/${me.chat}/read`, { message }), { status: 404, body: { error: "not found" } })
    })
    await closed(h, "PUT", "/read", { message: h.madeUp })
    assert.equal(await all(h), before)
  },
  "chat-stop": async (h) => {
    const { ana, ben } = h.people
    await h.ok(ana.key, "PATCH", `/v1/chats/${ana.chat}`, { model: { account: "stand-in", model: "stand-in" } })
    await h.ok(ana.key, "POST", `/v1/chats/${ana.chat}/messages`, { id: randomUUID(), text: "hang" })
    const last = async () => (await h.ok(ana.key, "GET", `/v1/chats/${ana.chat}/messages`)).messages.at(-1), { id } = await last()
    await closed(h, "POST", "/stop", { message: id })
    // Hers through a chat of his, and a chat of his with the same ID.
    await h.same(ben.key, "POST", `/v1/chats/${ben.chat}/stop`, `/v1/chats/${h.madeUp}/stop`, { message: id })
    await h.ok(ben.key, "POST", "/v1/chats", { id: ana.chat, bot: ben.bot })
    assert.equal((await h.call(ben.key, "POST", `/v1/chats/${ana.chat}/stop`, { message: id })).status, 404)
    await h.ok(ben.key, "DELETE", `/v1/chats/${ana.chat}`)
    h.server.space(h.server.access(ben.id, ben.space)).prepare("DELETE FROM gone").run()
    assert.equal((await last()).state, "writing")
    assert.equal((await h.ok(ana.key, "POST", `/v1/chats/${ana.chat}/stop`, { message: id })).message.state, "stopped")
  },
  "chat-command-stop": async (h) => {
    const { ana } = h.people
    await others(h, async (me, them) => {
      await h.same(me.key, "POST", `/v1/chats/${them.chat}/commands/${them.running}/stop`, `/v1/chats/${h.madeUp}/commands/${h.madeUp}/stop`, {})
      // Theirs through a chat of one's own.
      await h.same(me.key, "POST", `/v1/chats/${me.chat}/commands/${them.running}/stop`, `/v1/chats/${me.chat}/commands/${h.madeUp}/stop`, {})
      assert.deepEqual((await h.sync(them, [...h.open.get(them.name)!, { id: h.madeUp, space: "nowhere", state: "running" }])).stop, [])
    })
    await closed(h, "POST", `/commands/${ana.running}/stop`, {})
  },
  "chat-command-files": async (h) => {
    const { ana } = h.people, heard = await Promise.all(own(h).map((p) => h.listen(p)))
    await others(h, async (me, them) => { await h.same(me.key, "DELETE", `/v1/chats/${them.chat}/commands/files`, `/v1/chats/${h.madeUp}/commands/files`) })
    await closed(h, "DELETE", `/commands/files`)
    // A computer that ran something of someone else's is never asked for it: one that isn't theirs is left out.
    const db = h.server.space(h.server.access(ana.id, ana.space)), id = randomUUID()
    db.prepare("INSERT INTO commands (id, runner, person, created, command, state) VALUES (?, ?, ?, 1, ?, 'settled')").run(id, h.people.ben.runner, ana.id, JSON.stringify({ job: ana.chat }))
    await h.ok(ana.key, "DELETE", `/v1/chats/${ana.chat}/commands/files`)
    db.prepare("DELETE FROM commands WHERE id = ?").run(id)
    assert.deepEqual(heard.flatMap((x) => x.heard()), [])
    for (const x of heard) x.cut()
  },
  "chat-command-output": async (h) => {
    const { ana } = h.people
    for (const p of own(h)) {
      const db = h.server.space(h.server.access(p.id, p.space))
      db.prepare("INSERT INTO long (id, kind, bot, chat, name, created, whole) SELECT ?1, 'output', bot, id, 'x', 1, 1 FROM chats WHERE id = ?2").run(p.done, p.chat)
      db.prepare("INSERT INTO pieces (long, at, text) VALUES (?, 1, ?)").run(p.done, "all of it")
    }
    await others(h, async (me, them) => {
      for (const chat of [them.chat, me.chat]) await h.same(me.key, "GET", `/v1/chats/${chat}/commands/${them.done}/output`, `/v1/chats/${chat === me.chat ? chat : h.madeUp}/commands/${h.madeUp}/output`)
      assert.equal((await fetch(`${h.base}/v1/chats/${me.chat}/commands/${me.done}/output`, { headers: { authorization: `Bearer ${me.key}` } })).status, 200)
    })
    await closed(h, "GET", `/commands/${ana.done}/output`)
  },
  "chat-again": async (h) => {
    const { ana } = h.people
    await h.ok(ana.key, "PATCH", `/v1/chats/${ana.chat}`, { model: { account: "stand-in", model: "stand-in" } })
    await h.ok(ana.key, "POST", `/v1/chats/${ana.chat}/messages`, { id: randomUUID(), text: "fail" })
    const last = async () => (await h.ok(ana.key, "GET", `/v1/chats/${ana.chat}/messages`)).messages.at(-1)
    await until("the failure", async () => (await last()).state === "failed")
    const before = await all(h), asked = h.asked().length
    await closed(h, "POST", "/again", { message: (await last()).id })
    assert.deepEqual([await all(h), h.asked().length], [before, asked])
  },
  "chat-now": async (h) => {
    const { ana } = h.people
    await h.ok(ana.key, "PATCH", `/v1/chats/${ana.chat}`, { model: { account: "stand-in", model: "stand-in" } })
    await h.ok(ana.key, "POST", `/v1/chats/${ana.chat}/messages`, { id: randomUUID(), text: "hang" })
    const last = async () => (await h.ok(ana.key, "GET", `/v1/chats/${ana.chat}/messages`)).messages.at(-1), { id } = await last(), before = await all(h), asked = h.asked().length
    await closed(h, "POST", "/now", { message: id })
    assert.deepEqual([await all(h), h.asked().length], [before, asked])
    await h.ok(ana.key, "POST", `/v1/chats/${ana.chat}/stop`, { message: id })
  },
  "message-send": async (h) => {
    const before = await all(h), asked = h.asked().length
    await closed(h, "POST", "/messages", { id: randomUUID(), text: "say Let me in" })
    // Nor does a skill of somebody else's go along with one's own message.
    await others(h, async (me, them) => {
      const [theirs, none] = await Promise.all([them.skill, h.madeUp].map((skill) => h.call(me.key, "POST", `/v1/chats/${me.chat}/messages`, { id: randomUUID(), text: "say With theirs", skills: [skill] })))
      assert.equal(theirs!.status, 409)
      assert.deepEqual(theirs, none)
    })
    // Another's file reads like one that doesn't exist, and the message isn't there either.
    await others(h, async (me, them) => { for (const file of [them.file, them.arriving, h.madeUp]) assert.deepEqual(await h.call(me.key, "POST", `/v1/chats/${me.chat}/messages`, { id: randomUUID(), text: "say What is in it", files: [file] }), { status: 404, body: { error: "not found" } }) })
    assert.deepEqual([await all(h), h.asked().length], [before, asked])
  },
  "waiting-change": (h) => waits(h, "PATCH", { how: "steer" }),
  "waiting-remove": (h) => waits(h, "DELETE"),
}
/** What waits in Ana's chat until her bot is done. Nobody else can send it, take it back or find out that it is there. */
async function waits(h: Household, method: "PATCH" | "DELETE", body?: object): Promise<void> {
  const { ana, ben } = h.people, id = randomUUID(), at = `/v1/chats/${ana.chat}`
  await h.ok(ana.key, "PATCH", at, { model: { account: "stand-in", model: "stand-in" } })
  await h.ok(ana.key, "POST", `${at}/messages`, { id: randomUUID(), text: "hang" })
  await h.ok(ana.key, "POST", `${at}/messages`, { id, text: "say Only mine", how: "queue" })
  await closed(h, method, `/waiting/${id}`, body)
  await h.same(ben.key, method, `/v1/chats/${ben.chat}/waiting/${id}`, `/v1/chats/${ben.chat}/waiting/${h.madeUp}`, body)
  const { chat } = await h.ok(ana.key, "GET", at)
  assert.deepEqual(chat.waiting.map((w: any) => [w.id, w.text]), [[id, "say Only mine"]])
  await h.ok(ana.key, "DELETE", `${at}/waiting/${id}`)
  await h.ok(ana.key, "POST", `${at}/stop`, { message: (await h.ok(ana.key, "GET", `${at}/messages`)).messages.at(-1).id })
}
