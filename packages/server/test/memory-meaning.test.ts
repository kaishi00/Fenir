// Search by meaning: what it finds, that nothing waits for it, that everything
// goes on without it, and that it keeps nothing of what is gone.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Message } from "@fenir/protocol"
import { folder, until } from "../../runner/test/helpers.ts"
import { openMeaning } from "../src/memory/meaning.ts"
import { openServer } from "../src/storage.ts"
import { together } from "../src/memory/near.ts"
import { piecesOf } from "../src/memory/model.ts"
import { app } from "./app.ts"
import { meaningStandIn } from "./meaning.ts"

type Answer = Extract<Message, { from: "model" }>
async function home(t: TestContext, o: Parameters<typeof meaningStandIn>[1] & { on?: boolean } = {}) {
  const files = await meaningStandIn(t, o), a = await app(t, { memory: true, meaning: files }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  const say = async (chat: string, text: string): Promise<Answer> => { await a.send(ana, chat, text); return a.answered(ana, chat) }
  const add = async (text: string, to = bot.id): Promise<string> => (await a.ok(ana, "POST", `/v1/bots/${to}/memory`, { id: randomUUID(), text })).memory.id
  const state = () => a.ok(ana, "GET", "/v1/meaning"), allow = (on: boolean) => a.ok(ana, "PUT", "/v1/meaning", { on })
  const count = () => Number(a.db(ana).prepare("SELECT count(*) AS n FROM meanings").get()!.n), has = (n: number) => until(`${n} meanings`, () => count() === n)
  /** What went along with a question in a new chat. */
  const note = async (text: string, of = bot.id) => { await say(await a.chat(ana, of), text); return a.ai.notes.at(-1)!.join("\n") }
  if (o.on ?? true) { await allow(true); await until("it to be ready", async () => (await state()).ready) }
  return { a, ana, bot, files, say, add, state, allow, count, has, note, folder: path.join(a.dir, "meaning"), open: () => a.chat(ana, bot.id) }
}

describe("search by meaning", { tags: ["memory.meaning"] }, () => {
  test("a memory in other words goes with a question, also one from before it was turned on and after a restart", async (t) => {
    const h = await home(t, { on: false })
    await h.add("Has a red canoe")
    assert.doesNotMatch(await h.note("What is my vessel?"), /canoe/)
    await h.allow(true)
    await h.has(1)
    assert.match(await h.note("What is my vessel?"), /Has a red canoe/)
    await h.a.stop(); await h.a.start()
    await until("it to be ready", async () => (await h.state()).ready)
    assert.match(await h.note("What is my vessel?"), /Has a red canoe/)
    assert.equal(h.files.asked.length, 2, "it wasn't downloaded again")
  })

  test("a bot finds it when it searches, and only its own", { tags: ["memory.own-bot"] }, async (t) => {
    const h = await home(t), other = h.a.bot(h.ana, "Moss")
    await h.add("Has a red canoe"); await h.add("Has a blue canoe", other.id)
    await h.has(2)
    h.a.ai.next.push({ name: "search_memory", input: { words: "vessel" } })
    const { text } = await h.say(await h.open(), "Go on")
    assert.match(text, /red canoe/)
    assert.doesNotMatch(text, /blue canoe/)
    assert.doesNotMatch(await h.note("What is my vessel?"), /blue canoe/)
  })

  test("at most three go along by meaning alone, and what shares words comes before them", () => {
    assert.deepEqual(together([7, 8], [1, 8, 2]).slice(0, 1), [8])
    assert.deepEqual(together([], [1, 2]), [1, 2])
  })
  test("three of many", async (t) => {
    const h = await home(t)
    for (let i = 0; i < 8; i++) await h.add(`Canoe number ${i}`)
    await h.has(8)
    assert.equal([...(await h.note("What is my vessel?")).matchAll(/Canoe number/g)].length, 3)
    h.a.ai.next.push({ name: "search_memory", input: { words: "vessel" } }) // the bot asked for these, so it gets more
    await h.a.send(h.ana, await h.open(), "Look for it")
    await until("the search", () => /Canoe number/.test(JSON.stringify(h.a.ai.asked.at(-1))))
    assert.equal(new Set(JSON.stringify(h.a.ai.asked.at(-1)!.messages.filter((m) => m.from === "tool")).match(/Canoe number \d/g)).size, 8)
  })

  for (const [how, word] of [["never answers", "hang"], ["fails", "fail"], ["breaks", "break"]] as const) test(`if it ${how}, the answer goes by words alone`, async (t) => {
    const h = await home(t)
    await h.add("Has a red canoe")
    await h.has(1)
    const got = await h.note(`Does my red ${word}ing vessel float?`)
    assert.match(got, /Has a red canoe/) // by "red"
    assert.equal((await h.a.messages(h.ana, (await h.a.db(h.ana).prepare("SELECT id FROM chats ORDER BY active DESC").get()!.id) as string)).at(-1)!.from, "model")
    if (word === "break") { assert.match((await h.state()).problem, /stopped working/); assert.match(await h.note("Is it red?"), /red canoe/) }
  })

  test("what is forgotten leaves no numbers, and nothing brings them back", { tags: ["memory.forget"] }, async (t) => {
    const h = await home(t), id = await h.add("Allergic to walnuts")
    await h.has(1)
    const { forget } = await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}/memory/${id}`)
    assert.equal(h.count(), 0)
    assert.doesNotMatch(await h.note("Can I eat pesto?"), /walnut/i)
    await h.a.ok(h.ana, "POST", `/v1/bots/${h.bot.id}/forgets/${forget}/undo`)
    await h.has(1)
    assert.match(await h.note("Can I eat pesto?"), /walnuts/)
  })

  test("a corrected memory isn't found any more", { tags: ["memory.correct"] }, async (t) => {
    const h = await home(t), id = await h.add("Has a red canoe")
    await h.has(1)
    await h.a.ok(h.ana, "PATCH", `/v1/bots/${h.bot.id}/memory/${id}`, { id: randomUUID(), text: "Has a blue canoe" })
    await h.has(2)
    const got = await h.note("What is my vessel?")
    assert.match(got, /blue canoe/)
    assert.doesNotMatch(got, /red canoe/)
  })

  test("turned off, its files are gone and words go on finding", async (t) => {
    const h = await home(t)
    await h.add("Has a red canoe")
    await h.has(1)
    assert.ok(fs.existsSync(h.folder))
    assert.deepEqual(await h.allow(false).then((s) => [s.on, s.ready]), [false, false])
    assert.ok(!fs.existsSync(h.folder))
    assert.match(await h.note("Is my canoe red?"), /red canoe/)
  })

  test("a memory that it fails on doesn't keep the others from their numbers", async (t) => {
    const h = await home(t, { on: false })
    await h.add("Has a red canoe")
    await h.add("Is afraid to fail")
    await h.allow(true)
    await h.has(1)
    assert.match(await h.note("What is my vessel?"), /red canoe/)
  })

  test("turned off and on at once, it is there again", async (t) => {
    const h = await home(t)
    await Promise.all([h.allow(false), h.allow(true), h.allow(false), h.allow(true)])
    await until("it to be ready", async () => (await h.state()).ready)
    const s = await h.state()
    assert.deepEqual([s.on, s.got === s.size, s.problem], [true, true, undefined])
    assert.deepEqual((fs.readdirSync(h.folder, { recursive: true }) as string[]).filter((f) => /one|two/.test(f)).length, 2)
  })

  test("a file that isn't the right one is never used", async (t) => {
    const h = await home(t, { on: false, answer: (name, data, res) => { if (name !== "two.onnx") return false; res.end(Buffer.alloc(data.length)); return true } })
    await h.allow(true)
    await until("it to say so", async () => (await h.state()).problem !== undefined)
    assert.equal((await h.state()).ready, false)
    assert.deepEqual(fs.readdirSync(h.folder, { recursive: true }).filter((f) => String(f).includes("two")), [])
    assert.equal((await h.say(await h.open(), "Hello")).state, "done")
  })

  test("it is on from the start, tries again by itself, and stays off once the owner says so", async (t) => {
    const server = openServer(folder(t)), owner = server.addPerson("Ana", "owner")
    let cut = true
    const files = await meaningStandIn(t, { answer: (_, __, res) => { if (cut) res.destroy(); return cut } }), open = () => openMeaning(server, { ...files, first: true, againMs: [20] })
    const first = open()
    await until("it to say so", () => first.state().problem !== undefined)
    cut = false
    await until("it to be ready", () => first.state().ready)
    await first.allow(owner, false)
    await first.close()
    const later = open()
    assert.deepEqual([later.state().on, later.state().ready], [false, false])
    await later.close()
    server.close()
  })

  test("a download that was cut off is taken up again, without what is there already", async (t) => {
    let cut = true
    const h = await home(t, { on: false, answer: (name, data, res) => { if (name !== "two.onnx" || !cut) return false; res.writeHead(200, { "content-length": data.length }); res.write(data.subarray(0, 100), () => res.destroy()); return true } })
    await h.allow(true)
    await until("it to say so", async () => (await h.state()).problem !== undefined)
    assert.deepEqual((fs.readdirSync(h.folder, { recursive: true }) as string[]).filter((f) => f.endsWith(".part")), [])
    cut = false
    await h.a.stop(); await h.a.start()
    await until("it to be ready", async () => (await h.state()).ready)
    assert.deepEqual(h.files.asked, ["one.mjs", "two.onnx", "two.onnx"])
  })

  test("after forgetting, the bot asks only about what means much the same, not about all that shares a word", async (t) => {
    const h = await home(t), one = await h.open()
    await h.say(one, "say The night bus is red")
    await h.say(one, "say My trumpet needs oil at night")
    await h.add("Plays the brass at night")
    await h.add("Practises the trumpet at night")
    await h.add("Works at night")
    await h.has(3)
    const { id } = h.a.db(h.ana).prepare("SELECT id FROM memories WHERE text LIKE '%brass%'").get()!
    h.a.ai.next.push({ name: "remember", input: { forget: [`m-${(id as string).slice(0, 8)}`], text: "Plays the brass at night" } })
    await h.say(await h.open(), "Forget the brass")
    const marked = h.a.ai.notes.at(-1)!.join("\n").split("\n").filter((l) => l.endsWith("like what you just forgot"))
    assert.deepEqual([marked.length, marked.some((l) => l.includes("Practises the trumpet")), marked.some((l) => l.includes("trumpet needs oil"))], [2, true, true])
  })

  test("what the bot calls it doesn't count when a memory says it", async (t) => {
    const h = await home(t)
    await h.add("Plays the brass at night")
    await h.add("Keeps the canoe locked at night")
    await h.add("Works at night")
    await h.has(3)
    const { id } = h.a.db(h.ana).prepare("SELECT id FROM memories WHERE text LIKE '%brass%'").get()!
    h.a.ai.next.push({ name: "remember", input: { forget: [`m-${(id as string).slice(0, 8)}`], text: "Asked to forget the vessel at night" } })
    await h.say(await h.open(), "Forget the brass")
    assert.ok(!h.a.ai.notes.at(-1)!.join("\n").includes("like what you just forgot"))
  })

  test("with an old message among what goes, what the bot calls it does count", async (t) => {
    const h = await home(t), one = await h.open()
    await h.say(one, "My kayak is in the shed")
    await h.add("Plays the brass at night")
    await h.add("Keeps the canoe locked at night")
    await h.add("Works at night")
    await h.has(3)
    const { id } = h.a.db(h.ana).prepare("SELECT id FROM memories WHERE text LIKE '%brass%'").get()!, old = h.a.db(h.ana).prepare("SELECT id FROM messages WHERE text LIKE '%kayak%' AND sender = 'person'").get()!
    h.a.ai.next.push({ name: "remember", input: { forget: [`m-${(id as string).slice(0, 8)}`, `p-${(old.id as string).slice(0, 8)}`], text: "Has a kayak and plays the brass at night" } })
    await h.say(await h.open(), "Forget the brass and the kayak")
    const marked = h.a.ai.notes.at(-1)!.join("\n").split("\n").filter((l) => l.endsWith("like what you just forgot"))
    assert.deepEqual([marked.length, marked.some((l) => l.includes("canoe"))], [1, true])
  })

  test("what another model needed goes, and every memory gets the numbers of this one", async (t) => {
    const h = await home(t), old = path.join(h.folder, "0123456789abcdef"), db = () => h.a.db(h.ana)
    await h.add("Has a canoe")
    await h.has(1)
    db().exec("UPDATE meanings SET model = 'another', vector = x'00000000'")
    fs.mkdirSync(old)
    fs.writeFileSync(path.join(old, "model.onnx"), "x")
    await h.a.stop(); await h.a.start()
    await until("the new numbers", async () => { await h.state(); await h.a.ok(h.ana, "GET", "/v1/bots"); return db().prepare("SELECT 1 FROM meanings WHERE model <> 'another'").get() !== undefined })
    assert.equal(h.count(), 1)
    assert.deepEqual([fs.existsSync(old), fs.readdirSync(h.folder).length], [false, 1])
    assert.match(await h.note("What is my vessel?"), /canoe/)
  })

  test("a text is taken apart as the model learned it", () => {
    // What was learned first has the lower number, so "ab" and "c" win over "a" and "bc".
    const words = new Map(["<bos>", "<eos>", "<unk>", "\u2581", "a", "b", "c", "ab", "bc", "abc", "\u2581abc", "\u6771", "<0xC3>", "<0xA9>"].map((w, i) => [w, i]))
    assert.deepEqual(piecesOf(words, " abc \n ab\u6771"), [0, 10, 3, 7, 11, 1])
    assert.deepEqual(piecesOf(words, "\u00e9 z"), [0, 3, 12, 13, 3, 2, 1])
    assert.equal(piecesOf(words, "a ".repeat(1000)).length, 512)
  })
})
