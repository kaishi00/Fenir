// What is forgotten doesn't come back: not from the message that said it, not
// from an answer, a tool or the index, and not after a restart. The word that
// stands for it is looked for in every later request, not only in the answers.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { parseMemory, type Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { openMemory } from "../src/memory/store.ts"
import { openChats } from "../src/chats.ts"
import { inUse, waiting } from "../src/reader/summaries.ts"
import { transaction } from "../src/storage.ts"
import type { Tool } from "../src/answers.ts"
import { shorten } from "../src/shorter.ts"
import { app } from "./app.ts"
import { summary } from "./standin.ts"

type Answer = Extract<Message, { from: "model" }>
const fact = "I'm allergic to walnuts"

async function home(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  let time = 0
  const a = await app(t, { memory: true, now: () => Date.now() + time, ...o }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), at = `/v1/bots/${bot.id}`
  const say = async (chat: string, text: string): Promise<Answer> => { await a.send(ana, chat, text); return a.answered(ana, chat) }
  const uses = async (chat: string, name: string, input: object, text = "Go on"): Promise<Answer> => { a.ai.next.push({ name, input }); return say(chat, text) }
  const add = async (text: string, message?: string) => parseMemory((await a.ok(ana, "POST", `${at}/memory`, { id: randomUUID(), text, ...(message ? { message } : {}) })).memory)
  const forget = (memory: string, body?: object): Promise<{ forget: string; until: number | null }> => a.ok(ana, "DELETE", `${at}/memory/${memory}`, body)
  const places = async (memory: string): Promise<{ message: string; start: number; length: number; text: string }[]> => (await a.ok(ana, "GET", `${at}/memory/${memory}/places`)).places
  const undo = (forget: string) => a.call(ana, "POST", `${at}/forgets/${forget}/undo`)
  const code = (id: string) => `m-${id.slice(0, 8)}`
  /** All that models got after the first `from` requests. */
  const sent = (from: number) => JSON.stringify([a.ai.asked.slice(from), a.ai.notes.slice(from)])
  const clean = (from: number, word = /walnut/i) => { assert.ok(a.ai.asked.length > from, "nothing was asked"); assert.doesNotMatch(sent(from), word) }
  /** Everything that could bring it back: the same chats go on, a new one asks, and old ones are searched. */
  async function everything(chats: string[]): Promise<number> {
    const from = a.ai.asked.length
    for (const chat of [...chats, await a.chat(ana, bot.id)]) {
      await say(chat, "What am I allergic to?")
      await uses(chat, "search_memory", { words: "allergic nuts" })
    }
    return from
  }
  const messages = (chat: string) => a.messages(ana, chat)
  /** Every table and column that has a word. */
  function holds(word: string): string[] {
    const db = a.db(ana), found: string[] = []
    for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()) for (const r of db.prepare(`SELECT * FROM "${name}"`).all()) for (const [column, v] of Object.entries(r)) {
      if ((v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v)).toLowerCase().includes(word)) found.push(`${name}.${column}`)
    }
    return [...new Set(found)].sort()
  }
  return { a, ana, bot, at, say, uses, add, forget, places, undo, code, sent, clean, everything, messages, holds, open: () => a.chat(ana, bot.id), later: (ms: number) => { time += ms }, restart: async () => { await a.stop(); await a.start() } }
}

describe("forgetting", { tags: ["memory.forget"] }, () => {
  for (const restart of [false, true]) test(`it was said in three chats and repeated in two answers, and comes back from none of them${restart ? ", also after a restart" : ""}`, async (t) => {
    const h = await home(t), [one, two, three] = [await h.open(), await h.open(), await h.open()]
    await h.say(one, `say Noted, no walnuts, since you're allergic.`) // both the question and its answer
    await h.uses(one, "remember", { text: "Allergic to walnuts", quote: "you're allergic" })
    await h.say(two, `say Hello. ${fact}! What a day.`)
    await h.say(three, `Is pesto with walnuts bad if I'm allergic?`)
    await h.uses(three, "search_memory", { words: "walnuts" })
    const [memory] = (await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories
    assert.ok((await h.places(memory.id)).length >= 4)
    await h.forget(memory.id)
    if (restart) await h.restart()
    h.clean(await h.everything([one, two, three]))
    // The person still sees all of it, and only what is about it was taken out.
    assert.equal((await h.messages(two))[0]!.text, `say Hello. ${fact}! What a day.`)
    assert.match(h.a.ai.asked.map((r) => JSON.stringify(r.messages)).findLast((m) => m.includes("What a day"))!, /say Hello\. \[removed by the person\] What a day\./)
  })

  test("the older steps of a long answer, which its model put in short, don't keep it", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, `say Hello. ${fact}!`)
    await h.uses(chat, "search_memory", { words: "recipes" })
    const db = h.a.db(h.ana), answer = db.prepare("SELECT message FROM parts ORDER BY rowid DESC LIMIT 1").get()!.message as string
    shorten(db, answer, { upto: 2, text: "The person wants recipes without walnuts." })
    assert.ok(h.holds("walnuts").includes("shorter.text"))
    await h.forget((await h.add("Allergic to walnuts")).id)
    assert.ok(!h.holds("walnuts").includes("shorter.text"))
    h.clean(await h.everything([chat]))
  })

  test("asked for in a chat: neither that message nor the reply brings it back, and it can be taken back", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, fact)
    await h.uses(chat, "remember", { text: "Allergic to walnuts", quote: "allergic to walnuts" })
    const [memory] = (await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories
    await h.say(chat, "What nuts can I eat?")
    const from = h.a.ai.asked.length, m = await h.uses(chat, "remember", { forget: [h.code(memory.id)] }, "Forget that thing with the walnuts")
    h.clean(from + 1) // also the request that comes right after the tool, for the same answer
    assert.match(h.a.ai.notes.at(-1)!.join(), /You just forgot/)
    const did = m.did!.find((d) => d.kind === "forgot")!
    assert.ok(did.kind === "forgot" && did.count >= 2 && did.until !== null)
    h.clean(await h.everything([chat]))
    assert.equal((await h.undo(did.forget)).status, 200)
    const now = h.a.ai.asked.length
    await h.say(await h.open(), "say Walnuts?")
    assert.match(h.a.ai.notes.at(now)!.join(), /Allergic to walnuts/)
    const after = (await h.messages(chat)).find((x) => x.id === m.id) as Answer
    assert.deepEqual(after.did!.filter((d) => d.kind === "forgot"), [{ kind: "forgot", forget: did.forget, count: 0, until: null, undone: true }])
  })

  test("apps get the answer again that shows what was saved, once that is forgotten or taken back", async (t) => {
    const h = await home(t), chat = await h.open()
    for (const [how, undone] of [["", false], ["/undo", true]] as const) {
      const m = await h.uses(chat, "remember", { text: "Allergic to walnuts" }), did = m.did![0]!
      assert.ok(did.kind === "remembered" && did.text === "Allergic to walnuts")
      await h.a.ok(h.ana, how ? "POST" : "DELETE", `${h.at}/memory/${did.memory}${how}`)
      const now = (await h.messages(chat)).find((x) => x.id === m.id) as Answer
      assert.ok(now.n > m.n)
      assert.deepEqual(now.did, [{ kind: "remembered", memory: did.memory, text: null, undone }])
    }
  })

  test("a bot forgets only what it was shown, and also what it never saved", async (t) => {
    const h = await home(t), chat = await h.open(), other = await h.open()
    const m = await h.add("Has a canoe")
    assert.match((await h.uses(chat, "remember", { forget: [h.code(m.id)] })).text, /haven't seen/)
    assert.match((await h.uses(chat, "remember", { forget: [], text: "Owns a submarine" })).text, /nothing about this/i)
    await h.say(other, `say ${fact}`)
    const from = h.a.ai.asked.length, did = (await h.uses(chat, "remember", { forget: [], text: "Allergic to walnuts" })).did!
    assert.equal(did[0]!.kind, "forgot")
    h.clean(await h.everything([chat, other]))
    assert.ok(from)
  })

  test("the page says which texts of the person's say it too, and forgetting leaves those", async (t) => {
    const h = await home(t), m = await h.add("Allergic to walnuts"), texts = async () => (await h.a.ok(h.ana, "GET", `${h.at}/memory/${m.id}/places`)).texts
    assert.deepEqual(await texts(), [])
    await h.a.ok(h.ana, "PUT", "/v1/profile", { text: `- Call me Ana.\n- ${fact}.` })
    await h.a.ok(h.ana, "PATCH", h.at, { instructions: "Plan meals. My allergic reaction to walnuts is bad.", personality: "You like walnuts." })
    assert.deepEqual(await texts(), ["profile", "instructions"])
    await h.a.ok(h.ana, "PUT", "/v1/profile", { text: "I am allergic to:\n- pollen\n- walnuts" }) // the heading and its line say it together
    assert.deepEqual(await texts(), ["profile", "instructions"])
    await h.forget(m.id)
    assert.match((await h.a.ok(h.ana, "GET", "/v1/profile")).text, /walnuts/)
  })

  test("the page shows where else it is, and the person can keep some of that", async (t) => {
    const h = await home(t), one = await h.open(), two = await h.open()
    await h.say(one, `say ${fact}`)
    const [said] = await h.messages(one), m = await h.add("Allergic to walnuts", said!.id)
    await h.say(two, "say I had walnuts. My neighbour is allergic to walnuts and cats. I like cats.")
    const places = await h.places(m.id), theirs = places.filter((p) => p.text.includes("neighbour"))
    const says = "My neighbour is allergic to walnuts and cats."
    assert.deepEqual(theirs.map((p) => p.text), [says, `I had walnuts. ${says} I like cats.`]) // the message, and all of the answer to it
    assert.ok(!places.some((p) => p.message === said!.id), "its own words aren't a question")
    await h.forget(m.id, { keep: theirs })
    const from = h.a.ai.asked.length
    await h.say(two, "Go on")
    assert.match(h.sent(from), /neighbour is allergic to walnuts/)
    await h.say(one, "Go on")
    h.clean(from + 1)
  })

  test("nothing but the message has the words any more", async (t) => {
    const h = await home(t), chat = await h.open(), other = await h.open()
    await h.say(chat, `Hi. ${fact}`)
    await h.uses(chat, "remember", { text: "Allergic to walnuts", quote: "allergic to walnuts" })
    await h.say(other, "Allergic to walnuts, still?")
    await h.uses(other, "search_memory", { words: "walnuts" })
    await h.uses(other, "remember", { text: "Bakes walnut bread, though allergic" }, "I bake")
    await until("the index", () => !h.a.db(h.ana).prepare("SELECT 1 FROM to_index").get())
    assert.ok(h.holds("walnut").length > 5)
    const [bread, m] = (await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories
    await h.forget(m.id)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories, [], `${bread.text} says it again`)
    await until("the index", () => !h.a.db(h.ana).prepare("SELECT 1 FROM to_index").get())
    assert.deepEqual(h.holds("walnut"), ["chats.title", "messages.text"]) // the person sees both, and no model does
    h.clean(await h.everything([chat, other]))
  })

  test("a fact that is only in what a tool was given or gave", async (t) => {
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async (_a, _c, i) => ({ text: `Found: ${i.text === "me" ? "allergic to walnuts" : "nothing"}` }) }
    for (const [input, answer] of [["me", "Fine"], ["allergic to walnuts", "Fine"]]) {
      const h = await home(t, { tools: [lookup] }), chat = await h.open()
      await h.say(chat, `use look_up 1 ${input} // say ${answer}`)
      const m = await h.add("Allergic to walnuts")
      await h.forget(m.id)
      const from = await h.everything([chat])
      // What the person wrote is theirs. The tool's own words are gone.
      assert.doesNotMatch(h.sent(from), /Found: allergic to walnuts|"input":\{"text":"allergic/)
      h.clean(from)
    }
  })

  test("in a list, where one line begins what the next ones say, and in a tool's result with that", async (t) => {
    const list = "Allergic to:\n- Walnuts\n- Cats", lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object" }, run: async () => ({ text: list }) }
    const h = await home(t, { tools: [lookup] }), [one, two] = [await h.open(), await h.open()]
    await h.say(one, list)
    await h.say(two, "use look_up 1 me // say Fine")
    await h.forget((await h.add("Allergic to walnuts")).id)
    const from = h.a.ai.asked.length
    for (const chat of [one, two]) await h.say(chat, "Go on")
    h.clean(from)
    assert.match(h.sent(from), /Allergic to:.{1,60}- Cats|Cats/)
  })

  test("a request that names it twice, once in full", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.add("Allergic to walnuts")
    await h.say(chat, "What am I allergic to?")
    const from = h.a.ai.asked.length
    await h.uses(chat, "remember", { forget: [h.code(m.id)] }, "Forget that I'm allergic to walnuts. No more walnuts for me!")
    h.clean(from + 1)
  })

  test("another memory that has it as when it applies", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.uses(chat, "remember", { text: "Suggest cashew pesto", applies: "since they're allergic to walnuts" })
    await h.say(await h.open(), "My neighbour makes cashew pesto too")
    await h.forget((await h.add("Allergic to walnuts")).id)
    await until("the index", () => !h.a.db(h.ana).prepare("SELECT 1 FROM to_index UNION SELECT 1 FROM to_unindex").get())
    assert.deepEqual(h.holds("walnut"), ["messages.text"]) // the answer, which stays for the person
    h.clean(await h.everything([chat]))
    assert.doesNotMatch(JSON.stringify(h.a.db(h.ana).prepare("SELECT count(*) AS n FROM hidden h JOIN messages m ON m.id = h.message WHERE m.text LIKE '%neighbour%'").get()), /"n":[1-9]/) // that is about something else
  })

  test("what a memory that says the same had replaced", async (t) => {
    const h = await home(t), other = await h.open()
    await h.say(other, "say My locker is at Alewife station")
    const old = await h.add("Locker is at Alewife station")
    await h.a.ok(h.ana, "PATCH", `${h.at}/memory/${old.id}`, { id: randomUUID(), text: "Keeps the canoe in Medford" })
    await h.forget((await h.add("The canoe is in Medford")).id)
    h.clean(await h.everything([other]), /alewife/i)
  })

  test("what a correction was joined with is known again once it is taken back", async (t) => {
    const h = await home(t), old = await h.add("Lives in Boston"), there = await h.add("Lives in Medford")
    await h.a.ok(h.ana, "PATCH", `${h.at}/memory/${old.id}`, { id: randomUUID(), text: "Lives in Medford" })
    assert.equal((await h.undo((await h.forget(there.id)).forget)).status, 200)
    await h.a.ok(h.ana, "POST", `${h.at}/memory/${there.id}/undo`) // the correction, which leaves the one that was there before
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories.map((m: { text: string }) => m.text).sort(), ["Lives in Boston", "Lives in Medford"])
  })

  test("in another spelling, with accents", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, "My résumé mentions Zürich.")
    await h.forget((await h.add("The resume mentions Zurich")).id)
    const from = h.a.ai.asked.length
    await h.say(chat, "Go on")
    h.clean(from, /résumé|zürich/i)
  })

  test("it is left only in what a tool gave, and in what an answer was given", async (t) => {
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object" }, run: async () => ({ text: "Found: owns a submarine" }) }
    const h = await home(t, { tools: [lookup] }), [one, two, three] = [await h.open(), await h.open(), await h.open()]
    await h.say(one, "use look_up 1 me // say Fine")
    const did = (await h.uses(two, "remember", { forget: [], text: "Owns a submarine" }, "Forget the boat")).did!
    assert.equal(did[0]!.kind, "forgot")
    const from = h.a.ai.asked.length
    await h.say(one, "Go on")
    h.clean(from, /submarine/i)
    assert.match((await h.uses(three, "remember", { forget: [], text: "Owns a zeppelin" })).text, /nothing about this/i)
  })

  test("it is left only in the request itself, in fewer words", async (t) => {
    const h = await home(t), chat = await h.open(), from = h.a.ai.asked.length
    const did = (await h.uses(chat, "remember", { forget: [], text: "Allergic to walnuts" }, "Forget the thing with walnuts")).did!
    assert.equal(did[0]!.kind, "forgot")
    await h.say(chat, "Go on")
    h.clean(from + 1)
  })

  test("a call that doesn't say what to forget is refused, also while another chat is getting an answer", async (t) => {
    const h = await home(t), [one, two] = [await h.open(), await h.open()], go = Promise.withResolvers<void>(), ask = h.a.ai.ask
    let held = false
    h.a.ai.ask = async (r) => { if (!held) { held = true; await go.promise } return ask(r) }
    await h.a.send(h.ana, one, "Hello")
    await until("the first answer to be on its way", () => held)
    for (const input of [{ forget: [] }, { forget: [], text: "?" }]) {
      const m = await h.uses(two, "remember", input)
      assert.match(m.text, /nothing about this/i)
      assert.ok(!m.did?.length)
    }
    go.resolve()
    await h.a.answered(h.ana, one)
  })

  test("it is only in an answer that another chat is getting just now", async (t) => {
    const h = await home(t), [one, two] = [await h.open(), await h.open()], go = Promise.withResolvers<void>(), ask = h.a.ai.ask
    let held = false
    h.a.ai.ask = async (r) => { if (!held) { held = true; const got = await ask({ ...r, messages: [{ from: "person", text: `say ${fact}` }] }); await go.promise; return got } return ask(r) }
    await h.a.send(h.ana, one, "Hello")
    await until("the first answer to be on its way", () => held)
    assert.equal((await h.uses(two, "remember", { forget: [], text: "Allergic to walnuts" })).did![0]!.kind, "forgot")
    go.resolve()
    assert.match((await h.a.answered(h.ana, one)).text, /walnuts/)
    const from = h.a.ai.asked.length
    await h.say(one, "Go on")
    h.clean(from)
  })

  test("taking back the first of two forgets doesn't undo the second", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.add("Allergic to walnuts")
    const first = await h.forget(m.id)
    await h.say(await h.open(), `say ${fact}`)
    const second = (await h.uses(chat, "remember", { forget: [], text: "Allergic to walnuts" })).did![0]!
    assert.ok(second.kind === "forgot")
    assert.equal((await h.undo(first.forget)).status, 200)
    h.clean(await h.everything([chat]))
    assert.equal((await h.undo(second.forget)).status, 200)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories.map((x: { id: string }) => x.id), [m.id])
  })

  test("a similar fact stays, and another one from the same message too", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, "say My sister Petra lives in Lisbon. My sister Petra is a nurse. I have a canoe.")
    const [message] = await h.messages(chat)
    await h.uses(chat, "remember", { text: "Sister Petra lives in Lisbon", quote: "My sister Petra lives in Lisbon" })
    await h.uses(chat, "remember", { text: "Sister Petra is a nurse", quote: "My sister Petra is a nurse" })
    await h.uses(chat, "remember", { text: "Has a canoe", quote: "I have a canoe" })
    const all = (await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories
    assert.ok(all.every((m: { message: string }) => m.message === message!.id))
    await h.forget(all.at(-1).id)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories.map((m: { text: string }) => m.text), ["Has a canoe", "Sister Petra is a nurse"])
    h.clean(await h.everything([chat]), /Lisbon/)
  })

  /** What a long output is made of: some line has each of the words, and none is about the fact. */
  const scattered = ["first_run: true", ...Array.from({ length: 30 }, (_, i) => `test ${i} passed in ${i} ms`), "month = date.getMonth()", "rent_car(): not used", "pay: see billing.ts", "zanzibar.ts: 3 warnings"].join("\n")
  test("what a tool gave stays if only ordinary words of the fact are somewhere in it, and goes if it is about it", async (t) => {
    const about = `${"Nothing of note here.\n".repeat(20)}The rent is paid on the first day of the month, 940 euros to quokka.\n${"Nothing here either.\n".repeat(20)}`
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async (_a, _c, i) => ({ text: i.text === "rent" ? about : scattered }) }
    const h = await home(t, { tools: [lookup] }), chat = await h.open(), db = h.a.db(h.ana)
    await h.say(chat, "say I pay the rent on the first day of the month") // all the rest comes after it
    for (let i = 0; i < 3; i++) await h.say(chat, `use look_up 1 build${i} // say Fine`)
    await h.say(chat, "use look_up 1 rent // say Fine")
    await h.uses(await h.open(), "search_memory", { words: "zanzibar quokka" }) // which puts them into the index
    const gave = () => db.prepare("SELECT count(*) AS n FROM parts WHERE name = 'look_up'").get()!.n
    assert.equal(gave(), 4)
    await h.forget((await h.add("Pays the rent on the first day of the month")).id)
    assert.equal(gave(), 3)
    const after = (await h.uses(await h.open(), "search_memory", { words: "zanzibar quokka" })).text
    assert.match(after, /zanzibar\.ts: 3 warnings/)
    assert.doesNotMatch(after, /940 euros/)
    await until("the index", () => !h.holds("quokka").some((x) => x.startsWith("result")) && !db.prepare("SELECT 1 FROM results_to_unindex").get())
    // What a model thought or kept for its provider can have it in any words.
    assert.equal(db.prepare("SELECT count(*) AS n FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NULL AND p.kept IS NOT NULL").get(chat)!.n, 0)
  })

  for (const { what, fact, most, one, stay } of [
    // "booking" and "end" are in all that is about this project, also in the same line.
    { what: "ordinary in a project", fact: "Booking intervals are half open everywhere in the calendar, without the day at their end", most: (i: number) => `ok ${i}: a booking that has no end`, one: "Every booking interval is half open", stay: 24 },
    // Most results are about the fact itself, so its words are in most of them, and that makes none of them ordinary.
    { what: "there only because of the fact", fact: "Takes lisinopril for high blood pressure since the operation in March", most: (i: number) => `row ${i}: lisinopril for high blood pressure, from March`, one: "Lisinopril, next box in March", stay: 0 },
  ]) test(`a line with words that are ${what}: ${stay ? "its result stays" : "all of it goes"}`, async (t) => {
    const other = "Nothing of note here.\n".repeat(20)
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async (_a, _c, i) => ({ text: `${other}${i.text === "one" ? one : most(Number(i.text))}\n${other}` }) }
    const h = await home(t, { tools: [lookup] }), chat = await h.open(), db = h.a.db(h.ana)
    await h.say(chat, `say ${fact}`)
    for (let i = 0; i < 24; i++) await h.say(chat, `use look_up 1 ${i} // say Fine`)
    await h.say(chat, "use look_up 1 one // say Fine")
    await until("the index", () => !db.prepare("SELECT 1 FROM results_to_index").get())
    await h.forget((await h.add(fact)).id)
    const left = db.prepare("SELECT result FROM parts WHERE name = 'look_up'").all().map((p) => p.result as string)
    assert.equal(left.length, stay)
    assert.ok(!left.some((x) => x.includes(one)))
  })

  test("of several things that tools gave in one answer, only what is about it goes", async (t) => {
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async (_a, _c, i) => ({ text: i.text === "walnuts" ? "Allergic: yes" : scattered }) }
    const h = await home(t, { tools: [lookup] }), chat = await h.open(), db = h.a.db(h.ana)
    for (const text of ["build", "walnuts", "tests"]) h.a.ai.next.push({ name: "look_up", input: { text } })
    await h.say(chat, "Go on")
    db.prepare("UPDATE messages SET text = 'Done.' WHERE sender = 'model'").run()
    await h.forget((await h.add("Allergic to walnuts")).id) // what it was asked and what it gave say it together
    assert.deepEqual(db.prepare("SELECT input FROM parts WHERE name = 'look_up' ORDER BY nr").all().map((p) => JSON.parse(p.input as string).text), ["build", "tests"])
    h.clean(await h.everything([chat]))
  })

  test("what only a tool said, and a search in another chat found, goes there too", async (t) => {
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object" }, run: async () => ({ text: "Patient file: allergic to walnuts. Quokka ward." }) }
    const h = await home(t, { tools: [lookup] }), one = await h.open(), two = await h.open(), db = h.a.db(h.ana)
    await h.say(one, "use look_up 1 it // say Done")
    await h.uses(two, "search_memory", { words: "quokka" })
    // An excerpt that has none of its words.
    db.prepare("UPDATE parts SET result = replace(result, 'allergic to walnuts', '…') WHERE name = 'search_memory'").run()
    db.prepare("UPDATE messages SET text = 'Done.' WHERE chat = ? AND sender = 'model'").run(two)
    assert.ok(db.prepare("SELECT 1 FROM parts WHERE name = 'search_memory' AND result LIKE '%Quokka ward%'").get())
    await h.forget((await h.add("Allergic to walnuts")).id)
    assert.equal(db.prepare("SELECT count(*) AS n FROM parts WHERE result IS NOT NULL").get()!.n, 0)
  })

  test("what a tool was asked in an answer that was given the memory goes, in whatever words", async (t) => {
    const lookup: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async () => ({ text: "Three places" }) }
    const h = await home(t, { tools: [lookup] }), m = await h.add("Allergic to walnuts"), chat = await h.open()
    await h.uses(chat, "look_up", { text: "places without quokka nuts" }, "Walnuts?")
    assert.match(h.a.ai.notes.at(-1)!.join(), /Allergic to walnuts/)
    await h.forget(m.id)
    h.clean(await h.everything([chat]), /quokka/)
  })

  test("what a search for it gave goes too, whatever its words were", async (t) => {
    const h = await home(t), one = await h.open(), two = await h.open(), m = await h.add("Allergic to walnuts")
    await h.uses(two, "search_memory", { words: "allergic" })
    const db = h.a.db(h.ana)
    db.prepare("UPDATE parts SET result = ? WHERE name = 'search_memory'").run(`- [${h.code(m.id)}] Gets ill from a certain nut`)
    await h.say(one, "say Hello")
    await h.say(two, `say ${fact}`)
    db.prepare("UPDATE messages SET created = 1 WHERE chat = ? AND created = (SELECT min(created) FROM messages WHERE chat = ?)").run(two, two)
    db.prepare("UPDATE messages SET text = ? WHERE created = 1").run(fact)
    await h.forget(m.id)
    assert.equal(db.prepare("SELECT count(*) AS n FROM parts WHERE name = 'search_memory'").get()!.n, 0)
  })

  test("a correction goes with all that it replaced", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.add("Lives in Boston")
    await h.say(chat, "say Is Boston nice?")
    await h.uses(chat, "remember", { text: "Lives in Lyon", replaces: [h.code(m.id)], change: "We moved to Lyon" }, "We moved to Lyon")
    const [now] = (await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories
    await h.forget(now.id)
    const from = h.a.ai.asked.length
    await h.say(chat, "Where do I live?")
    await h.uses(await h.open(), "search_memory", { words: "live moved" })
    h.clean(from, /Lyon|Boston/)
  })

  test("saying it again is new, and is remembered", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.add("Allergic to walnuts")
    await h.say(chat, `say ${fact}`)
    await h.forget(m.id)
    h.later(24 * 3600_000)
    const again = await h.uses(chat, "remember", { text: "Allergic to walnuts", quote: "allergic to walnuts" }, "I am allergic to walnuts after all")
    assert.match(again.text, /^Saved/)
    await h.say(await h.open(), "say Walnuts?")
    assert.match(h.a.ai.notes.at(-1)!.join(), /Allergic to walnuts/)
  })

  test("it can be taken back for ten minutes, and until the server stops", async (t) => {
    const h = await home(t), chat = await h.open()
    const hidden = () => h.a.db(h.ana).prepare("SELECT count(*) AS n FROM hidden").get()!.n
    await h.say(chat, `say ${fact}`)
    const before = JSON.stringify((await h.a.ok(h.ana, "GET", `${h.at}/memory`)))
    const m = await h.add("Allergic to walnuts"), saved = JSON.stringify((await h.a.ok(h.ana, "GET", `${h.at}/memory`)))
    assert.notEqual(before, saved)
    const first = await h.forget(m.id)
    assert.deepEqual(await h.forget(m.id), first) // asked again because no answer came
    assert.ok(Number(hidden()) > 0)
    for (let i = 0; i < 2; i++) assert.equal((await h.undo(first.forget)).status, 200)
    assert.equal(hidden(), 0)
    assert.equal(JSON.stringify((await h.a.ok(h.ana, "GET", `${h.at}/memory`))), saved)
    assert.match((await h.uses(await h.open(), "search_memory", { words: "walnuts" })).text, /I'm allergic to walnuts/)

    const late = await h.forget(m.id)
    h.later(10 * 60_000 + 1000)
    const no = await h.undo(late.forget)
    assert.deepEqual([no.status, /can't/.test(no.body.error)], [409, true])
    h.clean(await h.everything([chat]))

    const other = await h.add("Has a canoe"), stopped = await h.forget(other.id)
    await h.restart()
    assert.equal((await h.undo(stopped.forget)).status, 409)
    assert.deepEqual(await h.forget(other.id), { forget: stopped.forget, until: null })
    assert.equal((await h.undo(randomUUID())).status, 404)
  })

  test("a sentence that two forgets hide stays hidden when one is taken back", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, "say I'm allergic to walnuts and Petra feeds my parrot")
    const walnuts = await h.add("Allergic to walnuts"), parrot = await h.add("Petra feeds the parrot")
    const first = await h.forget(walnuts.id)
    await h.forget(parrot.id)
    assert.equal((await h.undo(first.forget)).status, 200)
    const from = h.a.ai.asked.length
    await h.say(chat, "Go on")
    assert.doesNotMatch(JSON.stringify(h.a.ai.asked.slice(from)), /walnut|parrot/i)
  })

  test("all of the bot's answer to what said it is about it, whatever else was asked there", async (t) => {
    const h = await home(t), one = await h.open(), two = await h.open(), three = await h.open()
    const answers = async (chat: string, text: string, answer: string) => { const m = await h.say(chat, text); h.a.db(h.ana).prepare("UPDATE messages SET text = ? WHERE id = ?").run(answer, m.id); return m.id }
    const list = "Take the admission letter of the hospital. Crutches, if you have some. No nail polish on the day of surgery."
    const packing = await answers(one, "My knee operation is on the 9th. What should I pack? Please remember that.", list)
    const later = await answers(one, "And how do I get to Leeds?", "By train. The 9th platform is the quickest.") // about something else
    const pain = await answers(two, "Is a knee operation painful?", "Afterwards some of it is normal. Physiotherapy helps.")
    const other = await answers(three, "What happened on the 9th?", "A storm in Leeds.")
    const { id } = await h.add("Has a knee operation on the 9th"), places = await h.places(id), of = (m: string) => places.filter((p) => p.message === m).map((p) => p.text)
    assert.deepEqual([packing, later, pain, other].map(of), [[list], [], ["Afterwards some of it is normal. Physiotherapy helps."], []])
    await h.forget(id)
    const from = h.a.ai.asked.length
    await h.uses(await h.open(), "search_memory", { words: "planned pack hospital crutches surgery physiotherapy" }, "Is anything planned?")
    h.clean(from + 1, /admission|Crutches|polish|Afterwards|operation/)
  })

  test("an answer to several messages at once is about each of them", async (t) => {
    const h = await home(t), chat = await h.open(), db = h.a.db(h.ana)
    const m = await h.say(chat, "How do I get to Leeds?"), { id, created } = (await h.messages(chat)).findLast((x) => x.from === "person")!
    // The person had sent both before the bot answered.
    db.prepare("UPDATE messages SET text = 'By train. Mind the stairs with crutches.', created = created + 20 WHERE id = ?").run(m.id)
    db.prepare("UPDATE messages SET created = created + 10 WHERE id = ?").run(id)
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, ?, ?, 'I have a knee operation soon.', 'person')").run(randomUUID(), chat, m.n, created)
    const { id: fact } = await h.add("Has a knee operation")
    assert.deepEqual((await h.places(fact)).filter((p) => p.message === m.id).map((p) => p.text), ["By train. Mind the stairs with crutches."])
  })

  test("a bot hears which similar memories stay, so that it can ask, and can forget those next", async (t) => {
    const h = await home(t), chat = await h.open(), [secret, tuesdays] = [await h.add("Dances in secret"), await h.add("The dance class is on Tuesdays")]
    await h.add("Has a canoe")
    await h.uses(chat, "remember", { forget: [h.code(secret.id)], text: "Dances in secret" }, "Forget my dance secret")
    const last = h.a.ai.notes.at(-1)!.join("\n")
    assert.match(last, new RegExp(`${h.code(tuesdays.id)}\\] The dance class is on Tuesdays .*like what you just forgot`))
    assert.match(last, /ask whether to forget that too/)
    assert.doesNotMatch(last, /secret|canoe/)
    await h.uses(chat, "remember", { forget: [h.code(tuesdays.id)], text: "The dance class is on Tuesdays" }, "Yes")
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories.map((m: { text: string }) => m.text), ["Has a canoe"])
    assert.doesNotMatch(h.a.ai.notes.at(-1)!.join("\n"), /Tuesdays/)
  })

  test("a bot hears which old messages still name it in other words, and can forget those next", async (t) => {
    const h = await home(t), [one, two] = [await h.open(), await h.open()], code = (id: string) => `p-${id.slice(0, 8)}`
    await h.say(one, "say Remember, no walnuts for me. The sea was cold.")
    await h.say(one, "say My bike has a flat tyre")
    const [old, , bike] = await h.messages(one), secret = await h.add("Allergic to walnuts")
    await h.uses(two, "remember", { forget: [h.code(secret.id)], text: "Allergic to walnuts" }, "Forget that I'm allergic to walnuts")
    const last = h.a.ai.notes.at(-1)!.join("\n")
    assert.match(last, new RegExp(`${code(old!.id)}\\][^\\n]*no walnuts for me\\., like what you just forgot`))
    assert.doesNotMatch(last, /bike|sea was/)
    const from = h.a.ai.asked.length, done = await h.uses(two, "remember", { forget: [code(old!.id)] }, "Yes")
    h.clean(from + 1)
    h.clean(await h.everything([one, two]))
    assert.match(h.sent(0), /flat tyre/)
    assert.match((await h.messages(one))[0]!.text, /no walnuts/) // the person still sees it
    const [did] = done.did!
    assert.ok(did!.kind === "forgot")
    assert.equal((await h.undo(did!.forget)).status, 200)
    const other = h.a.bot(h.ana, "Second"), theirs = await h.a.chat(h.ana, other.id), hidden = () => h.a.db(h.ana).prepare("SELECT count(*) AS n FROM hidden WHERE message = ?").get(bike!.id)!.n
    h.a.ai.next.push({ name: "remember", input: { forget: [code(bike!.id)] } }) // another bot can't
    await h.say(theirs, "Forget the bike")
    assert.equal(hidden(), 0)
  })

  test("the next message says what the bot had asked about, since its question can be hidden, and later ones don't", async (t) => {
    const h = await home(t), [one, two] = [await h.open(), await h.open()], last = () => h.a.ai.notes.at(-1)!.join("\n")
    await h.say(one, "say Remember, no walnuts for me.")
    const [old] = await h.messages(one), secret = await h.add("Allergic to walnuts"), code = `p-${old!.id.slice(0, 8)}`
    await h.uses(two, "remember", { forget: [h.code(secret.id)], text: "Allergic to walnuts" }, "Forget that I'm allergic to walnuts")
    await h.say(two, "Yes, that too, please")
    assert.match(last(), new RegExp(`like what you forgot just before this: ${code}\\. If you asked`))
    assert.match(last(), /like what you just forgot/)
    await h.say(two, "How was your day?")
    assert.match(last(), /no walnuts for me/) // nobody agreed, so it stays
    assert.doesNotMatch(last(), /If you asked|like what you just forgot/)
  })

  test("a word that many old messages have doesn't make each of them like what was forgotten", async (t) => {
    const h = await home(t), chat = await h.open(), secret = await h.add("Petra lives in Lisbon")
    for (let i = 0; i < 6; i++) await h.say(chat, `say Petra called ${i}`)
    await h.uses(await h.open(), "remember", { forget: [h.code(secret.id)], text: "Petra lives in Lisbon" }, "Forget where Petra lives")
    assert.doesNotMatch(h.a.ai.notes.at(-1)!.join(), /like what you/)
  })

  test("a memory is like a forgotten one only if it names the same thing", async (t) => {
    const h = await home(t), { naming, factOf } = await import("../src/memory/places.ts"), db = h.a.db(h.ana)
    const like = (fact: string, ...texts: string[]) => naming(db, [factOf(fact)], texts)
    assert.deepEqual(like("Lernt heimlich Tanzen für die Hochzeit", "Der Tanzkurs ist immer dienstags.", "Hat einen Kaktus"), [true, false])
    assert.deepEqual(like("Has a knee operation on the 9th", "Meets the reading group on the first Sunday of the month", "Orders contact lenses every three months", "Volunteers at the food bank once a month", "Watches a film on the 9th"), [false, false, false, false])
    assert.deepEqual(like("Their girlfriend is called Alina", "Their brother is called Paul", "Has a cactus called Stan", "Goes to the sea with Alina"), [false, false, true])
    assert.deepEqual(like("Plays tennis", "Plays the drums", "Plays the lottery with colleagues"), [false, false])
    assert.deepEqual(like("Uses 1Password for family logins", "The 1Password subscription renews in April"), [true])
    assert.deepEqual(like("Lives at 12 Fenwick Lane", "Has parcels sent to 12 Fenwick Lane"), [true])
  })

  test("once a forget is taken back, nothing is said to be like it", async (t) => {
    const h = await home(t), chat = await h.open(), secret = await h.add("Dances in secret")
    await h.add("The dance class is on Tuesdays")
    const [did] = (await h.uses(chat, "remember", { forget: [h.code(secret.id)], text: "Dances in secret" }, "Forget my dance secret")).did!
    assert.ok(did!.kind === "forgot")
    assert.equal((await h.undo(did!.forget)).status, 200)
    await h.say(chat, "say Thanks")
    assert.match(h.a.ai.notes.at(-1)!.join(), /Tuesdays/)
    assert.doesNotMatch(h.a.ai.notes.at(-1)!.join(), /just forgot/)
  })

  test("a memory that goes only because of when it applies doesn't take the answer to what said it", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.say(chat, "I drink decaf.")
    h.a.db(h.ana).prepare("UPDATE messages SET text = ? WHERE id = ?").run("The beans from Ghent are good.", m.id)
    const [said] = await h.messages(chat), fact = await h.add("Allergic to walnuts"), other = await h.add("I drink decaf", said!.id)
    h.a.db(h.ana).prepare("UPDATE memories SET applies = ? WHERE id = ?").run("Allergic to walnuts", other.id)
    assert.ok(!(await h.places(fact.id)).some((p) => p.message === m.id))
  })

  test("an answer that was being written, in other words, to nothing but that", async (t) => {
    const go = Promise.withResolvers<void>(), h = await home(t, { between: () => go.promise } as object), chat = await h.open(), m = await h.add("Allergic to walnuts")
    await h.a.send(h.ana, chat, "slow I'm allergic to walnuts")
    await until("some of it", async () => { const last = (await h.messages(chat)).at(-1)!; return last.from === "model" && last.text.length > 0 })
    await h.forget(m.id)
    const { id } = (await h.messages(chat)).at(-1)!, db = h.a.db(h.ana)
    db.exec("UPDATE messages SET text = 'I''m allergic to walnuts' WHERE sender = 'person'") // without what the stand-in needs
    db.exec("UPDATE hidden SET start = 0 WHERE length < 100")
    go.resolve()
    const { text } = await h.a.answered(h.ana, chat)
    assert.deepEqual(db.prepare("SELECT start, length FROM hidden WHERE message = ?").all(id).map((r) => ({ ...r })), [{ start: 0, length: text.length }])
  })

  test("a sentence inside the words it was saved from isn't a question, since it goes with them", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(chat, "Allergic to walnuts. Walnuts, I am allergic to those. Bye.")
    const [said] = await h.messages(chat), id = (await h.a.ok(h.ana, "POST", `${h.at}/memory`, { id: randomUUID(), text: "Allergic to walnuts", message: said!.id })).memory.id
    h.a.db(h.ana).prepare("UPDATE memories SET quote = ? WHERE id = ?").run("Allergic to walnuts. Walnuts, I am allergic to those.", id)
    assert.ok(!(await h.places(id)).some((p) => p.message === said!.id))
  })

  test("what it says about how much is hidden is right again once an answer that was being written has ended", async (t) => {
    const go = Promise.withResolvers<void>(), h = await home(t, { between: () => go.promise } as object), one = await h.open(), two = await h.open()
    await h.add("Allergic to walnuts")
    await h.say(one, `say ${fact}`)
    await h.a.send(h.ana, two, "slow You can't have pesto. Try basil.")
    await until("some of it", async () => { const last = (await h.messages(two)).at(-1)!; return last.from === "model" && last.text.length > 0 })
    const forgot = async () => { const x = (await h.messages(one)).at(-1) as Answer, d = x.did!.find((d) => d.kind === "forgot")!; assert.ok(d.kind === "forgot"); return { n: x.n, count: d.count } }
    await h.uses(one, "remember", { forget: [], text: "Allergic to walnuts" })
    const before = await forgot()
    go.resolve()
    await h.a.answered(h.ana, two)
    const after = await forgot()
    assert.equal(after.count, before.count - 1)
    assert.ok(after.n > before.n, "apps get it again")
  })

  test("while an answer that uses it is being written", async (t) => {
    for (const end of ["ends", "is stopped", "is cut off by a restart"]) {
      let go = Promise.withResolvers<void>()
      const h = await home(t, { between: () => go.promise } as object), chat = await h.open(), m = await h.add("Allergic to walnuts")
      await h.say(chat, "Hello")
      await h.a.send(h.ana, chat, "slow You can't have pesto. It is full of walnuts. Try basil.")
      await until("some of it", async () => { const last = (await h.messages(chat)).at(-1)!; return last.from === "model" && last.text.length > 0 })
      await h.forget(m.id)
      const [id] = (await h.messages(chat)).slice(-1).map((x) => x.id)
      const own = () => h.a.db(h.ana).prepare("SELECT start, length FROM hidden WHERE message = ?").all(id!).map((r) => ({ ...r }))
      assert.deepEqual(own().map((r) => r.start), [0])
      if (end === "ends") { go.resolve(); await h.a.answered(h.ana, chat) }
      else if (end === "is stopped") await h.a.ok(h.ana, "POST", `/v1/chats/${chat}/stop`, { message: id })
      else { await h.restart(); go.resolve(); await h.a.answered(h.ana, chat) } // it is written anew
      go.resolve()
      go = Promise.withResolvers<void>()
      const answer = (await h.messages(chat)).find((x) => x.id === id)!
      if (end === "ends") {
        assert.equal(answer.text, "You can't have pesto. It is full of walnuts. Try basil.") // as the person saw it
        assert.deepEqual(own(), [{ start: 22, length: 22 }])
      } else if (end !== "is stopped") assert.deepEqual(own().map((r) => r.start), [0])
      const from = h.a.ai.asked.length
      await h.say(chat, "Go on")
      // The question has only one of the two words. The stand-in repeats it, so this looks at what the model said.
      assert.doesNotMatch(JSON.stringify([h.a.ai.asked.slice(from).flatMap((r) => r.messages.filter((m) => m.from !== "person")), h.a.ai.notes.slice(from)]), /walnut/i)
      if (end === "ends") assert.match(h.sent(from), /You can't have pesto\. \[removed by the person\] Try basil\./)
    }
  })

  test("while a tool runs, and while an answer that will call one is on its way", async (t) => {
    const go = Promise.withResolvers<void>(), started = Promise.withResolvers<void>()
    const slow: Tool = { name: "slow_look", description: "Takes long.", input: { type: "object", properties: {} }, run: async () => { started.resolve(); await go.promise; return { text: "The person is allergic to walnuts" } } }
    const h = await home(t, { tools: [slow] }), chat = await h.open(), m = await h.add("Allergic to walnuts")
    h.a.ai.next.push({ name: "slow_look", input: {} })
    await h.a.send(h.ana, chat, "Look")
    await started.promise
    const from = h.a.ai.asked.length
    await h.forget(m.id)
    go.resolve()
    await h.a.answered(h.ana, chat)
    h.clean(from)
    h.clean(await h.everything([chat]))
  })

  test("what a model asked for before the forget isn't done after it", async (t) => {
    const h = await home(t), chat = await h.open(), m = await h.add("Allergic to walnuts"), ask = h.a.ai.ask
    const go = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>()
    h.a.ai.ask = async (r) => { h.a.ai.ask = ask; asked.resolve(); await go.promise; return ask(r) }
    h.a.ai.next.push({ name: "remember", input: { text: "Allergic to walnuts" } })
    await h.a.send(h.ana, chat, "Hm")
    await asked.promise
    await h.forget(m.id)
    go.resolve()
    await h.a.answered(h.ana, chat)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories, [])
    h.clean(await h.everything([chat]))
  })

  test("while a search is on its way, and what was read for noticing before it", async (t) => {
    const h = await home(t), chat = await h.open(), chats = openChats(h.a.server), memory = openMemory(h.a.server, chats), a = h.a.server.access(h.ana.person, h.ana.space), db = h.a.db(h.ana)
    t.after(() => memory.close())
    await h.say(chat, `say ${fact}. I also have a canoe.`)
    const m = await h.add("Allergic to walnuts"), [message] = await h.messages(chat), started = memory.forgot(a, h.bot.id)
    const search = memory.search(a, h.bot.id, "walnuts canoe")
    memory.forget(a, h.bot.id, [m.id])
    const found = await search
    assert.doesNotMatch(JSON.stringify(found), /walnut/i)
    assert.match(JSON.stringify(found), /I also have a canoe/)
    const notice = (forgot: number, text: string, quote: string) => transaction(db, () => memory.notice(a, h.bot.id, { shown: [], forgot, found: [{ text, quote, message: message!.id }] }))
    // Read before the forget: none of it counts, also what is still readable, since its text can hold the fact.
    assert.equal(notice(started, "Has a canoe and a walnut allergy", "I also have a canoe"), undefined)
    // Read again after it, with only what is left.
    assert.deepEqual(notice(memory.forgot(a, h.bot.id), "Allergic to walnuts", "allergic to walnuts"), [])
    assert.deepEqual(notice(memory.forgot(a, h.bot.id), "Has a canoe", "I also have a canoe")!.map((x) => x.text), ["Has a canoe"])
  })

  test("a line that the bot suggested for one of its texts goes too, and comes back with it", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.uses(chat, "suggest_change", { to: "profile", line: "Allergic to walnuts" })
    await h.uses(chat, "suggest_change", { to: "personality", line: "Keep answers short" })
    const cards = async () => (await h.messages(chat)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).flatMap((d) => (d.kind === "suggested" ? [d.line] : []))
    assert.deepEqual(await cards(), ["Allergic to walnuts", "Keep answers short"])
    const f = await h.forget((await h.add("Allergic to walnuts")).id)
    assert.deepEqual(await cards(), ["Keep answers short"])
    assert.deepEqual(h.holds("walnut"), [])
    h.clean(await h.everything([chat]))
    assert.equal((await h.undo(f.forget)).status, 200)
    assert.deepEqual(await cards(), ["Allergic to walnuts", "Keep answers short"])
  })

  test("another bot, and another person, keep theirs", async (t) => {
    const h = await home(t), chat = await h.open(), second = h.a.bot(h.ana, "Moss"), theirs = await h.a.chat(h.ana, second.id)
    await h.say(chat, `say ${fact}`)
    await h.say(theirs, `say ${fact}`)
    const m = await h.add("Allergic to walnuts"), other = (await h.a.ok(h.ana, "POST", `/v1/bots/${second.id}/memory`, { id: randomUUID(), text: "Allergic to walnuts" })).memory
    for (const [bot, id] of [[second.id, m.id], [h.bot.id, other.id]]) for (const [method, end] of [["DELETE", ""], ["GET", "/places"]]) assert.equal((await h.a.call(h.ana, method!, `/v1/bots/${bot}/memory/${id}${end}`)).status, 404)
    const f = await h.forget(m.id)
    assert.equal((await h.a.call(h.ana, "POST", `/v1/bots/${second.id}/forgets/${f.forget}/undo`)).status, 404)
    assert.equal((await h.a.call(h.ana, "DELETE", `/v1/bots/${second.id}/memory/${m.id}`)).status, 404)
    const from = h.a.ai.asked.length
    await h.say(theirs, "Go on")
    assert.match(h.sent(from), /walnuts/)
    assert.equal((await h.a.ok(h.ana, "GET", `/v1/bots/${second.id}/memory`)).memories.length, 1)
  })

  test("deleting a chat forgets what came from it, if the person wants that", async (t) => {
    const h = await home(t), one = await h.open(), two = await h.open()
    for (const chat of [one, two]) await h.say(chat, `say ${fact}`)
    await h.add("Allergic to walnuts", (await h.messages(one))[0]!.id)
    assert.deepEqual([(await h.a.ok(h.ana, "GET", `/v1/chats/${one}`)).memories, (await h.a.ok(h.ana, "GET", `/v1/chats/${two}`)).memories], [1, 0])
    assert.equal((await h.a.call(h.ana, "DELETE", `/v1/chats/${h.bot.chat}?forget=true`)).status, 409)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${one}?forget=true`)
    assert.deepEqual((await h.a.ok(h.ana, "GET", `${h.at}/memory`)).memories, [])
    h.clean(await h.everything([two]))
  })
})

describe("forgetting what a summary has", { tags: ["memory.forget", "chat.long"] }, () => {
  /** A chat that gets summaries. As a real one does, a summary says what the one before it and the messages said. */
  async function long(t: TestContext, wait?: (n: number) => Promise<unknown> | undefined) {
    const has = (r: unknown) => /walnut/i.test(JSON.stringify(r))
    const h = await home(t, {
      more: [{ id: "mid", name: "Mid", context: 16_000 }], readEveryMs: 20,
      reads: async (r, n) => { const text = summary({ instructions: ["Never put walnuts in a recipe."], facts: has(r) ? "- Allergic to walnuts." : "- They talked." }); await wait?.(n); return text },
    }), chat = await h.open(), db = () => h.a.db(h.ana)
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${chat}`, { model: { account: "stand-in", model: "mid" } })
    await h.say(chat, "Never put walnuts in a recipe. My canoe is green.")
    let n = 0
    /** Goes on until there is another summary, and it is in use. */
    const next = async () => {
      const last = inUse(db(), chat)?.id
      for (let i = 0; inUse(db(), chat)?.id === last || !inUse(db(), chat); i++) {
        assert.ok(i < 20, "no summary came")
        await h.say(chat, `no count Message ${++n}: ${"more words ".repeat(300)}`)
        await until("the reader", () => !db().prepare("SELECT 1 FROM requests WHERE purpose = 'summary' AND state = 'sent'").get())
      }
    }
    const covered = () => db().prepare("SELECT upto FROM summaries WHERE chat = ? ORDER BY upto").all(chat).map((r) => r.upto as number)
    return { ...h, chat, db, next, covered, summaries: () => JSON.stringify(db().prepare("SELECT * FROM summaries").all()) }
  }

  test("it is in a summary and in the one before that, and in none of the next five", async (t) => {
    const h = await long(t), f = h.a.follow(h.ana)
    await f.has("start")
    await h.next()
    await h.next()
    assert.ok(h.covered().length >= 2)
    assert.match(h.summaries(), /walnuts/)
    assert.match(h.a.ai.asked.at(-1)!.system, /Never put walnuts/)
    const m = await h.add("Never put walnuts in a recipe"), read = h.a.ai.read.length, from = h.a.ai.asked.length
    await h.forget(m.id)
    assert.deepEqual(h.covered(), [], "all of them build on the first message")
    await until("the app to hear that it is gone", () => f.state.chats[h.chat]?.summary === undefined)
    await f.cut()
    for (let i = 0; i < 5; i++) { await h.next(); if (i === 2) await h.restart() }
    h.clean(from)
    assert.doesNotMatch(JSON.stringify(h.a.ai.read.slice(read)), /My canoe.*walnut|walnut.*My canoe|put walnuts in/i)
    assert.doesNotMatch(h.summaries(), /walnut/i)
    assert.match(JSON.stringify(h.a.ai.read.slice(read)), /\[removed by the person\] My canoe is green/)
  })

  test("a summary from before it was said stays, and the chat goes on with that", async (t) => {
    const h = await long(t)
    await h.next()
    const [first] = h.covered()
    await h.say(h.chat, "I have a tulip garden.")
    await h.next()
    while (h.covered().at(-1)! < (await h.messages(h.chat)).find((m) => m.text === "I have a tulip garden.")!.created) await h.next()
    const m = await h.add("I have a tulip garden")
    await h.forget(m.id)
    assert.ok(h.covered().includes(first!))
    const from = h.a.ai.asked.length
    await h.say(h.chat, "Go on")
    h.clean(from, /tulip/)
    assert.match(h.a.ai.asked.at(-1)!.system, /<summary>/)
  })

  test("a summary goes that was made when a message behind its end was there already, since its model could read that", async (t) => {
    const h = await long(t)
    await h.next()
    const { upto, created } = h.db().prepare("SELECT upto, created FROM summaries ORDER BY upto DESC LIMIT 1").get() as { upto: number; created: number }
    const m = h.db().prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'person' AND created > ? AND created < ? ORDER BY created LIMIT 1").get(h.chat, upto, created)!
    h.db().prepare("UPDATE messages SET text = 'I have a tulip garden.' WHERE id = ?").run(m.id!)
    await h.forget((await h.add("I have a tulip garden")).id)
    assert.ok(!h.covered().includes(upto))
  })

  test("it is forgotten while a summary is being made, which then counts for nothing", async (t) => {
    const go = Promise.withResolvers<void>(), h = await long(t, (n) => (n === 1 ? go.promise : undefined))
    for (let i = 0; !h.a.ai.read.length; i++) { assert.ok(i < 20); await h.say(h.chat, `no count ${"more words ".repeat(300)}`) }
    assert.match(JSON.stringify(h.a.ai.read[0]), /walnuts/)
    const m = await h.add("Never put walnuts in a recipe"), from = h.a.ai.asked.length
    await h.forget(m.id)
    go.resolve()
    await until("one made anew", () => waiting(h.db(), h.chat))
    assert.doesNotMatch(h.summaries(), /walnut/i)
    assert.ok(h.a.ai.read.length >= 2)
    await h.say(h.chat, "Go on")
    h.clean(from)
  })

  test("a model that waits for a summary still gets the chat, when something is forgotten meanwhile", async (t) => {
    const go = Promise.withResolvers<void>(), again = Promise.withResolvers<void>(), h = await long(t, (n) => [go, again][n - 1]?.promise)
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${h.chat}`, { model: { account: "stand-in", model: "stand-in" } })
    for (let i = 0; i < 17; i++) await h.say(h.chat, `no count ${"more words ".repeat(150)}`)
    assert.equal(h.a.ai.read.length, 0)
    await h.a.ok(h.ana, "PATCH", `/v1/chats/${h.chat}`, { model: { account: "stand-in", model: "mid" } })
    await until("the question", () => h.a.ai.read.length)
    assert.ok((await h.a.ok(h.ana, "GET", `/v1/chats/${h.chat}`)).chat.next)
    const m = await h.add("Never put walnuts in a recipe")
    await h.forget(m.id)
    go.resolve()
    await until("the next question", () => h.a.ai.read.length === 2)
    assert.ok((await h.a.ok(h.ana, "GET", `/v1/chats/${h.chat}`)).chat.next, "it still waits")
    again.resolve()
    await until("the switch", async () => (await h.a.ok(h.ana, "GET", `/v1/chats/${h.chat}`)).chat.model.model === "mid")
    assert.ok(waiting(h.db(), h.chat) ?? inUse(h.db(), h.chat), "with a summary")
    assert.doesNotMatch(h.summaries(), /walnut/i)
  })

  test("once it is taken back, summaries have it again", async (t) => {
    const h = await long(t)
    await h.next()
    const f = await h.forget((await h.add("Never put walnuts in a recipe")).id)
    await h.next()
    assert.doesNotMatch(h.summaries(), /walnut/i)
    assert.equal((await h.undo(f.forget)).status, 200)
    await h.next()
    assert.match(h.a.ai.asked.at(-1)!.system, /"Never put walnuts in a recipe\."/)
  })
})

test("only a few files read what was said, so that nothing gets to a model past `readable`", () => {
  const src = path.join(import.meta.dirname, "../src")
  // Each of these gives it to a model only through `readable`, or shows it to the person whose it is. Those in kept/ only look up which files a message has, code/beside.ts which files a tool changed, admin.ts only which answers failed, events/waits.ts only when one ended, handback.ts only which step waits for the browser, and newer/work.ts only counts.
  const known = ["admin.ts", "answers.ts", "approvals.ts", "between.ts", "chats.ts", "code/adding.ts", "code/beside.ts", "code/tools.ts", "code/work.ts", "command-tool.ts", "context.ts", "events/tool.ts", "events/waits.ts", "follows/forget.ts", "follows/look.ts", "follows/pack.ts", "follows/store.ts", "follows/tasks.ts", "follows/tool.ts", "follows/wakes.ts", "handback.ts", "kept/forget.ts", "kept/rows.ts", "kept/store.ts", "kept/told.ts", "long/store.ts", "loops.ts", "memory/asks.ts", "memory/forget.ts", "memory/given.ts", "memory/known.ts", "memory/places.ts", "memory/queue.ts", "memory/readable.ts", "memory/search.ts", "memory/source.ts", "memory/store.ts", "memory/tools.ts", "newer/work.ts", "notices/send.ts", "notices/store.ts", "outside.ts", "profile.ts", "reader/ask.ts", "reader/follow.ts", "reader/notice.ts", "reader/next.ts", "reader/run.ts", "reader/summaries.ts", "schedules/follow.ts", "schedules/tool.ts", "shorter.ts", "skills/changed.ts", "skills/forget.ts", "skills/save.ts", "skills/use.ts", "tables.ts", "tasks.ts", "tasktools.ts", "together.ts", "tokens.ts", "turns.ts", "web/addresses.ts", "web/carries.ts", "web/pages.ts", "steps.ts", "waited.ts"]
  const found = (fs.readdirSync(src, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).filter((f) => f.endsWith(".ts"))
    .filter((f) => /\b(?:FROM|JOIN) (?:messages|parts|thoughts)\b/.test(fs.readFileSync(path.join(src, f), "utf8")))
  assert.deepEqual(found.filter((f) => !known.includes(f)), [], "Does this give a message to a model? Then read it through memory/readable.ts, and add the file here.")
})
