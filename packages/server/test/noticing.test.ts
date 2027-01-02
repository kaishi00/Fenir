// What a person says in passing is remembered beside their chats, once, and only in their own words.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { EngineError, type AskRequest } from "@fenir/engine"
import { provider } from "../../../e2e/provider.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import { quotedWhole } from "../src/memory/quotes.ts"
import { open as openDb } from "../src/storage.ts"
import { spaceSteps } from "../src/tables.ts"
import { estimate } from "../src/tokens.ts"
import { app, type App, type Device } from "./app.ts"
import { noticing, summary, wishing } from "./standin.ts"

const minute = 60_000, hour = 60 * minute, mid = { account: "stand-in", model: "mid" }
const more = [{ id: "mid", name: "Mid", context: 16_000 }]
const text = (r: AskRequest | undefined) => { const m = r?.messages.at(-1); return m && "text" in m ? m.text : "" }
/** What the person said, as the model got it. */
const said = (r: AskRequest | undefined) => [...text(r).matchAll(/<person>\n([^]*?)\n<\/person>/g)].map((m) => m[1]!)

async function setup(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const clock = { ahead: 0 }, a = await app(t, { more, memory: true, noticing: true, readEveryMs: 20, now: () => Date.now() + clock.ahead, ...o })
  const ana = a.person("Ana", "owner"), [bot] = await a.bots(ana)
  await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: mid })
  return { a, ana, bot: bot!.id, clock, chat: await open(a, ana, bot!.id) }
}
/** A new session that uses its bot's model. */
async function open(a: App, d: Device, bot: string): Promise<string> { return (await a.ok(d, "POST", "/v1/chats", { id: randomUUID(), bot })).chat.id }
async function say(a: App, d: Device, chat: string, ...texts: string[]): Promise<void> { for (const x of texts) { await a.send(d, chat, x); await a.answered(d, chat) } }
const rows = (a: App, d: Device, sql: string) => a.db(d).prepare(sql).all().map((r) => ({ ...r })) as Record<string, any>[]
const remembered = async (a: App, d: Device, bot: string) => (await a.ok(d, "GET", `/v1/bots/${bot}/memory`)).memories as { text: string; basis: string; chat: string; message: string; applies: string | null; history: { text: string }[] }[]
const asked = (a: App, d: Device) => rows(a, d, "SELECT state, counted, chat FROM requests WHERE purpose = 'notice' ORDER BY rowid")
const unread = (a: App, d: Device) => rows(a, d, "SELECT m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE m.sender = 'person' AND m.created > c.noticed ORDER BY m.created").map((r) => r.text as string)
/** Long enough for the reader to have looked several times. */
const rest = () => new Promise((r) => setTimeout(r, 150))
/** Puts messages in as if they had been said, without an answer. */
function put(a: App, d: Device, chat: string, texts: string[], from = 1): void {
  for (const [i, x] of texts.entries()) a.db(d).prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, 0, ?, ?, 'person')").run(randomUUID(), chat, from + i, x)
}

describe("what a person says in passing", { tags: ["memory.notice"] }, () => {
  const kayak = () => noticing({ text: "Paddles a green kayak", quote: "my green kayak", stated: true })
  const five = ["say Hello", "say Nice weather", "say I took out my green kayak", "say It was windy", "say Bye"]

  test("five messages are enough: ten quiet minutes later it is remembered, and a new session the next day has it", async (t) => {
    const { a, ana, bot, chat, clock } = await setup(t, { notices: kayak })
    await say(a, ana, chat, ...five)
    clock.ahead = 9 * minute
    await rest()
    assert.equal(a.ai.noticed.length, 0, "the chat may go on")
    clock.ahead = 11 * minute
    await until("the memory", async () => (await remembered(a, ana, bot)).length)
    const [m] = await remembered(a, ana, bot), source = (await a.messages(ana, chat)).find((x) => x.text === five[2])!
    assert.deepEqual([m!.text, m!.basis, m!.chat, m!.message], ["Paddles a green kayak", "said", chat, source.id])
    assert.deepEqual(said(a.ai.noticed[0]), five)
    clock.ahead = 24 * hour
    await say(a, ana, await open(a, ana, bot), "say What color is my kayak?")
    assert.match(a.ai.notes.at(-1)!.join(), /Paddles a green kayak/)
    await rest()
    assert.equal(a.ai.noticed.filter((r) => said(r).includes(five[2]!)).length, 1, "each message is read once")
    assert.deepEqual(asked(a, ana)[0], { state: "done", counted: "final", chat })
    const parts = JSON.parse(a.db(ana).prepare("SELECT parts FROM requests WHERE purpose = 'notice' ORDER BY rowid").get()!.parts as string)
    assert.ok(parts.chat > 0 && parts.rules > parts.chat && !parts.summary, "the page of tokens says what it read, and what it was asked")
  })

  test("health counts like anything else, but not what will have passed or what nobody said", async (t) => {
    const { a, ana, bot, chat, clock } = await setup(t, { notices: () => noticing({ text: "Allergic to walnuts", quote: "I'm allergic to walnuts", stated: true }) })
    await say(a, ana, chat, "say I'm allergic to walnuts, so I skipped the cake")
    clock.ahead = 11 * minute
    await until("it", async () => (await remembered(a, ana, bot)).length)
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => [m.text, m.basis]), [["Allergic to walnuts", "said"]])
    const asked = text(a.ai.noticed[0])
    assert.doesNotMatch(asked, /only if they asked/)
    assert.match(asked, /whatever it is about, health included/)
    assert.match(asked, /a cold/)
    assert.match(asked, /diagnosis/)
  })

  test("what was due while the server was off is done when it starts", async (t) => {
    const { a, ana, bot, chat, clock } = await setup(t, { notices: kayak })
    await say(a, ana, chat, ...five)
    await a.stop()
    clock.ahead = 3 * 24 * hour
    await a.start()
    await until("the memory", async () => (await remembered(a, ana, bot)).length === 1)
  })

  test("another chat with that bot has it read at once, and nothing there waits for that", async (t) => {
    const go = Promise.withResolvers<string>(), { a, ana, bot, chat } = await setup(t, { notices: () => go.promise })
    await say(a, ana, chat, ...five)
    const next = await open(a, ana, bot)
    await until("the question", () => a.ai.noticed.length)
    await say(a, ana, next, "say What color is my kayak?") // the reading goes on until `go`, so an answer that waited for it would never come
    assert.match(a.ai.notes.at(-1)!.join(), /my green kayak/, "until it was read it is found among the old messages")
    go.resolve(kayak())
    await until("the memory", async () => (await remembered(a, ana, bot)).length)
    await say(a, ana, await open(a, ana, bot), "say And my kayak?")
    const notes = a.ai.notes.at(-1)!.join()
    assert.match(notes, /Paddles a green kayak/)
    assert.doesNotMatch(notes, /I took out my green kayak/, "what was read isn't looked through as well")
  })

  test("a chat isn't read while the person is being answered anywhere", async (t) => {
    const go = Promise.withResolvers<void>(), { a, ana, bot, chat, clock } = await setup(t, { between: () => go.promise } as object)
    await say(a, ana, chat, "say One")
    const other = (await a.bots(ana)).find((b) => b.id === bot)!.chat
    await a.send(ana, other, "slow This takes a while")
    clock.ahead = 11 * minute
    await rest()
    assert.equal(a.ai.noticed.length, 0)
    go.resolve()
    await until("the question", () => a.ai.noticed.length)
  })

  test("one that is still being answered when another is opened is read right after its answer", async (t) => {
    const go = Promise.withResolvers<void>(), { a, ana, bot, chat } = await setup(t, { between: () => go.promise } as object)
    await a.send(ana, chat, "slow This takes a while")
    await new Promise((r) => setTimeout(r, 5))
    await open(a, ana, bot)
    await rest()
    assert.equal(a.ai.noticed.length, 0)
    go.resolve()
    await until("the question", () => a.ai.noticed.length)
  })

  test("what was said before Fenir noticed anything isn't read", (t) => {
    const file = path.join(folder(t), "x.db"), db = openDb(file, spaceSteps.slice(0, spaceSteps.findIndex((s) => s.name === "noticing")))
    db.exec(`INSERT INTO bots (id, n, name, created) VALUES ('b', 1, 'Fenir', 1); INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES ('c', 'b', 'session', 2, '', 1, 1), ('d', 'b', 'session', 3, '', 1, 1);
      INSERT INTO messages (id, chat, n, created, text, sender) VALUES ('m', 'c', 4, 7, 'Hello', 'person'), ('o', 'c', 5, 9, 'Hi', 'model')`)
    db.close()
    const after = openDb(file, spaceSteps)
    t.after(() => after.close())
    assert.deepEqual(after.prepare("SELECT id, noticed FROM chats ORDER BY id").all().map((r) => [r.id, r.noticed]), [["c", 9], ["d", 0]])
  })

  test("ten short chats go into one request", async (t) => {
    const { a, ana, bot, clock } = await setup(t), chats = []
    for (let i = 0; i < 10; i++) chats.push(await open(a, ana, bot))
    for (const [i, c] of chats.entries()) put(a, ana, c, [`Chat ${i} says this`], i + 1)
    await a.stop()
    clock.ahead = hour
    await a.start()
    await until("the request", () => asked(a, ana).some((r) => r.state === "done"))
    assert.deepEqual(asked(a, ana), [{ state: "done", counted: "final", chat: null }])
    assert.equal(said(a.ai.noticed[0]).length, 10)
    assert.deepEqual(unread(a, ana), [])
  })

  test("a provider is told the same of each of these requests, whether it is about one chat or several", async (t) => {
    const { a, ana, bot, clock } = await setup(t), one = await open(a, ana, bot), two = await open(a, ana, bot)
    const read = async (n: number, chats: string[]) => {
      for (const c of chats) put(a, ana, c, [`Said in round ${n}`], n * 10 + chats.indexOf(c))
      await a.stop()
      clock.ahead += hour
      await a.start()
      await until("the request", () => asked(a, ana).filter((r) => r.state === "done").length === n)
    }
    await read(1, [one])
    await read(2, [one, two])
    assert.deepEqual(asked(a, ana).map((r) => r.chat), [one, null])
    const [first, second] = a.ai.noticed.map((r) => r.session)
    assert.ok(first && first === second)
  })

  test("more than fits is read in several requests of at most half the room, and a message too long for one in pieces", async (t) => {
    const { a, ana, chat } = await setup(t), all = Array.from({ length: 30 }, (_, i) => `Number ${i}. ${"some words ".repeat(150)}`.trim())
    all[7] = Array.from({ length: 9000 }, (_, i) => `w${i}`).join(" ")
    put(a, ana, chat, all)
    await a.stop()
    await a.start()
    await until("all of it", () => !unread(a, ana).length)
    assert.ok(a.ai.noticed.length > 3)
    for (const r of a.ai.noticed) assert.ok(estimate(r.system, text(r)) <= 6000)
    const heard = a.ai.noticed.flatMap(said)
    for (const [i, x] of all.entries()) if (i !== 7) assert.equal(heard.filter((h) => h === x).length, 1, `${i}`)
    assert.equal(new Set(heard.join(" ").match(/\bw\d+\b/g)).size >= 8990, true)
  })
})

describe("however much there is to remember", { tags: ["memory.notice"] }, () => {
  const fact = (x: string) => ({ text: `Owns ${x}`, quote: x, stated: true })
  /** What a model would find in what it got. */
  const all = (r: AskRequest) => said(r).join("\n").match(/boat number \d+ here/g) ?? []
  const boats = (from: number, n: number) => Array.from({ length: n }, (_, i) => `I have boat number ${from + i} here`)
  const names = (n: number) => boats(1, n).map((x) => `Owns ${x.slice(7)}`).sort()
  /** More than one page of them. */
  const owned = (a: App, d: Device) => rows(a, d, "SELECT text FROM memories").map((r) => r.text as string).sort()

  test("all that one answer names is kept", async (t) => {
    const { a, ana, chat } = await setup(t, { notices: (r) => noticing(...all(r).map(fact)) })
    put(a, ana, chat, [boats(1, 45).join(". ")])
    await a.stop()
    await a.start()
    await until("all of it", () => !unread(a, ana).length)
    assert.deepEqual(owned(a, ana), names(45))
    assert.doesNotMatch(text(a.ai.noticed[0]), /at most \d/i, "the model isn't told to leave any out")
  })

  test("every wish about how the bot talks is suggested", async (t) => {
    const lines = ["Use short words", "Write in lower case", "Skip the greeting", "Say when unsure", "Use meters"]
    const { a, ana, chat, clock } = await setup(t, { notices: () => wishing(...lines.map((line) => ({ line, quote: line }))) })
    await say(a, ana, chat, `say From now on: ${lines.join(". ")}.`)
    clock.ahead = 11 * minute
    await until("the suggestions", async () => (await a.answered(ana, chat)).did?.length)
    assert.deepEqual((await a.answered(ana, chat)).did!.map((d) => d.kind === "suggested" && d.line), lines)
  })

  test("an answer with no room for all is asked for in smaller parts, until nothing is left out", async (t) => {
    const { a, ana, chat } = await setup(t, { notices: (r) => { const found = noticing(...all(r).map(fact)); return all(r).length > 14 ? { cut: found.slice(0, 300) } : found } })
    put(a, ana, chat, [...boats(1, 20), boats(21, 20).join(". ")])
    await a.stop()
    await a.start()
    await until("all of it", () => !unread(a, ana).length)
    assert.deepEqual(owned(a, ana), names(40))
    assert.ok(a.ai.noticed.length < 30, `${a.ai.noticed.length} requests`)
  })

  test("short messages are read one by one if need be", async (t) => {
    const { a, ana, chat } = await setup(t, { notices: (r) => { const found = noticing(...all(r).map(fact)); return all(r).length > 1 ? { cut: found.slice(0, 50) } : found } })
    put(a, ana, chat, boats(1, 10))
    await a.stop()
    await a.start()
    await until("all of it", () => !unread(a, ana).length)
    assert.deepEqual(owned(a, ana), names(10))
  })

  test("what is written while it reads in smaller parts waits until the chat is quiet again", async (t) => {
    const late = "I have boat number 99 here", { a, ana, chat, clock } = await setup(t, { notices: (r, n) => {
      if (n === 2) put(a, ana, chat, [late], Date.now())
      return n === 1 ? { cut: "{" } : noticing(...all(r).map(fact))
    } })
    put(a, ana, chat, boats(1, 20))
    await a.stop()
    await a.start()
    await until("the others", () => unread(a, ana).length === 1)
    await rest()
    assert.deepEqual(unread(a, ana), [late])
    clock.ahead = 11 * minute
    await until("that one", () => !unread(a, ana).length)
    assert.equal(owned(a, ana).length, 21)
  })

  test("a summary with no room for what is remembered beside it is asked for alone, and that is read by itself", async (t) => {
    const { a, ana, chat, clock } = await setup(t, { reads: (r) => (text(r).includes('"remember"') ? { cut: summary().slice(0, 20) } : summary()), notices: (r) => noticing(...all(r).map(fact)) })
    for (let n = 1; n <= 5; n++) await say(a, ana, chat, `no count I have boat number ${n} here. ${"more words ".repeat(290)}`.trim())
    await until("the summary", () => rows(a, ana, "SELECT 1 FROM summaries").length)
    assert.equal(unread(a, ana).length, 5)
    clock.ahead = 11 * minute
    await until("the notice", () => !unread(a, ana).length)
    assert.deepEqual(owned(a, ana), names(5))
  })
})

describe("what counts as said", { tags: ["memory.notice"] }, () => {
  test("only the person's own words, and none that are secret", async (t) => {
    const found = [
      { text: "Has a boat", quote: "I have a boat", stated: true }, { text: "Likes the sea", quote: "I have a boat" }, { text: "Owns a car", quote: "I own a car", stated: true },
      { text: "Is told of a lighthouse", quote: "the lighthouse is open", stated: true }, { text: "password: hunter22", quote: "I have a boat", stated: true },
    ]
    const { a, ana, bot, chat, clock } = await setup(t, { notices: () => noticing(...found) })
    await say(a, ana, chat, "say Hello")
    a.db(ana).prepare("UPDATE messages SET text = 'By the way, the lighthouse is open.' WHERE sender = 'model'").run()
    await say(a, ana, chat, "I have a boat\npassword: hunter22")
    clock.ahead = 11 * minute
    await until("the memories", async () => (await remembered(a, ana, bot)).length === 2)
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => [m.text, m.basis]).sort(), [["Has a boat", "said"], ["Likes the sea", "noticed"]])
    assert.ok(!text(a.ai.noticed[0]).includes("hunter22"))
  })

  test("words count only whole, where they have spaces between them", () => {
    for (const [text, quote, is] of [["I like teams", "I like tea", false], ["I like teams, and I like tea.", "I like tea", true], ["Unhappy with it", "happy with it", false], ["お茶が好きです", "お茶が好き", true], ["コーヒー3杯まで", "3杯まで", true], ["It’s  “My” boat", "it's \"my\" boat", true]] as const) assert.equal(quotedWhole(text, quote), is, `${text}: ${quote}`)
  })

  test("a correction replaces what it names, and only with the words that say so", async (t) => {
    let code = ""
    const { a, ana, bot, chat, clock } = await setup(t, { notices: (r) => {
      code ||= /\[(m-[^\]]+)\] Lives in Boston/.exec(text(r))?.[1] ?? ""
      return noticing({ text: "Lives in Lyon", quote: "I moved to Lyon", stated: true, replaces: [code], change: "moved to Lyon" }, { text: "Lives in Rome", quote: "I moved to Lyon", stated: true, replaces: [code], change: "moved to Rome" })
    } })
    await a.ok(ana, "POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text: "Lives in Boston" })
    await say(a, ana, chat, "I moved to Lyon, away from Boston")
    clock.ahead = 11 * minute
    await until("the correction", async () => (await remembered(a, ana, bot))[0]?.text === "Lives in Lyon")
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => [m.text, m.history.map((h) => h.text)]), [["Lives in Lyon", ["Lives in Boston"]]])
  })
})

describe("a notice that doesn't come through", { tags: ["memory.notice"] }, () => {
  test("one that was refused is tried again after ten minutes and then an hour", async (t) => {
    const { a, ana, chat, clock } = await setup(t, { notices: () => { throw new EngineError("refused", "No.") } })
    await say(a, ana, chat, "say Something")
    for (const [ahead, n] of [[11 * minute, 1], [20 * minute, 1], [22 * minute, 2], [80 * minute, 2], [84 * minute, 3]] as const) {
      clock.ahead = ahead
      if (asked(a, ana).length < n) await until("a try", () => asked(a, ana).length === n)
      await rest()
      assert.equal(asked(a, ana).length, n, `after ${ahead / minute} minutes`)
    }
    assert.deepEqual(unread(a, ana), ["say Something"])
  })

  test("one that nobody knows the outcome of isn't repeated as it was: it waits for something new or a day, and then for something new", async (t) => {
    const { a, ana, chat, clock } = await setup(t, { notices: (_, n) => { if (n < 3) throw new EngineError("failed", "The connection broke."); return noticing() } })
    await say(a, ana, chat, "say One")
    clock.ahead = 11 * minute
    await until("the first", () => asked(a, ana).length === 1)
    clock.ahead = 23 * hour
    await rest()
    assert.equal(asked(a, ana).length, 1)
    clock.ahead = 25 * hour
    await until("the second", () => asked(a, ana).length === 2)
    clock.ahead = 100 * hour
    await rest()
    assert.equal(asked(a, ana).length, 2)
    await say(a, ana, chat, "say Two")
    clock.ahead = 200 * hour
    await until("the third", () => !unread(a, ana).length)
    assert.deepEqual(said(a.ai.noticed.at(-1)), ["say One", "say Two"])
  })

  test("answers that were cut short don't count as an unknown outcome: a quiet chat is tried again, later each time", async (t) => {
    let full = false
    const { a, ana, chat, clock } = await setup(t, { notices: () => (full ? noticing() : { cut: "{" }) })
    await say(a, ana, chat, `say ${"I like tea. ".repeat(60)}`, "say One", "say Two")
    clock.ahead = 11 * minute
    await until("it to give up for now", () => asked(a, ana).length > 1)
    await rest()
    const first = asked(a, ana).length
    full = true
    clock.ahead = 23 * hour
    await rest()
    assert.equal(asked(a, ana).length, first)
    clock.ahead = 6 * 24 * hour
    await until("all of it", () => !unread(a, ana).length)
  })

  test("a stop of the server in the middle loses nothing, doubles nothing and leaves every answer alone", async (t) => {
    let hold = true
    const { a, ana, bot, chat, clock } = await setup(t, { notices: () => (hold ? new Promise<string>(() => {}) : noticing({ text: "Has a boat", quote: "I have a boat", stated: true })) })
    await say(a, ana, chat, "say I have a boat")
    clock.ahead = 11 * minute
    await until("the question", () => a.ai.noticed.length)
    await a.stop()
    hold = false
    await a.start()
    const before = await a.messages(ana, chat)
    assert.deepEqual(before.map((m) => m.from === "model" && m.state), [false, "done"])
    assert.deepEqual(asked(a, ana).map((r) => r.state), ["lost"])
    clock.ahead = 36 * hour
    await until("the memory", async () => (await remembered(a, ana, bot)).length)
    await a.stop()
    await a.start()
    await rest()
    assert.equal((await remembered(a, ana, bot)).length, 1)
    assert.equal(asked(a, ana).length, 2)
  })

  test("an answer that isn't what was asked for marks nothing as read", async (t) => {
    const { a, ana, chat, clock } = await setup(t, { notices: () => "I'd rather not." })
    await say(a, ana, chat, "say One")
    clock.ahead = 11 * minute
    await until("its end", () => asked(a, ana)[0]?.state === "failed")
    assert.deepEqual(unread(a, ana), ["say One"])
  })

  test("a chat that is deleted meanwhile leaves nothing behind", async (t) => {
    const go = Promise.withResolvers<string>(), { a, ana, bot, chat, clock } = await setup(t, { notices: () => go.promise })
    await say(a, ana, chat, "say I have a boat")
    clock.ahead = 11 * minute
    await until("the question", () => a.ai.noticed.length)
    await a.ok(ana, "DELETE", `/v1/chats/${chat}`)
    go.resolve(noticing({ text: "Has a boat", quote: "I have a boat", stated: true }))
    await until("its end", () => asked(a, ana)[0]?.state !== "sent")
    assert.deepEqual(await remembered(a, ana, bot), [])
  })
})

describe("how the person wants to be talked to", { tags: ["memory.notice", "bot.personality"] }, () => {
  test("is suggested at the last answer of that chat, once, and isn't remembered as a fact", async (t) => {
    const { a, ana, bot, chat, clock } = await setup(t, { notices: () => wishing({ line: "Keep answers short", quote: "keep it short from now on" }, { line: "Use emoji", quote: "use emoji" }) }), f = a.follow(ana)
    await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { personality: "- You are calm" })
    await say(a, ana, chat, "say Please keep it short from now on", "say Thanks")
    clock.ahead = 11 * minute
    const last = async () => (await a.answered(ana, chat)).did ?? []
    await until("the suggestion", async () => (await last()).length)
    assert.deepEqual((await last()).map((d) => d.kind === "suggested" && [d.to, d.line, d.answer]), [["personality", "Keep answers short", "open"]])
    await until("the app to hear of it", () => f.state.messages[chat]?.some((m) => m.from === "model" && m.did?.length))
    await f.cut()
    assert.ok(text(a.ai.noticed[0]).includes("- You are calm"))
    assert.deepEqual(await remembered(a, ana, bot), [])
    await say(a, ana, chat, "say Again: keep it short from now on")
    clock.ahead = 30 * minute
    await until("the next", () => a.ai.noticed.length === 2 && !unread(a, ana).length)
    assert.deepEqual(await last(), [], "they have it already")
  })
})

describe("what was forgotten", { tags: ["memory.notice", "memory.forget"] }, () => {
  test("isn't noticed again, also when that was under way", async (t) => {
    const go = Promise.withResolvers<void>(), found = noticing({ text: "Has a red boat", quote: "I have a red boat", stated: true }, { text: "Has a dog", quote: "I have a dog", stated: true })
    const { a, ana, bot, chat, clock } = await setup(t, { notices: async () => { await go.promise; return found } })
    await say(a, ana, chat, "say I have a red boat. I have a dog.")
    const { memory } = await a.ok(ana, "POST", `/v1/bots/${bot}/memory`, { id: randomUUID(), text: "Has a red boat", message: (await a.messages(ana, chat))[0]!.id })
    clock.ahead = 11 * minute
    await until("the question", () => a.ai.noticed.length)
    await a.ok(ana, "DELETE", `/v1/bots/${bot}/memory/${memory.id}`)
    go.resolve()
    await until("a second one", () => a.ai.noticed.length === 2 && !unread(a, ana).length)
    assert.ok(!text(a.ai.noticed[1]).includes("red boat"), text(a.ai.noticed[1]))
    assert.ok((await remembered(a, ana, bot)).every((m) => m.text === "Has a dog"))
  })
})

describe("the person's own choice", { tags: ["memory.notice", "settings.live"] }, () => {
  const set = async (a: App, d: Device, on: boolean) => { for (const { id } of await a.bots(d)) await a.ok(d, "PATCH", `/v1/bots/${id}`, { notices: on }) }

  test("turned off, nothing is asked, what is under way saves nothing, and what was said meanwhile isn't read later", async (t) => {
    const go = Promise.withResolvers<string>(), { a, ana, bot, chat, clock } = await setup(t, { notices: (_, n) => (n === 1 ? go.promise : noticing()) })
    await a.ok(ana, "PUT", `/v1/bots/${bot}/follows`, { on: false }) // a choice of its own, which reads the chats too
    await say(a, ana, chat, "say I have a boat")
    clock.ahead = 11 * minute
    await until("the question", () => a.ai.noticed.length)
    await set(a, ana, false)
    go.resolve(noticing({ text: "Has a boat", quote: "I have a boat", stated: true }))
    await until("its end", () => asked(a, ana)[0]?.state === "done")
    assert.deepEqual(await remembered(a, ana, bot), [])
    await say(a, ana, chat, "say This is private")
    clock.ahead = 30 * hour
    await rest()
    assert.equal(a.ai.noticed.length, 1)
    await set(a, ana, true)
    await say(a, ana, chat, "say This isn't")
    clock.ahead = 40 * hour
    await until("the next", () => a.ai.noticed.length === 2)
    assert.deepEqual(said(a.ai.noticed[1]), ["say This isn't"])
    assert.ok(!text(a.ai.noticed[1]).includes("This is private"), "nor in the answer before it")
  })

  test("a model for it is used for both jobs from then on, and the chat's own once that is gone", async (t) => {
    const { a, ana, bot, chat, clock } = await setup(t, { reads: () => summary() }), other = { account: "stand-in", model: "stand-in-2" }
    assert.deepEqual(await a.ok(ana, "GET", "/v1/reader"), { model: null })
    assert.deepEqual(await a.ok(ana, "PUT", "/v1/reader", { model: other }), { model: other })
    assert.equal((await a.call(ana, "PUT", "/v1/reader", { model: { account: "stand-in", model: "none" } })).status, 409)
    assert.equal((await a.call(ana, "PUT", "/v1/reader", {})).status, 400)
    await say(a, ana, chat, "say One")
    clock.ahead = 11 * minute
    await until("the notice", () => a.ai.noticed.length)
    assert.equal(a.ai.noticed[0]!.model, "stand-in-2")
    for (let i = 0; i < 5; i++) await say(a, ana, chat, `no count ${"more words ".repeat(300)}`)
    await until("the summary", () => a.ai.read.length)
    assert.equal(a.ai.read[0]!.model, "stand-in-2")
    assert.deepEqual(await a.ok(ana, "PUT", "/v1/reader", { model: null }), { model: null })
    await say(a, ana, await open(a, ana, bot), "say Two")
    clock.ahead = 40 * minute
    await until("the next", () => a.ai.noticed.at(-1)!.model === "mid")
  })
})

test("another model for it has nothing to wait for when the first one failed", { tags: ["memory.notice", "settings.live"] }, async (t) => {
  const { a, ana, chat, clock } = await setup(t, { notices: (r) => { if (r.model === "mid") throw new EngineError("failed", "The connection broke."); return noticing() } })
  await say(a, ana, chat, "say One")
  clock.ahead = 11 * minute
  await until("the first", () => asked(a, ana)[0]?.state === "failed")
  await rest()
  await a.ok(ana, "PUT", "/v1/reader", { model: { account: "stand-in", model: "stand-in-2" } })
  await until("the second", () => !unread(a, ana).length)
  assert.equal(a.ai.noticed.length, 2)
})

test("a chat has nothing to wait for either when the account of the model that failed is gone", { tags: ["memory.notice", "settings.live"] }, async (t) => {
  const { a, ana, chat, clock } = await setup(t), p = await provider(), id = randomUUID()
  p.models = [{ id: "tiny", max_input_tokens: 60_000 }]
  await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", name: "Home", address: p.address })
  await a.ok(ana, "PUT", "/v1/reader", { model: { account: id, model: "tiny" } })
  await p.close() // so it fails
  await say(a, ana, chat, "say One")
  clock.ahead = 11 * minute
  await until("the first", () => asked(a, ana)[0]?.state === "failed")
  await rest()
  assert.equal(unread(a, ana).length, 1)
  await a.ok(ana, "DELETE", `/v1/accounts/${id}`)
  await until("the second", () => !unread(a, ana).length)
  assert.deepEqual(a.ai.noticed.map((r) => r.model), ["mid"])
})

test("a small model gets no more of how the bot talks than it has room for", { tags: ["memory.notice"] }, async (t) => {
  const { a, ana, bot, chat, clock } = await setup(t, { small: 3000 })
  await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { model: { account: "stand-in", model: "stand-in-small" }, personality: "Be kind. ".repeat(270).trim() })
  put(a, ana, chat, ["I have a boat"], Date.now())
  await a.stop()
  clock.ahead = 11 * minute
  await a.start()
  await until("the notice", () => !unread(a, ana).length)
  const [r] = a.ai.noticed
  assert.ok(estimate(r!.system, text(r)) < 2000, `${estimate(r!.system, text(r))}`)
})

describe("a summary that is due", { tags: ["memory.notice", "chat.long"] }, () => {
  const long = (n: number) => `no count Message ${n}: I like tea number ${n}. ${"more words ".repeat(290)}`.trim()
  test("notices what it covers in the same request, and leaves the rest for later", async (t) => {
    const reads = () => JSON.stringify({ ...JSON.parse(summary()), remember: [1, 5].map((n) => ({ text: `Likes tea number ${n}`, quote: `I like tea number ${n}.`, stated: true })) })
    const { a, ana, bot, chat } = await setup(t, { reads })
    for (let n = 1; n <= 5; n++) await say(a, ana, chat, long(n))
    await until("the memory", async () => (await remembered(a, ana, bot)).length)
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => m.text), ["Likes tea number 1"], "the fifth stays for later")
    assert.equal(a.ai.noticed.length, 0)
    const { upto } = rows(a, ana, "SELECT upto FROM summaries")[0]!, left = (await a.messages(ana, chat)).filter((m) => m.from === "person" && m.created > upto).map((m) => m.text)
    assert.deepEqual(unread(a, ana), left)
  })

  test("after one that said nothing about it, the next leaves all of it for later too, and nothing is skipped", async (t) => {
    const { a, ana, chat, clock } = await setup(t, { reads: (_, n) => (n === 1 ? summary() : JSON.stringify({ ...JSON.parse(summary()), remember: [] })) })
    for (let n = 1; n <= 12; n++) await say(a, ana, chat, long(n))
    await until("two summaries", () => rows(a, ana, "SELECT 1 FROM summaries").length > 1)
    assert.ok(!text(a.ai.read[1]).includes('"remember"'))
    assert.equal(unread(a, ana).length, 12)
    clock.ahead = 11 * minute
    await until("the notice", () => !unread(a, ana).length)
    assert.equal(new Set(a.ai.noticed.flatMap(said)).size, 12)
  })

  test("is told which messages were read for it already", async (t) => {
    const { a, ana, chat } = await setup(t)
    await say(a, ana, chat, "say Read before")
    a.db(ana).prepare("UPDATE chats SET noticed = (SELECT max(created) FROM messages WHERE chat = chats.id) WHERE id = ?").run(chat)
    for (let n = 1; n <= 5; n++) await say(a, ana, chat, long(n))
    await until("the summary", () => a.ai.read.length)
    assert.ok(text(a.ai.read[0]).includes('begins with "no count Message 1: I like tea number 1.'))
    const asks = a.ai.read[0]!.messages.at(-1)!
    assert.ok(asks.from === "person" && asks.fenir, "it is asked behind what the person wrote, and isn't their word")
  })

  test("a message that is read in pieces is noticed in its first piece as well, and no piece has a secret", async (t) => {
    const reads = (_: unknown, n: number) => JSON.stringify({ ...JSON.parse(summary()), remember: n === 1 ? [{ text: "Has a boat", quote: "I have a boat", stated: true }] : [] })
    const { a, ana, bot, chat } = await setup(t, { reads })
    await a.ok(ana, "PUT", "/v1/reader", { model: { account: "stand-in", model: "mid" } })
    await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { model: { account: "stand-in", model: "stand-in-2" } })
    await say(a, ana, chat, `I have a boat\npassword: hunter22\n${"some words ".repeat(5000)}`)
    for (let n = 1; n <= 9; n++) await say(a, ana, chat, long(n))
    await until("the memory", async () => (await remembered(a, ana, bot)).length)
    await until("the summary", () => rows(a, ana, "SELECT 1 FROM summaries").length)
    assert.ok(a.ai.read.length > 1)
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => m.text), ["Has a boat"])
    for (const r of a.ai.read) assert.ok(!text(r).includes("hunter22"))
  })

  test("what begins a message that is read in pieces isn't skipped when its first piece had no room for that", async (t) => {
    const nothing = JSON.stringify({ ...JSON.parse(summary()), remember: [] })
    const { a, ana, bot, chat, clock } = await setup(t, { reads: (_, n) => (n === 1 ? { cut: "{" } : nothing), notices: (r) => noticing(...(text(r).includes("I have a boat") ? [{ text: "Has a boat", quote: "I have a boat", stated: true }] : [])) })
    await a.ok(ana, "PUT", "/v1/reader", { model: { account: "stand-in", model: "mid" } })
    await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { model: { account: "stand-in", model: "stand-in-2" } })
    await say(a, ana, chat, `I have a boat\n${"some words ".repeat(5000)}`)
    for (let n = 1; n <= 9; n++) await say(a, ana, chat, long(n))
    await until("the summary", () => rows(a, ana, "SELECT 1 FROM summaries").length)
    clock.ahead = 11 * minute
    await until("all of it", () => !unread(a, ana).length)
    assert.deepEqual((await remembered(a, ana, bot)).map((m) => m.text), ["Has a boat"])
  })

  test("doesn't notice when that is off, or when it was all read", async (t) => {
    const { a, ana, chat, clock } = await setup(t)
    a.db(ana).prepare("UPDATE bots SET notices = 0, follows = 0").run()
    for (let n = 1; n <= 5; n++) await say(a, ana, chat, long(n))
    await until("the summary", () => rows(a, ana, "SELECT 1 FROM summaries").length)
    assert.ok(!text(a.ai.read[0]).includes('"remember"'))
    clock.ahead = hour
    await rest()
    assert.equal(a.ai.noticed.length, 0)
  })

  test("one that says nothing about it still counts as a summary, and those messages are read by themselves", async (t) => {
    const { a, ana, chat, clock } = await setup(t)
    for (let n = 1; n <= 5; n++) await say(a, ana, chat, long(n))
    await until("the summary", () => rows(a, ana, "SELECT 1 FROM summaries").length)
    assert.ok(text(a.ai.read[0]).includes('"remember"'))
    assert.equal(unread(a, ana).length, 5)
    clock.ahead = 11 * minute
    await until("the notice", () => !unread(a, ana).length)
  })
})

test("two people's chats are read at once, and neither's words are in the other's request or memory", { tags: ["memory.notice", "household.isolation"] }, async (t) => {
  const go = Promise.withResolvers<void>(), { a, ana, bot, chat, clock } = await setup(t, { notices: async (r) => { await go.promise; return noticing({ text: "Has a red boat", quote: "red boat", stated: true }, { text: "Has a blue boat", quote: "blue boat", stated: true }) } })
  const ben = a.person("Ben"), [his] = await a.bots(ben)
  await a.ok(ben, "PATCH", `/v1/bots/${his!.id}`, { model: mid })
  await Promise.all([say(a, ana, chat, "say My red boat"), say(a, ben, his!.chat, "say My blue boat")])
  clock.ahead = 11 * minute
  await until("both", () => a.ai.noticed.length === 2)
  go.resolve()
  await until("the memories", async () => (await remembered(a, ana, bot)).length && (await remembered(a, ben, his!.id)).length)
  assert.deepEqual([await remembered(a, ana, bot), await remembered(a, ben, his!.id)].map((all) => all.map((m) => m.text)), [["Has a red boat"], ["Has a blue boat"]])
  for (const r of a.ai.noticed) assert.ok(text(r).includes("red boat") !== text(r).includes("blue boat"))
})

test("a shared model that stops being shared ends what is being read with it, and saves nothing", { tags: ["memory.notice", "models.shared"] }, async (t) => {
  const p = await provider(), { a, ana, clock } = await setup(t), ben = a.person("Ben"), [his] = await a.bots(ben), account = randomUUID(), go = Promise.withResolvers<string>()
  t.after(() => p.close())
  p.sums = () => go.promise
  await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  await a.ok(ana, "PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
  await a.ok(ben, "PATCH", `/v1/bots/${his!.id}`, { model: { account, model: "large" } })
  await say(a, ben, his!.chat, "I have a boat")
  clock.ahead = 11 * minute
  await until("the question", () => p.read.length)
  await a.ok(ana, "PUT", `/v1/accounts/${account}/share`, { on: false })
  await until("its end", () => asked(a, ben)[0]?.state === "failed")
  go.resolve(noticing({ text: "Has a boat", quote: "I have a boat", stated: true }))
  await rest()
  assert.deepEqual([await remembered(a, ben, his!.id), unread(a, ben)], [[], ["I have a boat"]])
})

for (const [follows, most] of [[false, 100_000], [true, 160_000]] as const) test(`100 short chats in a day take fewer than ${most} tokens to read${follows ? ", also for what it follows up on" : ""}`, { tags: ["memory.notice"] }, async (t) => {
  const { a, ana, bot, clock } = await setup(t)
  await a.ok(ana, "PUT", `/v1/bots/${bot}/follows`, { on: follows })
  for (let i = 0; i < 100; i++) await say(a, ana, await open(a, ana, bot), `say Question ${i}, which is a short one`)
  clock.ahead = hour
  await until("all of them", () => !unread(a, ana).length)
  assert.ok(a.ai.noticed.reduce((n, r) => n + estimate(r.system, text(r)) + 20, 0) < most)
})
