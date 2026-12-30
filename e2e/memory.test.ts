import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots, type Bot } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { house, type Client } from "./house.ts"
import { provider } from "./provider.ts"

test("what a bot remembers is there after a restart, gives way to what is new, and stays with that bot", { tags: ["memory.correct", "memory.own-bot"] }, async (t) => {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), account = randomUUID(), { person } = await ana.ok("GET", "/v1/me")
  await h.bot(person, "Fern")
  await Promise.all([ana.listen(t), ben.listen(t)])
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  await ana.ok("PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
  const [[one, two], [bens]] = await Promise.all([ana, ben].map(async (c) => {
    const bots = parseBots(await c.ok("GET", "/v1/bots"))
    for (const b of bots) await c.ok("PATCH", `/v1/bots/${b.id}`, { model: { account, model: "large" } })
    return bots
  })) as [Bot[], Bot[]]
  const open = async (c: Client, bot: string) => { const id = randomUUID(); await c.ok("POST", "/v1/chats", { id, bot }); return id }
  const say = async (c: Client, chat: string, text: string) => { await c.say(chat, text); return c.answered(chat) }
  /** The last request, as the provider got it. */
  const got = () => JSON.stringify(p.asked.at(-1)!.body.messages)

  const first = await open(ana, one!.id)
  const city = /\[(m-[^\]]+)\]/.exec((await say(ana, first, 'use remember {"text":"Lives in Boston","quote":"Lives in Boston"}')).text)![1]!
  await say(ana, first, "use remember Grew up in Boston")
  assert.deepEqual((await ana.answered(first)).did?.map((d) => d.kind === "remembered" && d.text), ["Grew up in Boston"])
  await h.kill()
  await h.start()

  const second = await open(ana, one!.id)
  await say(ana, second, "What to do in Boston?")
  assert.match(got(), /Lives in Boston.*Grew up in Boston|Grew up in Boston.*Lives in Boston/)
  for (const [c, bot] of [[ana, two!], [ben, bens!]] as const) {
    const chat = await open(c, bot.id)
    await say(c, chat, "What to do in Boston?")
    assert.doesNotMatch(got(), /Lives in|Grew up/)
    assert.match((await say(c, chat, 'use search_memory {"words":"Boston"}')).text, /Nothing about this/)
  }

  assert.match((await say(ana, second, `use remember ${JSON.stringify({ text: "Lives in Lyon", replaces: [city], change: "Lives in Lyon" })}`)).text, /Saved/)
  // The chat that has the old one hears of it, and a new one gets only what holds now.
  await say(ana, first, "Good morning")
  assert.match(got(), /Lives in Lyon[^\n]*Replaces/)
  await say(ana, await open(ana, one!.id), "Which places did someone grow up or live in: Boston, Lyon?")
  assert.match(got(), /Lives in Lyon/)
  assert.match(got(), /Grew up in Boston/)
  assert.doesNotMatch(got(), /\] Lives in Boston/)
})

test("what is forgotten never reaches the provider again, also after a restart, and is still in the chat", { tags: ["memory.forget"] }, async (t) => {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const ana = await h.owner("Ana"), account = randomUUID()
  await ana.listen(t)
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [bot] = parseBots(await ana.ok("GET", "/v1/bots")) as [Bot]
  await ana.ok("PATCH", `/v1/bots/${bot.id}`, { model: { account, model: "large" } })
  const open = async () => { const id = randomUUID(); await ana.ok("POST", "/v1/chats", { id, bot: bot.id }); return id }
  const say = async (chat: string, text: string) => { await ana.say(chat, text); return ana.answered(chat) }
  const [one, two] = [await open(), await open()]
  await say(one, "I'm allergic to walnuts")
  await say(one, 'use remember {"text":"Allergic to walnuts","quote":"allergic to walnuts"}')
  await say(two, "Can someone allergic have pesto with walnuts?")
  const [memory] = (await ana.ok("GET", `/v1/bots/${bot.id}/memory`)).memories
  await ana.ok("DELETE", `/v1/bots/${bot.id}/memory/${memory.id}`)
  await h.kill()
  await h.start()

  const before = p.asked.length
  for (const chat of [one, two, await open()]) {
    await say(chat, "What am I allergic to?")
    await say(chat, 'use search_memory {"words":"allergic nuts"}')
  }
  assert.ok(p.asked.length >= before + 6)
  assert.doesNotMatch(JSON.stringify(p.asked.slice(before).map((r) => r.body)), /walnut/i)
  assert.equal((await ana.ok("GET", `/v1/chats/${one}/messages`)).messages[0].text, "I'm allergic to walnuts")
})

test("what a person says in passing is there in their next chats, without asking for it, also after the server was killed meanwhile", { tags: ["memory.notice"] }, async (t) => {
  const p = await provider(), h = await house(t), go = Promise.withResolvers<void>()
  t.after(() => p.close())
  const ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), account = randomUUID()
  await Promise.all([ana.listen(t), ben.listen(t)])
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  await ana.ok("PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
  let held = 0
  p.sums = async (asks) => {
    if (!held++) await go.promise
    return JSON.stringify({ remember: ["green", "yellow"].filter((c) => asks.includes(`my ${c} kayak`)).map((c) => ({ text: `Paddles a ${c} kayak`, quote: `my ${c} kayak`, stated: true })) })
  }
  const bots = new Map<Client, string>(), open = async (c: Client) => { const id = randomUUID(); await c.ok("POST", "/v1/chats", { id, bot: bots.get(c)! }); return id }
  const say = async (c: Client, chat: string, text: string) => { await c.say(chat, text); return c.answered(chat) }
  const remembered = async (c: Client): Promise<string[]> => (await c.ok("GET", `/v1/bots/${bots.get(c)}/memory`)).memories.map((m: { text: string }) => m.text)
  for (const c of [ana, ben]) {
    bots.set(c, parseBots(await c.ok("GET", "/v1/bots"))[0]!.id)
    await c.ok("PATCH", `/v1/bots/${bots.get(c)}`, { model: { account, model: "large" } })
  }
  await say(ana, await open(ana), "I took out my green kayak")
  const second = await open(ana)
  await until("the reader's question", () => p.read.length)
  await say(ana, second, "This is answered while that is read")
  await h.kill()
  go.resolve()
  await h.start()
  await say(ben, await open(ben), "I took out my yellow kayak")
  await open(ben)
  await open(ana)
  await until("both memories", async () => (await remembered(ana)).length && (await remembered(ben)).length)
  assert.deepEqual([await remembered(ana), await remembered(ben)], [["Paddles a green kayak"], ["Paddles a yellow kayak"]])
  await say(ana, await open(ana), "What color is my kayak?")
  assert.match(JSON.stringify(p.asked.at(-1)!.body.messages), /Paddles a green kayak/)
  assert.doesNotMatch(JSON.stringify(p.asked.at(-1)!.body), /yellow/)
  for (const r of p.read) assert.ok(!(r.text.includes("green kayak") && r.text.includes("yellow kayak")))
})
