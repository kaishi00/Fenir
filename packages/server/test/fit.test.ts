// Changing a chat's model, and chats that are longer than a model can take.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test } from "node:test"
import type { Message, ModelRef } from "@fenir/protocol"
import { provider, written } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { contextOf } from "../src/context.ts"
import { app, model, type App, type Device } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const small = { account: "stand-in", model: "stand-in-small" } // it takes 1600 tokens, and keeps 400 of them free
const change = (a: App, d: Device, chat: string, model: ModelRef | null) => a.call(d, "PATCH", `/v1/chats/${chat}`, { model })
/** Sent to the model in the last request. */
const sent = (a: App) => a.ai.asked.at(-1)!.messages.map((m) => ("text" in m ? m.text : JSON.parse(m.kept).standin as string))
/** About 110 tokens, and an answer as long. */
const words = (n: number, times = 44) => `no count ${`message ${n} `.repeat(times)}`.trim()
async function talk(a: App, d: Device, chat: string, from: number, to: number, times?: number): Promise<Answer> {
  let last!: Answer
  for (let n = from; n <= to; n++) { await a.send(d, chat, words(n, times)); last = await a.answered(d, chat) }
  return last
}

describe("switching models", { tags: ["chat.switch-model"] }, () => {
  test("a chat goes from a model in OpenAI's format to one in Anthropic's and back, with all that was said", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), refs: ModelRef[] = []
    for (const style of ["openai", "anthropic"]) {
      const id = randomUUID()
      await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: style, name: style, address: p.address })
      refs.push({ account: id, model: "small" })
    }
    const [openai, anthropic] = refs as [ModelRef, ModelRef]
    for (const [ref, text] of [[openai, "say One"], [anthropic, "end early Two"], [openai, "say Three"], [anthropic, "say Four"]] as const) {
      assert.equal((await change(a, ana, chat, ref)).status, 200)
      await a.send(ana, chat, text)
      assert.deepEqual((await a.answered(ana, chat)).model, ref)
    }
    assert.deepEqual(p.asked.map((x) => x.style), ["openai", "anthropic", "openai", "anthropic"])
    const said = (body: any) => body.messages.filter((m: any) => m.role === "user" || m.role === "assistant").map((m: any) => [m.role, written(typeof m.content === "string" ? m.content : m.content.map((c: any) => c.text).join(""))])
    const all = [["user", "say One"], ["assistant", "One"], ["user", "end early Two"], ["assistant", "Two"], ["user", "say Three"], ["assistant", "Three"], ["user", "say Four"]]
    for (const [i, n] of [1, 3, 5, 7].entries()) assert.deepEqual(said(p.asked[i]!.body), all.slice(0, n))
    for (const { body } of p.asked) assert.equal(JSON.stringify(body.messages).split("say One\\n\\n<from-fenir>\\nToday is ").length, 2)
  })

  test("an answer being written ends with the model it began with, and the next has the new one", { tags: ["settings.live"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben"), [hers, his] = [await a.chat(ana), await a.chat(ben)]
    await a.send(ben, his, `slow ${"Ben's own answer goes on. ".repeat(4)}`)
    await a.send(ana, hers, "slow one two three four five")
    await a.send(ana, hers, "say And now?")
    assert.equal((await change(a, ana, hers, { ...model, model: "stand-in-2" })).status, 200)
    await until("both answers", async () => (await a.messages(ana, hers)).at(-1)!.text === "And now?")
    const answers = (await a.messages(ana, hers)).filter((m) => m.from === "model")
    assert.deepEqual(answers.map((m) => [m.model.model, m.state, m.text]), [["stand-in", "done", "one two three four five"], ["stand-in-2", "done", "And now?"]])
    const m = await a.answered(ben, his)
    assert.deepEqual([m.state, m.model.model, m.text], ["done", "stand-in", "Ben's own answer goes on. ".repeat(4)])
    assert.equal(a.ai.asked.length, 3)
  })

  test("a model that was removed is said at the next message, and the chat goes on with another", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), id = randomUUID()
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", name: "Home server", address: p.address })
    await change(a, ana, chat, { account: id, model: "small" })
    await a.send(ana, chat, "say Hello")
    await a.answered(ana, chat)
    await a.ok(ana, "DELETE", `/v1/accounts/${id}`)
    await a.send(ana, chat, "say Still there?")
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.problem, m.count], ["failed", "This model isn't there any more. Choose another one.", undefined])
    assert.equal(p.asked.length, 1)
    await change(a, ana, chat, model)
    await a.ok(ana, "POST", `/v1/chats/${chat}/again`, { message: m.id })
    assert.equal((await a.answered(ana, chat)).text, "Still there?")
    assert.equal((await a.messages(ana, chat)).length, 5)
  })
})

describe("a chat that is too long", () => {
  test("a session refuses a model it doesn't fit, and says why", { tags: ["chat.switch-model"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await talk(a, ana, chat, 1, 4)
    const refused = await change(a, ana, chat, small)
    assert.deepEqual([refused.status, refused.body.error], [409, "This session is too long for Small stand-in. Choose a model with more room, or start a new session with it."])
    assert.deepEqual((await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.model, model)
    // Also when that is its bot's model. The bot itself can have it, and the session says so when it comes to it.
    const [bot] = await a.bots(ana)
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: small })
    assert.equal((await change(a, ana, chat, null)).status, 409)
    assert.equal((await change(a, ana, chat, { ...model, model: "stand-in-2" })).status, 200)
  })

  test("a session that got too long for the model it has can still say how that one answers", { tags: ["chat.switch-model"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), [bot] = await a.bots(ana), to = async (choice: ModelRef | null) => (await change(a, ana, chat, choice)).status
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model })
    assert.equal(await to(null), 200)
    await talk(a, ana, chat, 1, 4)
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: small }) // so it has that one now, though it doesn't fit
    assert.deepEqual([await to(small), await to(model), await to(small)], [200, 200, 409])
  })

  test("a session's next message is refused and not saved, and a new session works", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana)
    await change(a, ana, chat, small)
    await talk(a, ana, chat, 1, 2)
    const before = await a.messages(ana, chat), asked = a.ai.asked.length, body = { id: randomUUID(), text: words(3) }
    const refused = await a.call(ana, "POST", `/v1/chats/${chat}/messages`, body)
    assert.deepEqual([refused.status, refused.body.error], [409, "This session is too long for Small stand-in. Start a new session, or choose a model with more room."])
    assert.deepEqual([await a.messages(ana, chat), a.ai.asked.length], [before, asked])
    // The same message can go to a model with more room, or to a new session.
    await change(a, ana, chat, model)
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, body)
    assert.equal(sent(a).length, 5)
    await a.answered(ana, chat)
    const next = await a.chat(ana, bot!.id)
    await change(a, ana, next, small)
    assert.equal((await talk(a, ana, next, 3, 3)).state, "done")
  })

  test("a message that waited behind a long answer isn't sent when there is no room any more", async (t) => {
    const a = await app(t, { slowMs: 5 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await change(a, ana, chat, small)
    await a.send(ana, chat, `slow no count ${"word ".repeat(240)}`)
    await a.send(ana, chat, words(1))
    await until("the refusal", async () => { const m = (await a.messages(ana, chat)).at(-1)!; return m.from === "model" && m.state === "failed" })
    const last = (await a.messages(ana, chat)).at(-1) as Answer
    assert.match(last.problem!, /too long for Small stand-in/)
    assert.deepEqual([last.count, a.ai.asked.length], [undefined, 1])
    assert.equal((await a.call(ana, "POST", `/v1/chats/${chat}/again`, { message: last.id })).status, 409)
    await change(a, ana, chat, model)
    await a.ok(ana, "POST", `/v1/chats/${chat}/again`, { message: last.id })
    assert.equal((await a.answered(ana, chat)).state, "done")
  })

  test("a Bot Chat goes on with its newest messages, says from which one, and shows them all", { tags: ["bot.conversations"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, other = await a.chat(ana)
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: small })
    await a.send(ana, other, "say Only in the session")
    await a.answered(ana, other)
    const starts: (string | undefined)[] = []
    for (let n = 1; n <= 14; n++) {
      const { since, state } = await talk(a, ana, chat, n, n, 16), all = await a.messages(ana, chat), i = since === undefined ? 0 : all.findIndex((m) => m.id === since)
      assert.deepEqual([state, all.length, all[i]!.from], ["done", 2 * n, "person"])
      assert.deepEqual(sent(a), all.slice(i, -1).map((m) => m.text), "all from that one on, and nothing else")
      starts.push(since)
    }
    assert.equal(starts[0], undefined)
    // Leaving some out makes room for more than one, so that most requests go on from the one before.
    const moved = starts.filter((s, i) => i && s !== starts[i - 1]).length
    assert.ok(moved > 1 && moved < 7, `it moved ${moved} times`)
    // A model with room for all of it gets all of it.
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model })
    assert.equal((await talk(a, ana, chat, 15, 15)).since, undefined)
    assert.equal(sent(a).length, 29)
    // Any model can take over. Only a message that is too long by itself is refused.
    assert.equal((await change(a, ana, chat, small)).status, 200)
    const refused = await a.call(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "word ".repeat(1000) })
    assert.deepEqual([refused.status, refused.body.error], [409, "This message is too long for Small stand-in. Make it shorter, or choose a model with more room."])
    assert.ok((await talk(a, ana, chat, 16, 16)).since)
    assert.ok(!JSON.stringify(a.ai.asked.slice(1)).includes("Only in the session"))
  })

  test("where a Bot Chat's requests begin stays with the model that read them", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, db = a.server.space(a.server.access(ana.person, ana.space))
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: small })
    let last = await talk(a, ana, chat, 1, 1, 16)
    for (let n = 2; !last.since; n++) last = await talk(a, ana, chat, n, n, 16)
    // Stopped before it said anything: the next one goes on from the same message.
    await a.send(ana, chat, "hang")
    await until("the request", () => sent(a).at(-1) === "hang")
    const stopped = (await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(ana, chat)).at(-1)!.id })).message
    assert.equal((await talk(a, ana, chat, 90, 90, 1)).since, stopped.since)
    // Until some were just left out, so that this one has read few of them.
    const { since } = stopped
    for (let n = 91; last.since === since || n < 110; n++) last = await talk(a, ana, chat, n, n, 16)
    // Another model has read nothing, so it gets as much as fits, and not the little that was left for this one.
    const of = (ref: ModelRef, context: number) => contextOf(db, chat, { bot: { name: bot!.name, kind: "bot-chat" }, ref, context })
    await a.send(ana, chat, "hang")
    const [other, same] = [of(model, 2400), of(small, 2400)]
    assert.ok(same.since === last.since && other.messages.length > 1.5 * same.messages.length, `${other.messages.length} and ${same.messages.length} messages`)
  })

  test("an answer that no model was asked for doesn't say from where it was read", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    p.models = [{ id: "small", display_name: "Small", max_input_tokens: 1200 }]
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, id = randomUUID()
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model })
    await talk(a, ana, chat, 1, 6)
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", name: "Home server", address: p.address })
    await change(a, ana, chat, { account: id, model: "small" })
    await a.send(ana, chat, "say Hello")
    assert.ok((await a.answered(ana, chat)).since)
    await a.send(ana, chat, "refuse")
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.count, m.since], ["failed", undefined, undefined])
  })

  test("a model without room for even the bot's own instructions is refused, also in an empty chat", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), db = a.server.space(a.server.access(ana.person, ana.space))
    for (const [kind, chat] of [["bot-chat", bot!.chat], ["session", await a.chat(ana)]] as const) assert.equal(contextOf(db, chat, { bot: { name: bot!.name, kind }, ref: model, context: 10 }).full, "message")
  })

  test("the provider's own count goes before our estimate", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana), db = a.server.space(a.server.access(ana.person, ana.space))
    await talk(a, ana, chat, 1, 1)
    const count = (input: number, output = 100) => db.prepare("UPDATE requests SET counted = 'final', input = ?, output = ? WHERE chat = ? AND ended IS NOT NULL").run(input, output, chat)
    const full = (context: number, kind: "session" | "bot-chat" = "session", ref = model) => contextOf(db, chat, { bot: { name: bot!.name, kind }, ref, context }).full
    await a.send(ana, chat, "hang")
    const estimate = contextOf(db, chat, { bot: { name: bot!.name, kind: "session" }, ref: model }).estimate
    assert.ok(estimate > 300 && estimate < 700, `${estimate}`)
    assert.equal(full(1000), undefined)
    count(700) // and so 800 with the answer, where 750 fit
    assert.equal(full(1000), "chat")
    assert.equal(full(1200), undefined)
    count(100) // our estimate would be more
    assert.equal(full(600), undefined)
    // Another model's own count says nothing exact about this one, and neither do the thoughts in it.
    count(estimate, 5000)
    assert.deepEqual([full(4000), full(4000, "session", { ...model, model: "stand-in-2" })], ["chat", undefined])
    // It still says how much more than we think this language takes.
    count(estimate * 3)
    assert.deepEqual([full(2000, "session", { ...model, model: "stand-in-2" }), full(4000, "session", { ...model, model: "stand-in-2" })], ["chat", undefined])
  })
})
