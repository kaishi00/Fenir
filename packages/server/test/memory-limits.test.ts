// What could do harm if it were missing goes along whenever it applies, or whenever nobody can tell, and never waits for room.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { openChats } from "../src/chats.ts"
import { give, leftOut, mostSerious } from "../src/memory/given.ts"
import { model } from "../src/memory/model.ts"
import { openMemory, type NewMemory } from "../src/memory/store.ts"
import { openServer, type Access } from "../src/storage.ts"
import { estimate } from "../src/tokens.ts"

function home(t: TestContext) {
  const server = openServer(folder(t)), chats = openChats(server), memory = openMemory(server, chats)
  t.after(async () => { await memory.close(); server.close() })
  let time = Date.now()
  const person = (name: string) => { const id = server.addPerson(name, "member"), a = server.access(id, server.personalSpace(id)); return { a, bot: chats.bots(a)[0]!, second: chats.makeBot(a, randomUUID(), { name: "Second" }) } }
  const say = (a: Access, chat: string, text: string) => { const id = randomUUID(); chats.open(a).prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, 0, ?, ?, 'person')").run(id, chat, ++time, text); return id }
  /** A direction in which nothing else points, as what something means. */
  const way = (i: number, ...more: number[]) => { const v = new Float32Array(512); for (const x of [i, ...more]) v[x] = 1 / Math.sqrt(1 + more.length); return v }
  const mean = (a: Access, id: string, v: Float32Array) => { chats.open(a).prepare("INSERT OR REPLACE INTO meanings (nr, model, vector) SELECT nr, ?, ? FROM memories WHERE id = ?").run(model, new Uint8Array(v.buffer), id) }
  const given = (a: Access, bot: { id: string; chat: string }, text: string, vectors?: Float32Array[], start = 0) => {
    const message = say(a, bot.chat, text)
    give(chats.open(a), { bot: bot.id, chat: bot.chat, message, text, start, ...(vectors ? { meant: { own: vectors } } : {}) })
    return chats.open(a).prepare("SELECT text FROM given WHERE message = ? ORDER BY nr").all(message).map((r) => r.text as string)
  }
  return { server, chats, memory, person, way, mean, given }
}
const limit = (text: string, o: Partial<NewMemory> = {}): NewMemory => ({ text, basis: "said", matters: "Meals. What should I cook?", ...o })
const has = (lines: string[], text: string) => lines.some((l) => l.includes(text))
const many = Array.from({ length: 40 }, (_, i) => `Has a dangerous allergy to substance number ${i + 1}, which was found in hospital`)

describe("what could do harm", { tags: ["memory.limits"] }, () => {
  test("goes along while nobody can tell what a message is about, past the room for the rest, which yields", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), some = many.slice(0, 18)
    for (let i = 0; i < 40; i++) h.memory.add(a, bot.id, limit(`Would rather not eat vegetable number ${i + 1} in the evening`))
    for (const x of some) h.memory.add(a, bot.id, limit(x, { serious: true }))
    const lines = h.given(a, bot, "Which vegetable for the evening?")
    assert.ok(estimate(lines.join("\n")) > 300, "there are more than the rest has room for")
    for (const x of some) assert.ok(has(lines, x), x)
    assert.ok(!lines.some((l) => l.includes("vegetable")), "what does no harm waits for room")
  })
  test("never grows past its own room, and says how many didn't fit", (t) => {
    const h = home(t), { a, bot } = h.person("Ana")
    for (const x of many) h.memory.add(a, bot.id, limit(x, { serious: true }))
    const lines = h.given(a, bot, "What should I cook?"), sent = lines.filter((l) => l.startsWith("- [m-"))
    assert.ok(sent.length > 10 && sent.length < 40, String(sent.length))
    assert.deepEqual(lines.filter((l) => !l.startsWith("- [m-")), [leftOut(40 - sent.length)])
    assert.ok(estimate(lines.join("\n")) <= mostSerious + 60)
  })
  test("sends the nearest first when not all fit", (t) => {
    const h = home(t), { a, bot } = h.person("Ana")
    for (const [i, x] of many.entries()) h.mean(a, h.memory.add(a, bot.id, limit(x, { serious: true })).memory.id, i === 17 ? h.way(1) : h.way(1, 2, 3, 4))
    assert.ok(h.given(a, bot, "one", [h.way(1)])[0]!.includes("number 18,"))
  })
  test("counts while its own meaning isn't there yet, and by what it is about once it is", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), nuts = h.memory.add(a, bot.id, limit("Is allergic to nuts", { serious: true })).memory
    assert.ok(has(h.given(a, bot, "one", [h.way(1)]), "nuts"))
    h.mean(a, nuts.id, h.way(2))
    assert.ok(!has(h.given(a, bot, "two", [h.way(1)], Date.now() + 1e6), "nuts"), "this is about something else")
    assert.ok(has(h.given(a, bot, "three", [h.way(2)], Date.now() + 1e6), "nuts"))
  })
  test("counts always if it doesn't say when", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), m = h.memory.add(a, bot.id, { text: "Must never get aspirin", basis: "said", serious: true }).memory
    h.mean(a, m.id, h.way(2))
    assert.ok(has(h.given(a, bot, "one", [h.way(1)]), "aspirin"))
  })
  test("is not pushed out by corrections or by what is nearer", (t) => {
    const h = home(t), { a, bot } = h.person("Ana")
    for (let i = 0; i < 12; i++) h.memory.add(a, bot.id, { text: `The garden plan number ${i} has tomatoes, beans, pumpkins and a very long hedge along the northern fence of the garden`, basis: "said" })
    h.memory.add(a, bot.id, limit("Is allergic to bees", { serious: true }))
    assert.ok(has(h.given(a, bot, "What is the garden plan with the tomatoes, beans and the hedge?"), "bees"))
  })
  test("stops counting as soon as it is corrected or forgotten, and its correction counts at once", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), old = h.memory.add(a, bot.id, limit("Is allergic to walnuts", { serious: true })).memory
    h.mean(a, old.id, h.way(2))
    const now = h.memory.replace(a, bot.id, [old.id], limit("Is allergic to almonds", { serious: true }), "it was almonds")
    const lines = h.given(a, bot, "one", [h.way(1)])
    assert.deepEqual([has(lines, "almonds"), lines.some((l) => /^- \[m-\w+\] Is allergic to walnuts/.test(l))], [true, false])
    h.memory.forget(a, bot.id, [now.id])
    assert.deepEqual(h.given(a, bot, "two"), [])
  })
  test("still counts when a correction says nothing about when it matters, and when a forget is taken back", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), old = h.memory.add(a, bot.id, limit("Is allergic to walnuts", { serious: true })).memory
    const now = h.memory.replace(a, bot.id, [old.id], { text: "Is allergic to all nuts", basis: "said" }, "to all nuts")
    h.mean(a, now.id, h.way(2))
    assert.deepEqual([has(h.given(a, bot, "one", [h.way(2)]), "all nuts"), h.given(a, bot, "two", [h.way(1)], Date.now() + 1e6)], [true, []])
    const { forget } = h.memory.forget(a, bot.id, [now.id])
    h.memory.undoForget(a, bot.id, forget)
    assert.ok(has(h.given(a, bot, "three", undefined, Date.now() + 1e6), "all nuts"))
  })
  test("is found for a short message by the one before it, which has to be nearer than the message itself", (t) => {
    const h = home(t), { a, bot } = h.person("Ana"), nuts = h.memory.add(a, bot.id, limit("Is allergic to nuts", { serious: true })).memory
    h.mean(a, nuts.id, h.way(2))
    /** As near to the memory as this. */
    const near = (x: number) => { const v = new Float32Array(512); v[2] = x; v[9] = Math.sqrt(1 - x * x); return v }
    const goes = (own: number, before?: number) => {
      const message = randomUUID()
      h.chats.open(a).prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, 0, ?, 'Can I have that?', 'person')").run(message, bot.chat, Date.now() + 2e6 + Math.floor(Math.random() * 1e6))
      return give(h.chats.open(a), { bot: bot.id, chat: bot.chat, message, text: "Can I have that?", start: Number.MAX_SAFE_INTEGER, meant: { own: [near(own)], before: before === undefined ? undefined : near(before) } }).went
    }
    assert.deepEqual([goes(0.17), goes(0.15), goes(0.15, 0.21), goes(0.15, 0.19)], [1, 0, 1, 0])
  })
  test("is said of one that is remembered already, and never holds a secret", (t) => {
    const h = home(t), { a, bot } = h.person("Ana")
    h.memory.add(a, bot.id, { text: "Is allergic to nuts", basis: "said" })
    assert.deepEqual(h.given(a, bot, "one"), [])
    assert.equal(h.memory.add(a, bot.id, limit("Is allergic to nuts", { serious: true })).known, true)
    assert.ok(has(h.given(a, bot, "two"), "nuts"))
    assert.throws(() => h.memory.add(a, bot.id, limit("Has a safe", { matters: "Money. The password: letmein1" })), /password manager/)
  })
  test("stays with its bot and its person", (t) => {
    const h = home(t), ana = h.person("Ana"), ben = h.person("Ben")
    h.memory.add(ana.a, ana.bot.id, limit("Is allergic to nuts", { serious: true }))
    assert.deepEqual([h.given(ana.a, ana.second, "one"), h.given(ben.a, ben.bot, "one")], [[], []])
  })
})
