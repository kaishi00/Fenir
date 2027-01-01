// When a memory matters is worked out beside the chats, for what a person asked a bot to remember and for what is older than that.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import { EngineError, type AskRequest } from "@fenir/engine"
import type { Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app, type Device } from "./app.ts"
import { scopesIn } from "../src/reader/scope.ts"
import type { MemoryRow } from "../src/memory/rank.ts"

const text = (r: AskRequest | undefined) => { const m = r?.messages.at(-1); return m && "text" in m ? m.text : "" }
/** What a model says of all that it is shown with one of these words. */
const about = (...words: string[]) => (r: AskRequest) => JSON.stringify({ limits: text(r).split("\n").flatMap((l) => { const code = /^- \[(m-[^\]]+)\]/.exec(l)?.[1]; return code && words.some((w) => l.includes(w)) ? [{ code, matters: "Meals. What should I cook?", serious: true }] : [] }) })
const minute = 60_000

async function setup(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const clock = { ahead: 0 }, a = await app(t, { memory: true, readEveryMs: 20, now: () => Date.now() + clock.ahead, scopes: about("allergic"), ...o }), ana = a.person("Ana", "owner")
  const add = async (d: Device, bot: string, text: string) => a.ok(d, "POST", `/v1/bots/${bot}/memory`, { id: crypto.randomUUID(), text })
  const rows = (d: Device) => a.db(d).prepare("SELECT text, matters, serious FROM memories ORDER BY nr").all().map((r) => [r.text, r.matters, r.serious])
  const asks = (d: Device) => a.db(d).prepare("SELECT state FROM requests WHERE purpose = 'scope' ORDER BY rowid").all().map((r) => r.state)
  const say = async (d: Device, chat: string, text: string) => { await a.send(d, chat, text); return await a.answered(d, chat) as Extract<Message, { from: "model" }> }
  return { a, ana, clock, add, rows, asks, say }
}
const nuts = ["Is allergic to nuts", "Meals. What should I cook?", 1]

describe("when a memory matters", { tags: ["memory.limits"] }, () => {
  test("is asked right after the answer, once, also if the bot notices nothing by itself", async (t) => {
    const h = await setup(t), { a, ana } = h, bot = a.bot(ana, "Fern"), chat = await a.chat(ana, bot.id)
    a.ai.next.push({ name: "remember", input: { text: "Is allergic to nuts" } })
    await h.say(ana, chat, "Remember that")
    await until("it", () => h.rows(ana)[0]?.[1])
    a.ai.next.push({ name: "remember", input: { text: "Plays the cello" } })
    await h.say(ana, chat, "And the cello")
    await until("the other", () => h.rows(ana).length === 2 && h.rows(ana).every((r) => r[1] !== null))
    assert.deepEqual(h.rows(ana), [nuts, ["Plays the cello", "", 0]])
    assert.deepEqual(h.asks(ana), ["done", "done"])
    assert.doesNotMatch(text(a.ai.scoped[1]), /nuts/, "it was asked about that already")
    // Without search by meaning nobody can tell what a message is about, so it goes along.
    await h.say(ana, await a.chat(ana, bot.id), "What shall I cook?")
    assert.match(a.ai.notes.at(-1)!.join(), /allergic to nuts/)
  })
  test("is asked for what is written on the memory page and what was there before, and by nobody else", async (t) => {
    const h = await setup(t), { a, ana } = h, ben = a.person("Ben"), one = a.bot(ana, "Fern"), his = a.bot(ben, "Kiko")
    await h.add(ana, one.id, "Is allergic to nuts")
    await h.add(ben, his.id, "Is allergic to pollen")
    await until("both", () => [ana, ben].every((d) => h.rows(d).every((r) => r[1] !== null)))
    assert.deepEqual([h.rows(ana).length, h.rows(ben).length], [1, 1])
    for (const r of a.ai.scoped) assert.ok(!(text(r).includes("nuts") && text(r).includes("pollen")))
    await a.stop()
    await a.start()
    a.db(ana).prepare("UPDATE memories SET matters = NULL, serious = 0").run()
    await a.stop()
    await a.start()
    await until("the old one", () => h.rows(ana)[0]![1] !== null)
    assert.deepEqual(h.rows(ana), [nuts])
  })
  test("isn't saved if something was forgotten meanwhile, and is asked anew without that", async (t) => {
    const go = Promise.withResolvers<void>(), h = await setup(t, { scopes: async (r, n) => { if (n === 1) await go.promise; return about("allergic")(r) } }), { a, ana } = h, bot = a.bot(ana, "Fern")
    await h.add(ana, bot.id, "Is allergic to nuts")
    await until("the question", () => a.ai.scoped.length)
    const { memory } = await h.add(ana, bot.id, "Is allergic to bees")
    await a.ok(ana, "DELETE", `/v1/bots/${bot.id}/memory/${memory.id}`)
    go.resolve()
    await until("the second", () => h.rows(ana)[0]![1] !== null)
    assert.equal(a.ai.scoped.length, 2)
    assert.deepEqual(h.rows(ana), [nuts])
  })
  test("a bot that is deleted meanwhile leaves nothing, and its request ends", async (t) => {
    const go = Promise.withResolvers<void>(), h = await setup(t, { scopes: async (r) => { await go.promise; return about("allergic")(r) } }), { a, ana } = h, bot = a.bot(ana, "Fern")
    await h.add(ana, bot.id, "Is allergic to nuts")
    await until("the question", () => a.ai.scoped.length)
    await a.ok(ana, "DELETE", `/v1/bots/${bot.id}`, { name: "Fern" })
    go.resolve()
    await until("its end", () => h.asks(ana)[0] !== "sent")
    assert.deepEqual([h.rows(ana), a.db(ana).prepare("SELECT 1 FROM requests WHERE bot IS NOT NULL").all()], [[], []])
  })
  test("is asked again after ten minutes if the model refused, and after a day if nobody knows", async (t) => {
    const h = await setup(t, { scopes: (r, n) => { if (n === 1) throw new EngineError("refused", "No"); return n === 2 ? "I can't say" : about("allergic")(r) } }), { a, ana, clock } = h, bot = a.bot(ana, "Fern")
    await h.add(ana, bot.id, "Is allergic to nuts")
    await until("the refusal", () => h.asks(ana)[0] === "failed")
    await h.add(ana, bot.id, "Has a boat")
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(a.ai.scoped.length, 1)
    clock.ahead = 11 * minute
    await until("the second", () => h.asks(ana)[1] === "failed")
    clock.ahead += 60 * minute
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(a.ai.scoped.length, 2)
    clock.ahead += 24 * 60 * minute
    await until("the third", () => h.rows(ana)[0]![1] !== null)
    assert.deepEqual(h.rows(ana), [nuts, ["Has a boat", "", 0]])
  })
  test("the person sees at the answer how many restrictions had no room, and the bot is told", async (t) => {
    const h = await setup(t, { small: 2200 }), { a, ana } = h, bot = a.bot(ana, "Fern"), put = a.db(ana).prepare("INSERT INTO memories (id, bot, text, basis, created, matters, serious) VALUES (?, ?, ?, 'said', ?, 'Meals. What should I cook?', 1)")
    for (let i = 0; i < 40; i++) put.run(crypto.randomUUID(), bot.id, `Is dangerously allergic to substance number ${i + 1}, which was found in hospital`, i + 1)
    const m = await h.say(ana, await a.chat(ana, bot.id), "What shall I cook?"), d = m.did?.find((x) => x.kind === "left-out")
    assert.ok(d && d.count > 10 && d.count < 30, JSON.stringify(m.did))
    assert.match(a.ai.notes.at(-1)!.join(), new RegExp(`- ${d.count} more important restrictions of theirs don't fit here`))
    // A model with hardly any room gets none of them, and the person sees that too.
    const small = await a.chat(ana, bot.id)
    await a.ok(ana, "PATCH", `/v1/chats/${small}`, { model: { account: "stand-in", model: "stand-in-small" } })
    const s = await h.say(ana, small, "What shall I cook?"), all = s.did?.find((x) => x.kind === "left-out")
    assert.equal(all?.count, 40)
    assert.doesNotMatch(a.ai.notes.at(-1)!.join(), /allergic/)
  })
})

test("a limit is found however its code is written, and an answer that names nothing here counts for none", { tags: ["memory.limits"] }, () => {
  const id = "1a2b3c4d-0000-4000-8000-000000000000", all = [{ id }, { id: "5e6f7a8b-0000-4000-8000-000000000000" }] as MemoryRow[]
  const said = (code: string) => scopesIn(JSON.stringify({ limits: [{ code, matters: "food", serious: true }] }), all)
  for (const code of ["m-1a2b3c4d", "[m-1a2b3c4d]", "1a2b3c4d", "M-1A2B3C4D", id, `m-${id}`]) assert.deepEqual(said(code)?.map((x) => [x.matters, x.serious]), [["food", true], ["", false]], code)
  assert.equal(said("m-99999999"), undefined)
  assert.equal(said("the first"), undefined)
})
