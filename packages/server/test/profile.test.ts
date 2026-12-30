// What a person wrote about themselves, and what a bot can only suggest.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import { most, type Bot, type Did } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { withLine } from "../src/profile.ts"
import { app, model, type App, type Device } from "./app.ts"

type Suggested = Extract<Did, { kind: "suggested" }>
type Wish = { to: string; line: string; replaces?: string }
const profile = async (a: App, d: Device): Promise<string> => (await a.ok(d, "GET", "/v1/profile")).text
async function setup(t: TestContext) {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), [fenir] = await a.bots(ana) as [Bot]
  await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { model })
  /** Has the bot suggest something, and gives the card and what the model heard. */
  async function suggest(chat: string, wish: Wish): Promise<{ card: Suggested | undefined; heard: string }> {
    await a.send(ana, chat, `use suggest_change 1 ${JSON.stringify(wish)}`)
    const m = await a.answered(ana, chat)
    return { card: m.did?.[0] as Suggested | undefined, heard: m.text }
  }
  const answer = (id: string, body: object) => a.ok(ana, "POST", `/v1/suggestions/${id}`, body)
  const systems = async (chat: string) => { await a.send(ana, chat, "say Hi"); await a.answered(ana, chat); return a.ai.asked.at(-1)!.system }
  return { a, ana, fenir, suggest, answer, systems }
}

describe("a person's profile", { tags: ["profile.everywhere"] }, () => {
  test("every bot of theirs gets it with the next message, and nobody else's", async (t) => {
    const { a, ana, fenir, systems } = await setup(t), kiko = a.bot(ana, "Kiko"), ben = a.person("Ben"), theirs = await a.chat(ben), f = a.follow(ana)
    await f.has("start")
    assert.ok(!(await systems(kiko.chat)).includes("about themselves, for all"))
    await a.ok(ana, "PUT", "/v1/profile", { text: " I live in Lyon.\r\nI teach. " })
    assert.equal(await profile(a, ana), "I live in Lyon.\nI teach.")
    for (const chat of [fenir.chat, kiko.chat, await a.chat(ana, kiko.id)]) assert.ok((await systems(chat)).endsWith("\n\n# What they wrote about themselves, for all their bots\n\nI live in Lyon.\nI teach."))
    await a.send(ben, theirs, "say Hi")
    await a.answered(ben, theirs)
    assert.ok(!a.ai.asked.at(-1)!.system.includes("Lyon"))
    await until("the other devices hear of it", () => f.got.some((u) => u.kind === "changed" && u.what === "profile"))
    await f.cut()
    // An app that was away hears of it when it is back.
    const back = a.follow(ana, { after: f.place! })
    await until("it", () => back.got.some((u) => u.kind === "changed" && u.what === "profile"))
    await back.cut()
  })

  test("it has a limit, keeps older versions, and doesn't overwrite another device's change", async (t) => {
    const { a, ana } = await setup(t), put = (body: object) => a.call(ana, "PUT", "/v1/profile", body)
    assert.deepEqual([(await put({ text: "x".repeat(most.profile + 1) })).status, (await put({})).status], [409, 400])
    assert.deepEqual([(await put({ text: "I teach.\npassword: letmein" })).status, await profile(a, ana)], [409, ""])
    await put({ text: "One", was: "" })
    assert.equal((await put({ text: "Two", was: "" })).status, 409)
    await put({ text: "Two", was: "One" })
    await put({ text: "", was: "Two" })
    assert.deepEqual((await a.ok(ana, "GET", "/v1/profile/versions")).versions.map((v: { text: string }) => v.text), ["Two", "One"])
  })
})

describe("what a bot suggests", { tags: ["bot.personality", "profile.everywhere"] }, () => {
  test("it is a card, and reaches no bot until the person agrees", async (t) => {
    const { a, ana, fenir, suggest, answer, systems } = await setup(t), kiko = a.bot(ana, "Kiko"), f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    const one = await suggest(fenir.chat, { to: "personality", line: "- Keep  answers short." }), two = await suggest(fenir.chat, { to: "profile", line: "I'm allergic to walnuts." })
    assert.deepEqual(one.card, { kind: "suggested", id: one.card!.id, to: "personality", line: "Keep answers short.", replaces: null, answer: "open" })
    assert.match(one.heard, /once they agree/)
    for (const chat of [fenir.chat, kiko.chat, await a.chat(ana, fenir.id)]) assert.ok(!/walnuts|Keep answers short/.test(await systems(chat)))
    assert.equal((await answer(one.card!.id, { add: true })).suggestion.answer, "added")
    assert.equal((await answer(two.card!.id, { add: true, line: "I can't eat walnuts." })).text, "I can't eat walnuts.")
    assert.deepEqual([(await systems(fenir.chat)).split("\n- Keep answers short.\n").length, (await systems(kiko.chat)).includes("Keep answers short")], [2, false])
    assert.ok((await systems(kiko.chat)).endsWith("I can't eat walnuts."))
    // Every device shows how each was answered.
    await until("the cards", () => f.state.messages[fenir.chat]!.flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).every((d) => (d as Suggested).answer === "added"))
    await f.cut()
  })

  test("a second answer gets the first, and a no stays a no", async (t) => {
    const { a, ana, fenir, suggest, answer } = await setup(t), { card } = await suggest(fenir.chat, { to: "profile", line: "I like tea." })
    const all = await Promise.all([1, 2, 3].map(() => answer(card!.id, { add: true })))
    assert.deepEqual([await profile(a, ana), all.map((x) => x.suggestion.answer)], ["I like tea.", ["added", "added", "added"]])
    assert.equal((await answer(card!.id, { add: false })).suggestion.answer, "added")
    const no = (await suggest(fenir.chat, { to: "profile", line: "I like coffee." })).card!
    assert.match((await suggest(fenir.chat, { to: "profile", line: "I like coffee." })).heard, /hasn't answered/)
    await answer(no.id, { add: false })
    assert.equal((await answer(no.id, { add: true })).suggestion.answer, "declined")
    const again = await suggest(fenir.chat, { to: "profile", line: "I like coffee." })
    assert.deepEqual([again.card, await profile(a, ana)], [undefined, "I like tea."])
    assert.match(again.heard, /doesn't want it/)
  })

  test("one that the server never got to show doesn't stand in the way of asking", async (t) => {
    const { a, ana, fenir, suggest } = await setup(t), { card } = await suggest(fenir.chat, { to: "profile", line: "I like tea." })
    a.db(ana).exec("UPDATE messages SET did = NULL") // as if it stopped in between
    assert.notEqual((await suggest(fenir.chat, { to: "profile", line: "I like tea." })).card!.id, card!.id)
  })

  test("it goes into the text as it is by then, and says so when what it replaces is gone", async (t) => {
    const { a, ana, fenir, suggest, answer } = await setup(t), put = (text: string) => a.ok(ana, "PUT", "/v1/profile", { text })
    await put("- I live in Lyon.\n- I teach.")
    const move = (await suggest(fenir.chat, { to: "profile", line: "I live in Boston.", replaces: "i live" })).card
    assert.equal(move, undefined, "only a line that is there")
    const card = (await suggest(fenir.chat, { to: "profile", line: "I live in Boston.", replaces: "- I live in Lyon." })).card!
    assert.equal(card.replaces, "I live in Lyon.")
    await put("- I teach maths.\n- I live in Lyon.\n- I run.") // on another device
    const other = (await suggest(fenir.chat, { to: "profile", line: "I have a dog.", replaces: "I run." })).card!
    assert.equal((await answer(card.id, { add: true })).text, "- I teach maths.\n- I live in Boston.\n- I run.")
    await put("- I teach maths.")
    const missing = await answer(other.id, { add: true })
    assert.deepEqual([missing.missing, missing.suggestion.answer, missing.text], [true, "open", "- I teach maths."])
    assert.equal((await answer(other.id, { add: true, anew: true })).text, "- I teach maths.\n- I have a dog.")
  })

  test("without room it stays open, and a password never becomes a card", async (t) => {
    const { a, ana, fenir, suggest, answer } = await setup(t)
    await a.ok(ana, "PUT", "/v1/profile", { text: "x".repeat(most.profile) })
    const { card } = await suggest(fenir.chat, { to: "profile", line: "I like tea." })
    assert.equal((await a.call(ana, "POST", `/v1/suggestions/${card!.id}`, { add: true })).status, 409)
    await a.ok(ana, "PUT", "/v1/profile", { text: "" })
    assert.equal((await answer(card!.id, { add: true })).text, "I like tea.")
    for (const wish of [{ to: "profile", line: "The password: letmein1" }, { to: "elsewhere", line: "Hi" }, { to: "profile", line: " - " }, { to: "profile", line: "x".repeat(301) }]) assert.equal((await suggest(fenir.chat, wish)).card, undefined)
    // Nor does one that the person writes into the card.
    const short = (await suggest(fenir.chat, { to: "personality", line: "Keep it short." })).card!
    assert.equal((await a.call(ana, "POST", `/v1/suggestions/${short.id}`, { add: true, line: "The password: letmein1" })).status, 409)
    assert.doesNotMatch((await a.bots(ana)).find((b) => b.id === fenir.id)!.personality, /letmein/)
    assert.equal((await answer(short.id, { add: true })).suggestion.answer, "added")
  })
})

test("a line goes in once, in the manner of the others", () => {
  assert.equal(withLine("", "A", null), "A")
  assert.equal(withLine("A", "- A", null), "A")
  assert.equal(withLine("Hello.\n\n- A", "B", null), "Hello.\n\n- A\n- B")
  assert.equal(withLine("- A\n- B\n- C", "D", "B"), "- A\n- D\n- C")
  assert.equal(withLine("- A\n- B\n- C", "C", "B"), "- A\n- C")
  assert.equal(withLine("- A", "D", "B"), undefined)
})
