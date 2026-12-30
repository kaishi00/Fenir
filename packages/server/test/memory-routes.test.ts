// The routes of the memory page, and the button on a message.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseMemories, parseMemory, parseNext, type Memory } from "@fenir/protocol"
import { app } from "./app.ts"
import { spaceSteps } from "../src/tables.ts"

async function home(t: TestContext) {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern"), at = `/v1/bots/${bot.id}/memory`
  const add = async (text: string, more: object = {}): Promise<Memory> => parseMemory((await a.ok(ana, "POST", at, { id: randomUUID(), text, ...more })).memory)
  const page = async (query = ""): Promise<Memory[]> => parseMemories(await a.ok(ana, "GET", at + query))
  return { a, ana, bot, at, add, page }
}
const texts = (all: Memory[]) => all.map((m) => m.text)

test("the memory page: the newest first, a page at a time, or what matches", async (t) => {
  const { a, ana, at, add, page } = await home(t)
  for (let n = 1; n <= 60; n++) await add(n === 7 ? "Has a green canoe" : `Fact number ${n}`)
  const first = await a.ok(ana, "GET", at), next = parseNext(first)!
  assert.deepEqual([texts(parseMemories(first))[0], parseMemories(first).length], ["Fact number 60", 50])
  const rest = await a.ok(ana, "GET", `${at}?before=${next}`)
  assert.deepEqual([texts(parseMemories(rest)).at(-1), parseMemories(rest).length, parseNext(rest)], ["Fact number 1", 10, null])
  assert.deepEqual(texts(await page("?words=canoes")), ["Has a green canoe"])
  assert.deepEqual(await page("?words=submarine"), [])
  assert.equal((await a.call(ana, "GET", `${at}?before=made-up`)).status, 404)
})

test("the button on a message saves it with its source, once, and the next chat has it", { tags: ["memory.remember"] }, async (t) => {
  const { a, ana, bot, at, page } = await home(t), chat = await a.chat(ana, bot.id), id = randomUUID()
  await a.send(ana, chat, "say My sister Petra lives in Lisbon")
  await a.answered(ana, chat)
  const [message] = await a.messages(ana, chat)
  for (let i = 0; i < 2; i++) assert.deepEqual((({ created: _, ...m }) => m)(parseMemory((await a.ok(ana, "POST", at, { id, text: "Petra lives in Lisbon", message: message!.id })).memory)),
    { id, text: "Petra lives in Lisbon", basis: "said", chat, message: message!.id, about: null, applies: null, history: [] })
  assert.equal((await page()).length, 1)
  await a.send(ana, await a.chat(ana, bot.id), "say Where is Petra?")
  assert.match(a.ai.notes.at(-1)!.join(), /Petra lives in Lisbon/)
  // Another bot's message is none of this one's.
  const other = await a.chat(ana)
  await a.send(ana, other, "say Hello")
  assert.equal((await a.call(ana, "POST", at, { id: randomUUID(), text: "Hello", message: (await a.messages(ana, other))[0]!.id })).status, 404)
  for (const body of [{ text: "x" }, { id: randomUUID() }, { id: randomUUID(), text: 5 }, { id: randomUUID(), text: "x", message: {} }]) assert.equal((await a.call(ana, "POST", at, body)).status, 400)
  assert.equal((await a.call(ana, "POST", at, { id: randomUUID(), text: "password: letmein" })).status, 409)
})

test("a correction by hand keeps the old text as history, also when it is asked for twice", { tags: ["memory.correct"] }, async (t) => {
  const { a, ana, at, add, page } = await home(t), old = await add("Lives in Boston"), id = randomUUID()
  for (let i = 0; i < 2; i++) assert.equal((await a.ok(ana, "PATCH", `${at}/${old.id}`, { id, text: "Lives in Lyon" })).memory.id, id)
  const [now, ...none] = await page()
  assert.deepEqual([now!.text, now!.history.map((h) => h.text), none], ["Lives in Lyon", ["Lives in Boston"], []])
  assert.equal((await a.call(ana, "PATCH", `${at}/${old.id}`, { id: randomUUID(), text: "Lives in Rome" })).status, 409)
  assert.equal((await a.call(ana, "PATCH", `${at}/${randomUUID()}`, { id: randomUUID(), text: "Lives in Rome" })).status, 404)
})

test("what a bot just saved or corrected is taken back, and what it replaced holds again", { tags: ["memory.correct"] }, async (t) => {
  const { a, ana, bot, at, add, page } = await home(t), old = await add("Lives in Boston"), chat = await a.chat(ana, bot.id)
  const uses = async (input: object, text: string) => { a.ai.next.push({ name: "remember", input }); await a.send(ana, chat, text); return a.answered(ana, chat) }
  await a.send(ana, chat, "say Boston?") // so that the bot was shown it
  await a.answered(ana, chat)
  const m = await uses({ text: "Lives in Lyon", replaces: [`m-${old.id.slice(0, 8)}`], change: "We moved to Lyon" }, "We moved to Lyon"), did = m.did![0]!
  assert.ok(did.kind === "remembered" && !did.undone)
  // Told again: there is nothing new to take back.
  assert.equal((await uses({ text: "Lives in Lyon" }, "Lyon it is")).did, undefined)
  for (let i = 0; i < 2; i++) await a.ok(ana, "POST", `${at}/${did.memory}/undo`)
  assert.deepEqual((await page()).map((x) => [x.id, x.text, x.history]), [[old.id, "Lives in Boston", []]])
  assert.deepEqual((await a.messages(ana, chat)).find((x) => x.id === m.id && x.from === "model" && x.did)?.id, m.id)
  const shown = (await a.messages(ana, chat)).find((x) => x.id === m.id)!
  assert.deepEqual(shown.from === "model" && shown.did, [{ kind: "remembered", memory: did.memory, text: null, undone: true }])
  await a.send(ana, await a.chat(ana, bot.id), "say Boston or Lyon?")
  assert.doesNotMatch(a.ai.notes.at(-1)!.join(), /Lives in Lyon/)
  // One that was corrected since is history, and an older one that nobody just saved goes by forgetting.
  const next = await add("Lives in Rome"), { id } = (await a.ok(ana, "PATCH", `${at}/${next.id}`, { id: randomUUID(), text: "Lives in Milan" })).memory
  assert.equal((await a.call(ana, "POST", `${at}/${next.id}/undo`)).status, 409)
  await a.ok(ana, "POST", `${at}/${id}/undo`)
  assert.equal((await page())[0]!.text, "Lives in Rome")
  assert.equal((await a.call(ana, "POST", `${at}/${randomUUID()}/undo`)).status, 404)
})

test("taking a correction back leaves what was remembered before it", { tags: ["memory.correct"] }, async (t) => {
  const { a, ana, at, add, page } = await home(t), boston = await add("Lives in Boston"), lyon = await add("Lives in Lyon"), first = await add("Has a dog")
  const cat = (await a.ok(ana, "PATCH", `${at}/${first.id}`, { id: randomUUID(), text: "Has a cat" })).memory as Memory
  // Both are corrected to something that is there already.
  for (const [old, there] of [[boston, lyon], [lyon, cat]] as const) {
    const { memory } = await a.ok(ana, "PATCH", `${at}/${old.id}`, { id: randomUUID(), text: there.text })
    assert.equal(memory.id, there.id)
    if (old === boston) { // as if it was corrected before the server kept that
      const db = a.db(ana), step = spaceSteps.find((s) => s.name === "own-bots")!.sql
      db.prepare("UPDATE memories SET joined = NULL, created = created - 5000 WHERE id IN (?, ?)").run(old.id, there.id)
      db.exec(/^UPDATE memories SET joined.*;/m.exec(step)![0])
    }
    for (let i = 0; i < 2; i++) await a.ok(ana, "POST", `${at}/${there.id}/undo`)
    assert.deepEqual(texts(await page()).sort(), ["Has a cat", "Lives in Boston", "Lives in Lyon"])
  }
  assert.deepEqual((await page()).find((m) => m.id === cat.id)!.history.map((h) => h.text), ["Has a dog"], "what it replaced when it was made stays replaced")
})

test("every answer that names what was taken back is sent again, and its chat", { tags: ["memory.correct"] }, async (t) => {
  const { a, ana, bot, at } = await home(t), chat = await a.chat(ana, bot.id), kept = await a.fresh(ana)
  a.ai.next.push({ name: "remember", input: { text: "Lives in Lyon" } })
  await a.send(ana, chat, "I live in Lyon")
  const m = await a.answered(ana, chat), did = m.did![0]!, chats = async () => (await a.ok(ana, "GET", "/v1/chats")).chats.find((c: { id: string }) => c.id === chat).n as number
  assert.ok(did.kind === "remembered" && kept)
  const before = await chats()
  await a.ok(ana, "POST", `${at}/${did.memory}/undo`)
  const shown = (await a.messages(ana, chat)).find((x) => x.id === m.id)!
  assert.ok(shown.n > m.n && await chats() > before && shown.n !== await chats())
})

test("a download has every bot's memories with their history", async (t) => {
  const { a, ana, at, add } = await home(t), old = await add("Lives in Boston")
  await a.ok(ana, "PATCH", `${at}/${old.id}`, { id: randomUUID(), text: "Lives in Lyon # not a *heading*" })
  const { bots } = await a.ok(ana, "GET", "/v1/memory/download?as=json")
  assert.deepEqual(bots.map((b: any) => [b.name, b.memories.map((m: any) => [m.text, m.history.map((h: any) => h.text)])]), [["Fenir", []], ["Fern", [["Lives in Lyon # not a *heading*", ["Lives in Boston"]]]]])
  const { markdown } = await a.ok(ana, "GET", "/v1/memory/download?as=markdown")
  assert.match(markdown, /^# What Fenir's bots remember\n[^]*## Fern\n\n- Lives in Lyon # not a \*heading\* \(\d{4}-\d\d-\d\d\)\n  - Before: Lives in Boston \(\d{4}-\d\d-\d\d\)\n$/)
  // At any time, it is one day further in the first of these than in the second.
  const [east, west] = await Promise.all(["Pacific/Kiritimati", "Etc/GMT%2B12"].map(async (zone) => /\((.{10})\)/.exec((await a.ok(ana, "GET", `/v1/memory/download?as=markdown&zone=${zone}`)).markdown)![1]!))
  assert.ok(east! > west!)
  for (const wrong of ["as=pdf", "as=markdown&zone=Nowhere"]) assert.equal((await a.call(ana, "GET", `/v1/memory/download?${wrong}`)).status, 400)
})
