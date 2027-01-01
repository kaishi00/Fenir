// Changing a chat's model, and chats that are longer than a model can take.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test } from "node:test"
import { EngineError } from "@fenir/engine"
import type { Message, ModelRef } from "@fenir/protocol"
import { provider, written } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { contextOf } from "../src/context.ts"
import { app, model, type App, type Device } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const small = { account: "stand-in", model: "stand-in-small" } // it takes 1760 tokens, and keeps 440 of them free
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

/** The reader is told no, so that a chat has to go on without a summary. */
const noSummary = () => { throw new EngineError("refused", "Not now.") }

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
    for (const { body } of p.asked) assert.equal(JSON.stringify(body.messages).split("say One\\n\\n<from-fenir>\\nIt is now ").length, 2)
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
  test("a chat waits for a summary before it gets a model it doesn't fit, and when none can be made it goes on with its newest messages", { tags: ["chat.switch-model"] }, async (t) => {
    const go = Promise.withResolvers<string>(), a = await app(t, { reads: () => go.promise }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), now = async () => (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat
    await talk(a, ana, chat, 1, 4)
    const { status, body } = await change(a, ana, chat, small)
    assert.deepEqual([status, body.chat.model, body.chat.next], [200, model, { model: small }])
    await until("the summary to be asked for", () => a.ai.read.length)
    // Until then the one it has goes on, with all of it.
    assert.deepEqual([(await talk(a, ana, chat, 5, 5)).model, sent(a).length], [model, 9])
    go.resolve("I can't do that.")
    await until("the switch", async () => !(await now()).next)
    assert.deepEqual((await now()).model, small)
    const m = await talk(a, ana, chat, 6, 6)
    assert.ok(m.state === "done" && m.since && m.model.model === "stand-in-small")
  })

  test("any other choice takes back a switch that waits", { tags: ["chat.switch-model"] }, async (t) => {
    const a = await app(t, { reads: () => new Promise(() => {}) }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), [bot] = await a.bots(ana), to = async (choice: ModelRef | null) => { const { chat: c } = (await change(a, ana, chat, choice)).body; return [c.model, c.next] }
    await talk(a, ana, chat, 1, 4)
    assert.deepEqual(await to(small), [model, { model: small }])
    assert.deepEqual(await to(model), [model, undefined])
    // Also when it would be its bot's model. The bot itself can have it at once.
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: small })
    assert.deepEqual(await to(null), [model, { model: null }])
    assert.deepEqual(await to({ ...model, model: "stand-in-2" }), [{ ...model, model: "stand-in-2" }, undefined])
  })

  test("a model that can't take the last exchange is refused at once", { tags: ["chat.switch-model"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await talk(a, ana, chat, 1, 1, 200)
    const refused = await change(a, ana, chat, small)
    assert.deepEqual([refused.status, refused.body.error], [409, "This session is too long for Small stand-in. Choose a model with more room, or start a new session with it."])
    assert.deepEqual((await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.model, model)
  })

  test("a Bot Chat goes on with its newest messages, says from which one, and shows them all", { tags: ["bot.conversations"] }, async (t) => {
    const a = await app(t, { reads: noSummary }), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, other = await a.chat(ana)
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
    await until("the switch", async () => !(await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.next)
    const refused = await a.call(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "word ".repeat(1000) })
    assert.deepEqual([refused.status, refused.body.error], [409, "This message is too long for Small stand-in. Make it shorter, or choose a model with more room."])
    assert.ok((await talk(a, ana, chat, 16, 16)).since)
    assert.ok(!JSON.stringify(a.ai.asked.slice(1)).includes("Only in the session"))
  })

  test("where a Bot Chat's requests begin stays with the model that read them", async (t) => {
    const a = await app(t, { reads: noSummary, small: 1550 }), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, db = a.server.space(a.server.access(ana.person, ana.space))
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
    const of = (ref: ModelRef, context: number) => contextOf(db, chat, { bot: { name: bot!.name }, ref, context })
    await a.send(ana, chat, "hang")
    const [other, same] = [of(model, 2600), of(small, 2600)]
    assert.ok(same.since === last.since && other.messages.length > 1.5 * same.messages.length, `${other.messages.length} and ${same.messages.length} messages`)
  })

  test("an answer that no model was asked for doesn't say from where it was read", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    p.models = [{ id: "small", display_name: "Small", max_input_tokens: 1560 }]
    const a = await app(t, { reads: noSummary }), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = bot!.chat, id = randomUUID()
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model })
    await talk(a, ana, chat, 1, 6)
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", name: "Home server", address: p.address })
    await change(a, ana, chat, { account: id, model: "small" })
    await until("the switch", async () => !(await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.next)
    await a.send(ana, chat, "say Hello")
    assert.ok((await a.answered(ana, chat)).since)
    await a.send(ana, chat, "refuse")
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.count, m.since], ["failed", undefined, undefined])
  })

  test("a model without room for even the bot's own instructions is refused, also in an empty chat", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), db = a.server.space(a.server.access(ana.person, ana.space))
    for (const chat of [bot!.chat, await a.chat(ana)]) assert.equal(contextOf(db, chat, { bot: { name: bot!.name }, ref: model, context: 10 }).full, true)
  })

  test("the provider's own count goes before our estimate", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana), db = a.server.space(a.server.access(ana.person, ana.space))
    await talk(a, ana, chat, 1, 1)
    const count = (input: number, output = 100) => db.prepare("UPDATE requests SET counted = 'final', input = ?, output = ? WHERE chat = ? AND ended IS NOT NULL").run(input, output, chat)
    const all = (context: number, ref = model) => contextOf(db, chat, { bot: { name: bot!.name }, ref, context }).since === undefined, other = { ...model, model: "stand-in-2" }
    await a.send(ana, chat, "hang")
    const estimate = contextOf(db, chat, { bot: { name: bot!.name }, ref: model }).estimate
    assert.ok(estimate > 300 && estimate < 900, `${estimate}`)
    assert.equal(all(1200), true)
    count(900) // and so 1000 with the answer, where 900 fit
    assert.equal(all(1200), false)
    assert.equal(all(1500), true)
    count(100) // our estimate would be more
    assert.equal(all(700), true)
    // Another model's own count says nothing exact about this one, and neither do the thoughts in it.
    count(estimate, 5000)
    assert.deepEqual([all(4000), all(4000, other)], [false, true])
    // It still says how much more than we think this language takes.
    count(estimate * 3)
    assert.deepEqual([all(2000, other), all(4000, other)], [false, true])
    // What is said about the bot since then comes on top of what was counted.
    const taken = (personality: string) => contextOf(db, chat, { bot: { name: bot!.name, personality }, ref: model, context: 100_000 }).estimate
    const raw = db.prepare("SELECT raw FROM requests WHERE chat = ? AND counted = 'final'").get(chat)!.raw as number
    count(raw)
    const before = taken(""), more = taken("word ".repeat(2000)) - before
    assert.ok(more > 1500 && more < 3500, `${more}`)
  })
})
