import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test } from "node:test"
import type { Bot, Chat, Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { openai, streams } from "./openai.ts"
import { app, model, type App, type Device } from "./app.ts"

const requests = (a: App, d: Device) =>
  a.server.space(a.server.access(d.person, d.space)).prepare("SELECT message, account, model, state, counted, estimate, input, output, cached, provider_id FROM requests ORDER BY started, rowid").all().map((r) => ({ ...r })) as Record<string, any>[]

test("a message is saved and answered, and the next request holds the whole chat", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "say Hello Ana")
  const first = await a.answered(ana, chat)
  assert.deepEqual([first.text, first.state, first.model, first.count], ["Hello Ana", "done", model, { kind: "final", tokens: { input: 20, output: 3, cached: 0 } }])
  await a.send(ana, chat, "say Again")
  await a.answered(ana, chat)
  assert.deepEqual(a.ai.asked[1]!.messages, [{ from: "person", text: "say Hello Ana" }, { from: "model", kept: JSON.stringify({ standin: "Hello Ana" }) }, { from: "person", text: "say Again" }])
  const { chat: c } = await a.ok(ana, "GET", `/v1/chats/${chat}`)
  assert.equal(c.title, "say Hello Ana")
  assert.deepEqual(requests(a, ana)[0], { message: first.id, account: "stand-in", model: "stand-in", state: "done", counted: "final", estimate: requests(a, ana)[0]!.estimate, input: 20, output: 3, cached: 0, provider_id: "standin-1" })
})

test("a session takes its title from the first line, without what a title can't hold", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "\n say one\ttwo\u0000three\r\nmore")
  const { title } = (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat
  assert.equal(title, "say one two three")
  await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { title })
})

test("the same message sent again is saved once and answered once", { tags: ["chat.reconnect"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), other = await a.chat(ana), id = randomUUID()
  const both = await Promise.all([a.send(ana, chat, "slow Hello there", id), a.send(ana, chat, "slow Hello there", id)])
  assert.deepEqual(both[0], both[1])
  await a.answered(ana, chat)
  await a.stop()
  await a.start()
  assert.deepEqual(await a.send(ana, chat, "slow Hello there", id), both[0])
  assert.equal((await a.messages(ana, chat)).length, 2)
  assert.equal(a.ai.asked.length, 1)
  assert.equal((await a.call(ana, "POST", `/v1/chats/${chat}/messages`, { id, text: "something else" })).status, 409)
  assert.equal((await a.call(ana, "POST", `/v1/chats/${other}/messages`, { id, text: "slow Hello there" })).status, 409)
  // A chat that was asked for twice is one chat as well.
  assert.deepEqual(await a.ok(ana, "POST", "/v1/chats", { id: chat, bot: (await a.bots(ana))[0]!.id }), { chat: (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat })
})

test("messages sent while an answer is written are answered after it", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "slow one two three four")
  await a.send(ana, chat, "say second")
  await a.send(ana, chat, "say third")
  await until("both answers", async () => (await a.messages(ana, chat)).filter((m) => m.from === "model" && m.state === "done").length === 2)
  const all = await a.messages(ana, chat)
  assert.deepEqual(all.map((m) => m.text), ["slow one two three four", "one two three four", "say second", "say third", "third"])
})

test("how an answer ends is shown, and a count that never came is never zero", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner")
  const ends: Record<string, (m: Extract<Message, { from: "model" }>, r: Record<string, any>) => void> = {
    "no count Hello": (m, r) => {
      assert.deepEqual([m.state, m.text, m.count!.kind, r.state, r.counted], ["done", "Hello", "estimated", "done", "estimated"])
      assert.deepEqual([r.input, r.output, r.cached], [r.estimate, 2, null])
    },
    "end early": (m, r) => {
      assert.deepEqual([m.state, m.text, m.problem, m.count!.kind, r.state, r.counted], ["interrupted", "This breaks off", "The connection to the stand-in broke.", "estimated", "interrupted", "estimated"])
      assert.deepEqual([r.input, r.output, r.cached], [r.estimate, 4, null])
    },
    // What the provider said is right, also when our estimate is more.
    "input early": (m, r) => {
      assert.ok(r.estimate > 5)
      assert.deepEqual([m.count, r.input, r.output], [{ kind: "estimated", tokens: { input: 5, output: 4, cached: 0 } }, 5, 4])
    },
    "fail": (m, r) => {
      assert.deepEqual([m.state, m.text, m.count, r.state, r.counted], ["failed", "", { kind: "unknown", input: r.estimate }, "failed", "unknown"])
      assert.deepEqual([r.input, r.output, r.cached], [null, null, null])
    },
    "limit": (m, r) => {
      assert.deepEqual([m.state, m.count, r.counted, r.input], ["failed", undefined, "none", null])
      assert.match(m.problem!, /limit/)
    },
  }
  for (const [text, check] of Object.entries(ends)) {
    const chat = await a.chat(ana), before = a.ai.asked.length
    await a.send(ana, chat, text)
    const m = await a.answered(ana, chat), r = requests(a, ana).find((r) => r.message === m.id)!
    check(m, r)
    assert.ok(r.estimate > 0)
    for (const n of [r.input, r.output]) assert.notEqual(n, 0)
    assert.ok(!/"(input|output)":0/.test(JSON.stringify(m.count ?? {})))
    assert.equal(a.ai.asked.length, before + 1, "asked once")
  }
})

test("turning off plans for others in the middle of an answer still counts what was asked", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben")
  openai(t, { model: (_, n) => streams(n === 1 ? ["Half an"] : [], "never") })
  await a.ok(ana, "PUT", "/v1/chatgpt/others", { on: true })
  a.server.space(a.server.access(ben.person, ben.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('openai', ?)")
    .run(a.server.secrets.seal(JSON.stringify({ type: "oauth", access: "access-secret", refresh: "refresh-secret", expires: Date.now() + 1e9, clientId: "c" }), `sign-in/${ben.space}/openai`))
  const chat = await a.chat(ben)
  await a.ok(ben, "PATCH", `/v1/chats/${chat}`, { model: { account: "chatgpt", model: "gpt-5.4" } })
  await a.send(ben, chat, "Hi")
  await until("the first words", async () => (await a.messages(ben, chat)).at(-1)!.text === "Half an")
  await a.ok(ana, "PUT", "/v1/chatgpt/others", { on: false })
  const m = await a.answered(ben, chat), [r] = requests(a, ben)
  assert.deepEqual([m.state, m.text, m.count!.kind, r!.counted], ["interrupted", "Half an", "estimated", "estimated"])
  assert.match(m.problem!, /hasn't turned on/)
  // Refused before anything is sent, there is nothing to count.
  await a.send(ben, chat, "Hi again")
  assert.equal((await a.answered(ben, chat)).count, undefined)
})

test("a request is saved before it is sent, and what came is there after a restart", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), [quiet, half] = [await a.chat(ana), await a.chat(ana)]
  await a.send(ana, quiet, "hang")
  await a.send(ana, half, `slow ${"word ".repeat(200)}`)
  assert.deepEqual(requests(a, ana).map((r) => [r.state, r.counted, r.input]), [["sent", "unknown", null], ["sent", "unknown", null]])
  await until("it to be saved along the way", () => a.server.space(a.server.access(ana.person, ana.space)).prepare("SELECT 1 FROM messages WHERE chat = ? AND state = 'writing' AND length(text) > 20").get(half))
  await a.stop()
  a.ai.means["hang"] = "say Here"
  await a.start()
  const [q, h] = [await a.answered(ana, quiet), await a.answered(ana, half)]
  assert.deepEqual([q.state, q.text, h.state, h.text], ["done", "Here", "done", "word ".repeat(200)])
  // What the lost ones cost stays, as far as anybody knows it.
  assert.deepEqual(requests(a, ana).map((r) => [r.state, r.counted]).sort(), [["done", "final"], ["done", "final"], ["lost", "estimated"], ["lost", "unknown"]])
  assert.equal(a.ai.asked.length, 4)
})

test("a chat's messages come 50 at a time", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  for (let i = 0; i < 30; i++) { await a.send(ana, chat, `say ${i}`); await a.answered(ana, chat) }
  const last = await a.messages(ana, chat)
  const { messages: first } = await a.ok(ana, "GET", `/v1/chats/${chat}/messages?before=${last[0]!.id}`)
  assert.deepEqual([last.length, first.length, last.at(-1)!.text, first[0].text], [50, 10, "29", "say 0"])
  const times = [...first, ...last].map((m) => m.created)
  assert.deepEqual(times, [...new Set(times)].sort((x, y) => x - y))
  assert.equal((await a.call(ana, "GET", `/v1/chats/${chat}/messages?before=nothing`)).status, 404)
})

test("a message needs text and a model, and what isn't valid is refused", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), at = "/v1/chats", [bot] = await a.bots(ana)
  const { chat } = await a.ok(ana, "POST", at, { id: randomUUID(), bot: bot!.id, title: "Plans" })
  const send = (text: string) => a.call(ana, "POST", `${at}/${chat.id}/messages`, { id: randomUUID(), text })
  assert.match((await send("Hi")).body.error, /model/)
  await a.ok(ana, "PATCH", `${at}/${chat.id}`, { model: { account: "nowhere", model: "x" } })
  assert.match((await send(" \n")).body.error, /no text/)
  for (const [method, where, body] of [["POST", at, {}], ["POST", at, { id: randomUUID() }], ["POST", at, { id: "a/b", bot: bot!.id }], ["PATCH", `/v1/bots/${bot!.id}`, { model: null }], ["PATCH", `${at}/${chat.id}`, { model: "x" }], ["PATCH", `${at}/${chat.id}`, { title: 1 }]] as const) assert.equal((await a.call(ana, method, where, body)).status, 400)
  assert.equal((await a.call(ana, "PATCH", `${at}/${chat.id}`, { title: "a\nb" })).status, 409)
  // An account that isn't there: said in the chat, and never sent.
  await send("Hi")
  const m = await a.answered(ana, chat.id)
  assert.deepEqual([m.state, m.count, a.ai.asked.length], ["failed", undefined, 0])
  assert.equal((await a.ok(ana, "GET", `${at}/${chat.id}`)).chat.title, "Plans")
})

test("each person's list has the models they can use", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner")
  assert.deepEqual(await a.ok(ana, "GET", "/v1/models"), {
    models: [
      { ref: model, name: "Stand-in", accountName: "Stand-in", from: null, context: null, efforts: ["off", "low", "medium", "high"], guessed: false, effort: "medium", fast: { costs: "price", times: 2 }, tools: true, sees: null },
      { ref: { account: "stand-in", model: "stand-in-2" }, name: "Another stand-in", accountName: "Stand-in", from: null, context: null, efforts: ["low", "medium", "high", "xhigh", "max"], guessed: false, effort: null, fast: null, tools: true, sees: null },
      { ref: { account: "stand-in", model: "stand-in-small" }, name: "Small stand-in", accountName: "Stand-in", from: null, context: 1760, efforts: [], guessed: false, effort: null, fast: null, tools: true, sees: null },
    ], problems: [], loading: [], pins: [],
  })
})

describe("bots", { tags: ["bot.conversations"] }, () => {
  test("a new account has one bot with one Bot Chat, and only its model is missing", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot, ...more] = await a.bots(ana)
    assert.deepEqual([bot!.name, bot!.model, more], ["Fenir", null, []])
    const { chats } = await a.ok(ana, "GET", "/v1/chats")
    assert.deepEqual(chats.map((c: Chat) => [c.id, c.bot, c.kind, c.title]), [[bot!.chat, bot!.id, "bot-chat", ""]])
    await a.stop()
    await a.start()
    assert.deepEqual(await a.bots(ana), [bot], "it isn't made again")
  })

  test("Bot Chats and sessions answer as their bot, and each keeps to its own history", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), one = a.bot(ana, "Kiko"), two = a.bot(ana, "Rufus")
    const talks: { name: string; bot: string; kind: string; chat: string; said: string[] }[] = []
    for (const b of [one, two]) talks.push({ name: b.name, bot: b.id, kind: "bot-chat", chat: b.chat, said: [] }, ...[await a.chat(ana, b.id), await a.chat(ana, b.id)].map((chat) => ({ name: b.name, bot: b.id, kind: "session", chat, said: [] })))
    // In turns, so that each one goes on after the others have moved on.
    for (const round of ["first", "second"]) for (const [i, talk] of talks.entries()) {
      const text = `${round} in ${i}`
      talk.said.push(text)
      await a.send(ana, talk.chat, `say ${text}`)
      await a.answered(ana, talk.chat)
      const asked = a.ai.asked.at(-1)!
      assert.match(asked.system, new RegExp(`\\nYour name is ${talk.name}\\.$`))
      assert.deepEqual(asked.messages, talk.said.flatMap((s, n) => [{ from: "person", text: `say ${s}` }, ...(n < talk.said.length - 1 ? [{ from: "model", kept: JSON.stringify({ standin: s }) }] : [])]))
    }
    await a.stop()
    await a.start()
    for (const { bot, kind, chat, said } of talks) {
      const c: Chat = (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat
      assert.deepEqual([c.bot, c.kind, c.title], [bot, kind, kind === "session" ? `say ${said[0]}` : ""])
      assert.deepEqual((await a.messages(ana, chat)).filter((m) => m.from === "model").map((m) => m.text), said)
    }
  })

  test("a bot has exactly one Bot Chat, which can't be made again, renamed or deleted", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Kiko"), other = a.bot(ana, "Rufus"), at = `/v1/chats/${bot.chat}`
    await a.send(ana, bot.chat, "slow Still being written")
    for (const [method, where, body] of [["DELETE", at], ["PATCH", at, { title: "Mine" }], ["POST", "/v1/chats", { id: bot.chat, bot: bot.id }]] as const) assert.equal((await a.call(ana, method, where, body)).status, 409, method)
    assert.deepEqual([(await a.answered(ana, bot.chat)).text, (await a.answered(ana, bot.chat)).state], ["Still being written", "done"])
    // A session is always with one of the person's bots, and stays with it.
    const id = await a.chat(ana, bot.id)
    assert.equal((await a.call(ana, "POST", "/v1/chats", { id, bot: other.id })).status, 409)
    assert.equal((await a.call(ana, "POST", "/v1/chats", { id: randomUUID(), bot: "nobody" })).status, 404)
    const db = a.server.space(a.server.access(ana.person, ana.space))
    assert.throws(() => db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES ('x', ?, 'bot-chat', 1, '', 1, 1)").run(bot.id), /UNIQUE/)
  })

  test("a conversation uses its bot's model until it has one of its own, and again after", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana) as [Bot], id = randomUUID(), other = { account: "stand-in", model: "stand-in-2" }
    await a.ok(ana, "POST", "/v1/chats", { id, bot: bot.id })
    assert.match((await a.call(ana, "POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: "Hi" })).body.error, /model/)
    const f = a.follow(ana)
    await f.has("start")
    const uses = async (chat: string) => { await a.send(ana, chat, "say Hi"); return (await a.answered(ana, chat)).model.model }
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model })
    await until("the bot's change", () => f.state.bots[bot.id]?.model?.model === "stand-in")
    assert.deepEqual([await uses(id), await uses(bot.chat)], ["stand-in", "stand-in"])
    await a.ok(ana, "PATCH", `/v1/chats/${id}`, { model })
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model: other })
    assert.deepEqual([await uses(id), await uses(bot.chat)], ["stand-in", "stand-in-2"])
    await a.ok(ana, "PATCH", `/v1/chats/${id}`, { model: null })
    assert.equal(await uses(id), "stand-in-2")
  })
})
