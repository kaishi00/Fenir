// Something changed, and many old messages still say what was true before. An old
// decision that is taken for the one that holds is worse than none, so whatever
// a search finds of it says first what holds now, or is followed by that.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import type { Message } from "@fenir/protocol"
import type { Tool } from "../src/answers.ts"
import { app } from "./app.ts"

/** `old` and `now`: what only the one and the other say. `also`: other ways in which the old one was said. */
const cases = [
  { what: "a price", asked: "What does the boiler cost?", was: "The boiler costs £1,840", is: "The boiler costs £1,695", also: "Boiler quote: £1,840 with fitting", old: /1,840/, now: /1,695/ },
  { what: "a flight", asked: "When does the flight to Porto leave?", was: "The flight to Porto leaves at 6:55", is: "The flight to Porto leaves at 14:20", also: "Porto flight, 6:55, terminal 2", old: /6:55/, now: /14:20/ },
  { what: "a day", asked: "On which day do I water the ferns?", was: "Waters the ferns on Tuesday", is: "Waters the ferns on Thursday", also: "Ferns get their water on Tuesday", old: /Tuesday/, now: /Thursday/ },
  { what: "a distance", asked: "How far is the Sunday run?", was: "The Sunday run is 12 km", is: "The Sunday run is 20 km", also: "Sunday: run of 12 km along the river", old: /12 km/, now: /20 km/ },
  { what: "a measure", asked: "How much margin does the keel need?", was: "The keel needs a margin of 0.30 m", is: "The keel needs a margin of 0.45 m", also: "Keel margin set to 0.30 m in the plan", old: /0\.30/, now: /0\.45/ },
  { what: "a rule", asked: "Until when can a booking be canceled?", was: "Bookings can be canceled until 24 hours before", is: "Bookings can be canceled until 48 hours before", also: "Booking rules: canceled free until 24 hours before", old: /24 hours/, now: /48 hours/ },
  { what: "a way to work", asked: "How are commit messages written?", was: "Commit messages are written in German", is: "Commit messages are written in English", also: "Commit messages: short, and in German", old: /German/, now: /English/ },
]

/** `gives`: a line in the middle of what its tool gives. */
async function home(t: TestContext, gives = "") {
  const found: Tool = { name: "look_up", description: "Looks something up.", input: { type: "object", properties: { text: { type: "string" } } }, run: async () => ({ text: `${"Nothing of note.\n".repeat(40)}${gives}\n${"Nothing either.\n".repeat(40)}` }) }
  const a = await app(t, { memory: true, tools: [found] }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  const say = async (chat: string, text: string) => { await a.send(ana, chat, text); return await a.answered(ana, chat) as Extract<Message, { from: "model" }> }
  const uses = async (chat: string, name: string, input: object): Promise<string> => { a.ai.next.push({ name, input }); return (await say(chat, "Go on")).text }
  return { say, uses, open: () => a.chat(ana, bot.id) }
}
const passages = (found: string) => found.split("\n").filter((l) => l.startsWith("- [p-"))

describe("what changed", { tags: ["memory.correct"] }, () => {
  for (const c of cases) test(`${c.what}: nothing old is found without what holds now`, async (t) => {
    const h = await home(t, c.also), one = await h.open()
    await h.say(one, `say ${c.was}`)
    const code = /\[(m-[^\]]+)\]/.exec(await h.uses(one, "remember", { text: c.was, quote: c.was }))![1]
    for (let i = 0; i < 3; i++) await h.say(await h.open(), i ? "use look_up 1 it // say Fine" : `say ${c.also}`)
    await h.say(one, `say ${c.is}`)
    assert.match(await h.uses(one, "remember", { text: c.is, replaces: [code], change: c.is }), /^Saved/)
    const found = await h.uses(await h.open(), "search_memory", { words: c.asked }), lines = passages(found), stale = lines.filter((l) => c.old.test(l))
    assert.match(found.split("\n")[0]!, c.now) // the memory comes first
    assert.ok(stale.length >= 3, found)
    assert.ok(stale.some((l) => l.includes("what you got from look_up")), found)
    for (const l of stale) { const marked = l.indexOf("before this changed to"); assert.ok(marked > 0 && l.slice(marked).search(c.now) < l.slice(marked).search(c.old), l) }
    for (const l of lines) if (!c.old.test(l)) assert.doesNotMatch(l, /before this changed/)
    // So does what is read around one.
    const beside = passages(await h.uses(await h.open(), "search_memory", { around: /p-[^\]]+/.exec(stale.find((l) => l.includes("look_up"))!)![0], words: c.asked })).filter((l) => c.old.test(l))
    assert.ok(beside.length >= 1)
    for (const l of beside) assert.match(l, /before this changed to/)
  })

  test("another number about the same thing isn't taken for the old one", async (t) => {
    const h = await home(t), chat = await h.open()
    await h.say(await h.open(), "say The boiler of the neighbors costs £999")
    await h.say(chat, "say The boiler costs £1,840")
    const code = /\[(m-[^\]]+)\]/.exec(await h.uses(chat, "remember", { text: "The boiler costs £1,840", quote: "The boiler costs £1,840" }))![1]
    await h.say(chat, "say Boiler price: £1,695")
    await h.uses(chat, "remember", { text: "Boiler price: £1,695", replaces: [code], change: "Boiler price: £1,695" })
    const lines = passages(await h.uses(await h.open(), "search_memory", { words: "boiler costs" })), other = lines.filter((l) => l.includes("£999"))
    assert.ok(other.length > 0 && lines.some((l) => l.includes("1,840") && l.includes("before this changed")))
    for (const l of other) assert.doesNotMatch(l, /before this changed/)
  })

  test("what went back to what it was first isn't said to have changed", async (t) => {
    const h = await home(t), chat = await h.open(), [c] = cases
    await h.say(await h.open(), `say ${c!.also}`)
    let code: string | undefined
    for (const text of [c!.was, c!.is, c!.was]) {
      await h.say(chat, `say ${text}`)
      code = /\[(m-[^\]]+)\]/.exec(await h.uses(chat, "remember", { text, quote: text, ...(code ? { replaces: [code], change: text } : {}) }))![1]
    }
    const lines = passages(await h.uses(await h.open(), "search_memory", { words: c!.asked })).filter((l) => l.includes(c!.also))
    assert.ok(lines.length > 0)
    for (const l of lines) assert.doesNotMatch(l, /before this changed/)
  })

  for (const c of cases) test(`${c.what}: where nobody saved the change, the newest is there, and comes last`, async (t) => {
    const h = await home(t)
    for (let i = 0; i < 6; i++) { const chat = await h.open(); await h.say(chat, `say ${c.also}`); await h.say(chat, `say ${c.was}`) }
    await h.say(await h.open(), `say By the way: ${c.is.toLowerCase().replace("german", "German").replace("english", "English").replace("thursday", "Thursday")}, as we said at lunch after a long talk about other things`)
    const found = await h.uses(await h.open(), "search_memory", { words: c.asked }), lines = passages(found)
    assert.match(found, /oldest first\. A later one can have changed/)
    assert.ok(lines.some((l) => c.old.test(l)), found)
    assert.match(lines.at(-1)!, c.now)
    assert.ok(lines.findLastIndex((l) => c.old.test(l)) < lines.findIndex((l) => c.now.test(l)), found)
  })
})
