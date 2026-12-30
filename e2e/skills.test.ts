import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots, type Bot } from "@fenir/protocol"
import { house } from "./house.ts"
import { provider } from "./provider.ts"

async function home(t: TestContext) {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const ana = await h.owner("Ana"), account = randomUUID()
  await ana.listen(t)
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [bot] = parseBots(await ana.ok("GET", "/v1/bots")) as [Bot]
  await ana.ok("PATCH", `/v1/bots/${bot.id}`, { model: { account, model: "large" } })
  const chat = randomUUID()
  await ana.ok("POST", "/v1/chats", { id: chat, bot: bot.id })
  const say = async (text: string, more: object = {}) => { await ana.say(chat, text, more); return ana.answered(chat) }
  const add = async (name: string, instructions: string) => (await ana.ok("POST", "/v1/skills", { id: randomUUID(), bots: [bot.id], name, description: `For ${name}`, instructions })).skill
  /** The last request, as the provider got it. */
  const got = () => JSON.stringify(p.asked.at(-1)!.body)
  return { p, h, ana, bot, chat, say, add, got }
}

test("a bot opens a skill it has, or gets the one that the person picked, and the person sees which", { tags: ["skill.use"] }, async (t) => {
  const { h, say, add, got } = await home(t), one = await add("trip-plan", "First ask for the dates."), two = await add("letters", "Sign with a full name.")
  const m = await say('use skill {"do":"open","name":"trip-plan"}')
  assert.match(m.text, /First ask for the dates/)
  assert.deepEqual(m.did, [{ kind: "skill", skill: one.id, name: "trip-plan", what: "used", version: null, undone: false }])
  await h.kill()
  await h.start()
  await say("Write to them", { skills: [two.id] })
  assert.match(got(), /First ask for the dates[^]*Write to them[^]*Sign with a full name/)
})

test("a skill that was changed or deleted is in no request any more, also after a restart, and the chat still shows what was said", { tags: ["skill.change"] }, async (t) => {
  const { h, ana, chat, say, add, got } = await home(t), s = await add("trip-plan", "First ask for the OLD dates.")
  await say("Plan it", { skills: [s.id] })
  assert.match(got(), /OLD dates/)
  await ana.ok("PUT", `/v1/skills/${s.id}`, { was: 1, name: s.name, description: s.description, instructions: "First ask for the NEW dates." })
  await say("Go on")
  assert.match(got(), /NEW dates/)
  assert.doesNotMatch(got(), /OLD dates/)
  await ana.ok("DELETE", `/v1/skills/${s.id}`)
  await h.kill()
  await h.start()
  await say("And now")
  assert.doesNotMatch(got(), /(OLD|NEW) dates|trip-plan/)
  assert.deepEqual((await ana.ok("GET", `/v1/chats/${chat}/messages`)).messages.filter((m: { from: string }) => m.from === "person").map((m: { text: string }) => m.text), ["Plan it", "Go on", "And now"])
})

test("a bot saves what the person asks it to, once by itself and once when they agree, and it can be taken back", { tags: ["skill.save"] }, async (t) => {
  const { h, ana, say, add, got } = await home(t), names = async () => (await ana.ok("GET", "/v1/skills")).skills.map((s: { name: string }) => s.name), save = (x: object) => say(`use skill ${JSON.stringify({ do: "save", quote: "Please save this", description: "How we travel", ...x, why: "Please save this" })}`)
  const [made] = (await save({ name: "trip-plan", text: "First ask for the dates." })).did!
  assert.ok(made?.kind === "skill")
  assert.deepEqual([made.what, made.version, await names()], ["made", 1, ["trip-plan"]])
  await h.kill()
  await h.start()
  await ana.ok("POST", `/v1/skills/${made.skill}/undo`, { version: 1 })
  assert.deepEqual(await names(), [])
  await say("And now")
  assert.doesNotMatch(got().replace(/use skill .*?}/g, ""), /First ask for the dates/)
  // One that the person wrote is theirs.
  await add("letters", "Sign with a full name.")
  await say('use skill {"do":"open","name":"letters"}')
  const [card] = (await save({ name: "letters", text: "Sign with initials." })).did!
  assert.ok(card?.kind === "skill-card")
  assert.deepEqual([card.answer, card.text], ["open", "Sign with initials."])
  assert.deepEqual((await ana.ok("POST", `/v1/skill-cards/${card.id}`, { answer: "done" })).card.version, 2)
})
