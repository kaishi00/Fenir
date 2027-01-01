// People's own bots: who they are, what each request says of that, and what is left of one that was deleted.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { personalities, shapes, type Bot, type Carried, type Message, type Version } from "@fenir/protocol"
import { DatabaseSync } from "node:sqlite"
import path from "node:path"
import { folder, until } from "../../runner/test/helpers.ts"
import { openMemory } from "../src/memory/store.ts"
import { openChats } from "../src/chats.ts"
import { spaceSteps } from "../src/tables.ts"
import { app, model, type App, type Device } from "./app.ts"

const change = async (a: App, d: Device, bot: string, body: object): Promise<Bot> => (await a.ok(d, "PATCH", `/v1/bots/${bot}`, body)).bot
/** Says something, and gives the system prompt that went with it. */
async function told(a: App, d: Device, chat: string, text = "say Hi"): Promise<string> {
  await a.send(d, chat, text)
  await a.answered(d, chat)
  return a.ai.asked.at(-1)!.system
}
const count = (text: string, part: string) => text.split(part).length - 1
const setup = async (t: TestContext) => { const a = await app(t), ana = a.person("Ana", "owner"), [fenir] = await a.bots(ana) as [Bot]; return { a, ana, fenir } }

describe("the order of a person's bots", { tags: ["bot.order"] }, () => {
  const order = async (a: App, d: Device, bots: string[]) => (await a.ok(d, "PUT", "/v1/bots/order", { bots })).bots.map((b: Bot) => b.name) as string[], names = async (a: App, d: Device) => (await a.bots(d)).map((b) => b.name)
  const three = async (t: TestContext) => {
    const s = await setup(t), ids: Record<string, string> = { Fenir: s.fenir.id }
    for (const name of ["Kiko", "Nova"]) ids[name] = (await s.a.ok(s.ana, "POST", "/v1/bots", { id: randomUUID(), name })).bot.id
    return { ...s, ids }
  }

  test("they stand as the person put them, and a new one comes last", async (t) => {
    const { a, ana, ids } = await three(t)
    assert.deepEqual(await names(a, ana), ["Fenir", "Kiko", "Nova"])
    assert.deepEqual(await order(a, ana, [ids.Nova!, ids.Fenir!, ids.Kiko!]), ["Nova", "Fenir", "Kiko"])
    await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Luna" })
    assert.deepEqual(await names(a, ana), ["Nova", "Fenir", "Kiko", "Luna"])
    await a.ok(ana, "DELETE", `/v1/bots/${ids.Fenir}`, { name: "Fenir" })
    assert.deepEqual(await names(a, ana), ["Nova", "Kiko", "Luna"])
  })

  test("an order from a device that doesn't know of all of them loses none, and the same again changes nothing", async (t) => {
    const { a, ana, ids } = await three(t)
    assert.deepEqual(await order(a, ana, [ids.Kiko!, randomUUID(), ids.Kiko!]), ["Kiko", "Fenir", "Nova"])
    const before = await a.bots(ana)
    await order(a, ana, [ids.Kiko!, ids.Fenir!, ids.Nova!])
    assert.deepEqual(await a.bots(ana), before)
    for (const bots of [undefined, "Kiko", [1], ["a/b"]]) assert.equal((await a.call(ana, "PUT", "/v1/bots/order", { bots })).status, 400)
  })

  test("what a model reads of the others doesn't change with it", async (t) => {
    const { a, ana, fenir, ids } = await three(t), asked = async () => { await a.send(ana, fenir.chat, "say Hi"); await a.answered(ana, fenir.chat); return JSON.stringify(a.ai.asked.at(-1)!.tools) }
    const before = await asked()
    assert.match(before, /Kiko, Nova/)
    await order(a, ana, [ids.Nova!, ids.Kiko!, fenir.id])
    assert.equal(await asked(), before)
  })
})

describe("a person's own bots", { tags: ["bot.make"] }, () => {
  test("one is made once, with what was asked for, and answers as that", async (t) => {
    const { a, ana, fenir } = await setup(t), id = randomUUID()
    await change(a, ana, fenir.id, { model: { ...model, effort: "low" } })
    const want = { id, name: "  Kiko ", personality: "You are a fox.\r\n\r\n- Be sly.\n", instructions: "Help with the garden.", face: { shape: "frog", color: null } }
    const { bot } = await a.ok(ana, "POST", "/v1/bots", want)
    assert.deepEqual({ ...bot, n: 0, chat: "", created: 0 }, { id, n: 0, name: "Kiko", model: { ...model, effort: "low" }, chat: "", created: 0, personality: "You are a fox.\n\n- Be sly.", instructions: "Help with the garden.", face: want.face, notices: true, web: true, browser: false, commands: "contained", administers: false })
    await change(a, ana, id, { name: "Kiki" })
    assert.equal((await a.ok(ana, "POST", "/v1/bots", want)).bot.name, "Kiki", "asked again after a lost connection, it stays as it is")
    assert.deepEqual((await a.bots(ana)).map((b) => b.name), ["Fenir", "Kiki"])
    const system = await told(a, ana, bot.chat)
    assert.ok(system.endsWith("\n\nYour name is Kiki.\n\n# Who you are\n\nYou are a fox.\n\n- Be sly.\n\n# What you are for\n\nHelp with the garden."), system)
    // With nothing but a name, there is nothing but the name.
    const plain = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Kiki", face: null })).bot as Bot
    assert.deepEqual([plain.personality, plain.instructions, plain.face], ["", "", null])
    assert.ok((await told(a, ana, plain.chat)).endsWith("\n\nYour name is Kiki."))
  })

  test("its texts can be as long as they need to be, and the model gets all of them", { tags: ["bot.texts"] }, async (t) => {
    const { a, ana } = await setup(t), long = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word} ${i}.`).join(" ")
    const texts = { personality: long("Kind", 2000), instructions: long("Plan", 9000) }, profile = long("Fact", 4000)
    const big = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Kiki", face: null, model: { account: "stand-in", model: "stand-in" }, ...texts })).bot as Bot
    await a.ok(ana, "PUT", "/v1/profile", { text: profile })
    assert.deepEqual([big.personality, big.instructions], [texts.personality, texts.instructions])
    const sent = await told(a, ana, big.chat)
    for (const text of [texts.personality, texts.instructions, profile]) assert.ok(sent.includes(text))
  })

  test("texts that leave a model no room say so, and say what to do, and nothing of them is cut", { tags: ["bot.texts"] }, async (t) => {
    const { a, ana, fenir } = await setup(t), instructions = "Plan our meals. ".repeat(600).trim()
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions, model: { account: "stand-in", model: "stand-in-small" } })
    const sent = await a.call(ana, "POST", `/v1/chats/${fenir.chat}/messages`, { id: randomUUID(), text: "Hi" })
    assert.equal(sent.status, 409)
    assert.match(JSON.stringify(sent.body), /What Fenir is told about itself and about you takes about [\d,]+ tokens, and Small stand-in has room for 1,320\. Make those texts shorter, or choose a model with more room\./)
    assert.equal(a.ai.asked.length, 0)
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { model: { account: "stand-in", model: "stand-in" } })
    assert.ok((await told(a, ana, fenir.chat)).includes(instructions))
  })

  test("what goes with each message beside its texts is said for each bot, in the provider's own measure once it counted", { tags: ["bot.texts"] }, async (t) => {
    const { a, ana, fenir } = await setup(t), room = async (query = "") => (await a.ok(ana, "GET", `/v1/room${query}`)).bots as Carried[]
    assert.deepEqual(await room(), [], "without a model there is nothing to say")
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { model: { account: "stand-in", model: "stand-in" } })
    const [one] = await room()
    assert.deepEqual([one!.bot, one!.rate, one!.rest > 300], [fenir.id, null, true])
    await a.send(ana, fenir.chat, "say Hi")
    await a.answered(ana, fenir.chat)
    a.db(ana).prepare("UPDATE requests SET raw = 1000, input = 1300, counted = 'final'").run()
    assert.deepEqual((await room()).map((b) => [b.rate, b.judged]), [[1.3, 1.3]])
    a.db(ana).prepare("UPDATE requests SET input = 800").run()
    assert.deepEqual((await room()).map((b) => [b.rate, b.judged]), [[0.8, 1]], "Fenir never counts on texts taking less than it estimates")
    // An answer's request that was counted says nothing once it asked again and that wasn't counted, as when a message is sent.
    a.db(ana).exec("UPDATE requests SET input = 1500; INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started, raw, state, ended) SELECT 'later', chat, message, account, model, purpose, estimate, started + 1, raw, 'failed', ended FROM requests LIMIT 1")
    assert.deepEqual((await room()).map((b) => b.judged), [1])
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions: "Plan our meals. ".repeat(50), model: { account: "stand-in", model: "stand-in-small" } })
    const [small] = await room()
    assert.deepEqual([small!.room, small!.rate, small!.rest], [1320, null, one!.rest], "its own texts aren't in the rest, and another model wasn't counted yet")
    assert.deepEqual((await room("?account=stand-in&model=stand-in-small")).map((b) => [b.bot, b.room]), [[null, 1320]], "for one that isn't made yet")
    const ben = a.person("Ben")
    assert.equal((await a.ok(ben, "GET", "/v1/room")).bots.some((b: Carried) => b.bot === fenir.id), false)
  })

  test("a session says it for its own model, and a bot that isn't made yet for itself and not for one that there is", { tags: ["bot.texts"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), [fenir] = await a.bots(ana) as [Bot], room = async (query: string) => ((await a.ok(ana, "GET", `/v1/room?${query}`)).bots as Carried[])[0]!
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { model: { account: "stand-in", model: "stand-in" } })
    const chat = (await a.ok(ana, "POST", "/v1/chats", { id: randomUUID(), bot: fenir.id, model: { account: "stand-in", model: "stand-in-small" } })).chat.id as string
    assert.deepEqual([(await room(`chat=${fenir.chat}`)).model.model, (await room(`chat=${chat}`)).model.model, (await room(`chat=${chat}`)).room], ["stand-in", "stand-in-small", 1320])
    const fresh = await room("account=stand-in&model=stand-in"), had = await a.ok(ana, "GET", "/v1/bots")
    await a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [fenir.id], name: "meals", description: "For planning a week of meals", instructions: "Plan it." })
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { web: false })
    assert.deepEqual(await room("account=stand-in&model=stand-in"), fresh)
    assert.equal((await a.ok(ana, "GET", "/v1/bots")).bots.length, had.bots.length, "and none was made for it")
    const made = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Kiki", face: null, model: { account: "stand-in", model: "stand-in" } })).bot as Bot
    assert.ok(Math.abs((await room(`chat=${made.chat}`)).rest - fresh.rest) <= 1, "it was right")
  })

  test("a message that is too long itself is what is named, however long the texts are", { tags: ["bot.texts"] }, async (t) => {
    const { a, ana, fenir } = await setup(t)
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions: "Plan our meals. ".repeat(200).trim(), model: { account: "stand-in", model: "stand-in-small" } })
    const sent = await a.call(ana, "POST", `/v1/chats/${fenir.chat}/messages`, { id: randomUUID(), text: "Long ".repeat(2000) })
    assert.match(JSON.stringify(sent.body), /This message is too long for Small stand-in/)
  })

  test("a very long text can be changed again", { tags: ["bot.texts"] }, async (t) => {
    const { a, ana, fenir } = await setup(t), was = "Plan it. ".repeat(70_000).trim()
    await a.ok(ana, "PUT", "/v1/profile", { text: was, was: "" })
    assert.equal((await a.ok(ana, "PUT", "/v1/profile", { text: `${was} Now.`, was })).text, `${was} Now.`)
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions: was })
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions: `${was} Now.`, was: { instructions: was } })
  })

  test("the list of a bot's skills counts as well", { tags: ["bot.texts"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), [fenir] = await a.bots(ana) as [Bot], rest = async () => ((await a.ok(ana, "GET", "/v1/room")).bots as Carried[])[0]!.rest
    await a.ok(ana, "PATCH", `/v1/bots/${fenir.id}`, { model: { account: "stand-in", model: "stand-in" } })
    const add = (name: string, description: string) => a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots: [fenir.id], name, description, instructions: "Plan it." })
    await add("meals", "For meals")
    const short = await rest()
    await add("trips", "For planning a trip by train")
    assert.ok(await rest() > short, "its line in the list goes along with every message")
  })

  test("what isn't valid is refused, and changes nothing", async (t) => {
    const { a, ana, fenir } = await setup(t), make = (o: object) => a.call(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Kiko", ...o })
    for (const [o, status] of [[{ name: " " }, 409], [{ name: "a\nb" }, 409], [{ name: "x".repeat(41) }, 409], [{ name: undefined }, 400], [{ personality: "a\npassword: letmein" }, 409], [{ instructions: 5 }, 400],
      [{ face: { shape: "dragon", color: "ice" } }, 400], [{ face: { shape: "wolf" } }, 400], [{ face: { shape: "fox", color: "amber" } }, 400], [{ notices: 1 }, 400], [{ id: "../up" }, 400]] as const) {
      assert.equal((await make(o)).status, status, JSON.stringify(o).slice(0, 60))
      if (!("id" in o)) assert.equal((await a.call(ana, "PATCH", `/v1/bots/${fenir.id}`, o)).status, "name" in o && o.name === undefined ? 400 : status, JSON.stringify(o).slice(0, 60))
    }
    assert.deepEqual(await a.bots(ana), [fenir])
  })

  test("a change is in the next request of its Bot Chat and its sessions, and in none of another bot", async (t) => {
    const { a, ana, fenir } = await setup(t), other = a.bot(ana, "Kiko"), session = await a.chat(ana, fenir.id)
    await change(a, ana, fenir.id, { model })
    for (const chat of [fenir.chat, session, other.chat]) await told(a, ana, chat)
    const bot = await change(a, ana, fenir.id, { personality: "Talk like a pirate.", instructions: "Plan the boat." })
    assert.deepEqual([bot.personality, bot.instructions, bot.model, bot.face], ["Talk like a pirate.", "Plan the boat.", { ...model }, { shape: "wolf", color: null }])
    for (const chat of [fenir.chat, session]) {
      const system = await told(a, ana, chat)
      assert.deepEqual([count(system, "Talk like a pirate."), count(system, "Plan the boat."), count(system, "You are calm")], [1, 1, 0])
    }
    assert.ok(!/pirate|boat|calm/.test(await told(a, ana, other.chat)))
  })

  test("another device's change isn't overwritten by one that began before it", async (t) => {
    const { a, ana, fenir } = await setup(t), was = { instructions: "" }
    await change(a, ana, fenir.id, { instructions: "From the phone", was })
    const late = await a.call(ana, "PATCH", `/v1/bots/${fenir.id}`, { instructions: "From the laptop", name: "Other", was })
    assert.equal(late.status, 409)
    assert.match(late.body.error, /another device/)
    await change(a, ana, fenir.id, { instructions: "From the phone", was }) // the same again, after a lost connection
    assert.deepEqual((await a.bots(ana)).map((b) => [b.name, b.instructions]), [["Fenir", "From the phone"]])
    await change(a, ana, fenir.id, { instructions: "Both", was: { instructions: "From the phone" } })
    assert.equal((await a.bots(ana))[0]!.instructions, "Both")
  })

  test("a password doesn't get into what goes with every message", async (t) => {
    const { a, ana, fenir } = await setup(t)
    for (const field of ["personality", "instructions"]) {
      assert.equal((await a.call(ana, "PATCH", `/v1/bots/${fenir.id}`, { [field]: "Help guests.\nThe password: letmein1" })).status, 409)
      assert.equal((await a.call(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Porter", [field]: "The password: letmein1" })).status, 409)
    }
    // One from before is in nobody's way.
    a.db(ana).prepare("UPDATE bots SET instructions = 'The password: letmein1' WHERE id = ?").run(fenir.id)
    await change(a, ana, fenir.id, { name: "Fern", instructions: "The password: letmein1" })
    assert.deepEqual((await a.bots(ana)).map((b) => b.name), ["Fern"])
  })

  test("the last 20 versions of each text are kept, and putting one back is a change like any other", async (t) => {
    const { a, ana, fenir } = await setup(t), versions = async (field: "personality" | "instructions"): Promise<Version[]> => (await a.ok(ana, "GET", `/v1/bots/${fenir.id}/versions`))[field]
    assert.deepEqual([await versions("personality"), await versions("instructions")], [[], []])
    for (let i = 1; i <= 23; i++) await change(a, ana, fenir.id, { instructions: `Version ${i}` })
    await change(a, ana, fenir.id, { instructions: "Version 23", name: "Same text" })
    assert.deepEqual((await versions("instructions")).map((v) => v.text), Array.from({ length: 20 }, (_, i) => `Version ${22 - i}`))
    await change(a, ana, fenir.id, { instructions: "Version 10" })
    const now = (await versions("instructions")).map((v) => v.text)
    assert.deepEqual([now[0], now.includes("Version 10"), now.length], ["Version 23", false, 20])
    await change(a, ana, fenir.id, { personality: "" })
    assert.deepEqual((await versions("personality")).map((v) => v.text), [personalities[0].text])
  })

  test("a bot is changed and deleted while others are answering, and theirs go on", async (t) => {
    const { a, ana, fenir } = await setup(t), ben = a.person("Ben"), kiko = a.bot(ana, "Kiko"), theirs = await a.chat(ben), mine = await a.chat(ana, fenir.id), long = "one two three four five six seven eight nine ten"
    for (const [d, chat] of [[ben, theirs], [ana, mine], [ana, kiko.chat]] as const) await a.send(d, chat, `slow ${long}`)
    await until("words from all", async () => (await Promise.all([a.messages(ben, theirs), a.messages(ana, mine), a.messages(ana, kiko.chat)])).every((m) => m.at(-1)!.text))
    await change(a, ana, kiko.id, { personality: "Someone else" })
    await a.ok(ana, "DELETE", `/v1/bots/${kiko.id}`, { name: "Kiko" })
    for (const [d, chat] of [[ben, theirs], [ana, mine]] as const) assert.deepEqual([(await a.answered(d, chat)).text, (await a.answered(d, chat)).state], [long, "done"])
    assert.deepEqual(a.db(ana).prepare("SELECT state FROM requests WHERE chat = ?").all(kiko.chat).map((r) => r.state), ["stopped"])
    assert.equal((await a.call(ana, "GET", `/v1/chats/${kiko.chat}/messages`)).status, 404)
  })

  test("deleting one needs its name, and the last one stays", async (t) => {
    const { a, ana, fenir } = await setup(t), kiko = a.bot(ana, "Kiko"), remove = (bot: string, body: object) => a.call(ana, "DELETE", `/v1/bots/${bot}`, body)
    assert.deepEqual([(await remove(kiko.id, { name: "kiko!" })).status, (await remove(kiko.id, {})).status, (await a.bots(ana)).length], [409, 400, 2])
    assert.equal((await remove(kiko.id, { name: " Kiko " })).status, 200)
    assert.equal((await remove(kiko.id, { name: "Kiko" })).status, 404)
    assert.match((await remove(fenir.id, { name: "Fenir" })).body.error, /only bot/)
    assert.deepEqual((await a.call(ana, "POST", "/v1/bots", { id: kiko.id, name: "Kiko" })).body, { error: "This bot was deleted." })
    // The first one can go too, and doesn't come back.
    const next = a.bot(ana, "Rufus")
    assert.equal((await remove(fenir.id, { name: "Fenir" })).status, 200)
    await a.stop(); await a.start()
    assert.deepEqual((await a.bots(ana)).map((b) => b.id), [next.id])
  })

  test("nothing of a deleted bot is left in any table, whichever there are", async (t) => {
    const { a, ana, fenir } = await setup(t), kiko = a.bot(ana, "Kiko"), chats = [kiko.chat, await a.chat(ana, kiko.id)], mark = "marigold"
    const memory = openMemory(a.server, openChats(a.server)), at = a.server.access(ana.person, ana.space)
    await change(a, ana, kiko.id, { personality: `${mark} one`, instructions: `${mark} two` })
    await change(a, ana, kiko.id, { personality: `${mark} three`, instructions: `${mark} four` })
    for (const [i, chat] of chats.entries()) {
      await a.send(ana, chat, `say ${mark}`)
      await a.answered(ana, chat)
      await a.send(ana, chat, `end early ${mark}`)
      await a.answered(ana, chat)
      const [{ id: message }] = await a.messages(ana, chat) as Message[] as [Message]
      memory.add(at, kiko.id, { text: `${mark} in ${["the first", "the second"][i]}`, basis: "said", chat, message, quote: mark }) // without the ID of the chat, which sometimes looks like a card number
    }
    await memory.search(at, kiko.id, mark) // which puts them into the index
    t.after(() => memory.close())
    a.server.space(at).prepare("INSERT INTO suggestions (id, bot, chat, field, line) VALUES ('s', ?, ?, 'profile', ?)").run(kiko.id, chats[0]!, mark)
    const db = a.db(ana), tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name as string)
    /** The tables that hold any of these. */
    const holding = (...what: string[]) => tables.filter((table) => db.prepare(`SELECT * FROM "${table}"`).all().some((row) => { const all = Object.values(row).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v))).join(" "); return what.some((w) => all.includes(w)) }))
    assert.ok(["bots", "chats", "messages", "memories", "versions", "suggestions"].every((x) => holding(kiko.id, mark, ...chats).includes(x)), "it finds them")
    assert.ok(holding(mark).length > 5)
    await a.ok(ana, "DELETE", `/v1/bots/${kiko.id}`, { name: "Kiko" })
    await until("the index", async () => { await memory.search(at, fenir.id, mark); return !db.prepare("SELECT 1 FROM to_unindex").get() })
    assert.deepEqual(holding(mark), [])
    assert.deepEqual(holding(kiko.id), ["gone_bots"])
    assert.deepEqual(holding(...chats), ["requests"], "what they cost stays")
    assert.deepEqual((await a.bots(ana)).map((b) => b.id), [fenir.id])
  })

  test("an app that was away while a bot was deleted doesn't show it any more", async (t) => {
    for (const mostMissed of [200, 0]) {
      const a = await app(t, { mostMissed }), ana = a.person("Ana", "owner"), kiko = a.bot(ana, "Kiko"), chat = await a.chat(ana, kiko.id)
      await told(a, ana, chat)
      const f = a.follow(ana, { state: await a.fresh(ana) })
      await f.has("start")
      await f.cut()
      await change(a, ana, kiko.id, { name: "Kiki" })
      await a.ok(ana, "DELETE", `/v1/bots/${kiko.id}`, { name: "Kiki" })
      await a.stop(); await a.start()
      const back = a.follow(ana, { after: f.place!, state: f.state })
      await back.has(mostMissed === 0 ? "far-behind" : "bot-gone")
      assert.deepEqual([Object.values(back.state.bots).map((b) => b.name), Object.values(back.state.chats).map((c) => c.bot).includes(kiko.id), back.state.messages[chat]], [["Fenir"], false, undefined])
      await back.cut()
    }
  })
})

describe("a bot's personality", { tags: ["bot.personality"] }, () => {
  test("it is in every request of a Bot Chat that left out nearly all of its messages, once and in the same place", async (t) => {
    const { a, ana, fenir } = await setup(t), own = "You are a lighthouse keeper. Speak of the sea."
    await change(a, ana, fenir.id, { model: { ...model, model: "stand-in-small" }, personality: own })
    const all = new Set<string>()
    for (let n = 0; n < 50; n++) all.add(await told(a, ana, fenir.chat, `no count ${`Message ${n} `.repeat(30)}`))
    // What changes is only the summary of what was left out, which comes after it.
    const systems = [...all], begins = (s: string) => s.slice(0, s.indexOf(own) + own.length)
    assert.deepEqual([new Set(systems.map(begins)).size, new Set(systems.map((s) => count(s, own)))], [1, new Set([1])])
    assert.ok(systems.some((s) => s.indexOf("<summary>") > s.indexOf(own)))
    assert.ok(a.ai.asked.at(-1)!.messages.length < 20)
  })

  test("the starting points fit, and look alike", () => {
    for (const { id, text } of personalities) if (id !== "blank") {
      assert.ok(Buffer.byteLength(text) / 4 <= 300, `${id}: ${Buffer.byteLength(text) / 4} tokens`)
      assert.match(text, /^You are [^\n]+\n(\n- [^\n]+)(\n- [^\n]+){8}$/, id)
    }
  })

  test("bots from before get what a first bot starts with if they are called Fenir, and apps hear of it", (t) => {
    const db = new DatabaseSync(path.join(folder(t), "old.db")), step = spaceSteps.findIndex((s) => s.name === "own-bots")
    for (const s of spaceSteps.slice(0, step)) db.exec(s.sql)
    for (const [i, name] of ["Fenir", "Kiko"].entries()) db.prepare("INSERT INTO bots (id, n, name, created) VALUES (?, ?, ?, 1)").run(`b${i}`, i + 1, name)
    db.exec("UPDATE counter SET n = 7")
    db.exec(spaceSteps[step]!.sql)
    assert.deepEqual(db.prepare("SELECT n, personality, shape, notices FROM bots").all().map((r) => Object.values(r)), [[8, personalities[0].text, "wolf", 1], [9, "", null, 1]])
    assert.equal(db.prepare("SELECT n FROM counter").get()!.n, 9)
    db.close()
  })

  test("a flat shape from before becomes the nearest drawn face, a letter keeps its color, and apps hear of it", (t) => {
    const db = new DatabaseSync(path.join(folder(t), "old.db")), step = spaceSteps.findIndex((s) => s.name === "drawn-faces"), before = ["wolf", "fox", "cat", "owl", "bear", "hare", "fish", "leaf", "flame", "moon", "peak"]
    for (const s of spaceSteps.slice(0, step)) db.exec(s.sql)
    for (const [i, shape] of [...before, "letter", null].entries()) db.prepare("INSERT INTO bots (id, n, name, created, shape, color) VALUES (?, 1, 'Kiko', 1, ?, ?)").run(`b${i}`, shape, shape && "amber")
    db.exec("UPDATE counter SET n = 7")
    db.exec(spaceSteps[step]!.sql)
    const all = db.prepare("SELECT n, shape, color FROM bots ORDER BY rowid").all() as { n: number; shape: string | null; color: string | null }[]
    assert.ok(all.slice(0, before.length).every((b) => (shapes as readonly (string | null)[]).includes(b.shape) && b.shape !== "letter" && b.color === null), JSON.stringify(all))
    assert.deepEqual(all.slice(before.length).map((b) => [b.n, b.shape, b.color]), [[1, "letter", "amber"], [1, null, null]])
    assert.deepEqual([all.slice(0, before.length).map((b) => b.n), db.prepare("SELECT n FROM counter").get()!.n], [before.map((_, i) => 8 + i), 7 + before.length])
    db.close()
  })

  test("of corrections from before, it is known which gave way to something that was remembered already", (t) => {
    const db = new DatabaseSync(path.join(folder(t), "old.db")), step = spaceSteps.findIndex((s) => s.name === "own-bots")
    for (const s of spaceSteps.slice(0, step)) db.exec(s.sql)
    db.exec("INSERT INTO bots (id, n, name, created) VALUES ('b', 1, 'Kiko', 1)")
    const add = db.prepare("INSERT INTO memories (id, bot, text, basis, created, replaced_by, replaced) VALUES (?, 'b', ?, 'said', ?, ?, ?)")
    for (const m of [["there", "Lives in Lyon", 1000, null, null], ["joined", "Lives in Boston", 2000, "there", 90_000], ["new", "Drinks tea", 90_000, null, null], ["corrected", "Drinks coffee", 3000, "new", 90_004]] as const) add.run(...m)
    db.exec(spaceSteps[step]!.sql)
    assert.deepEqual(db.prepare("SELECT id, joined FROM memories ORDER BY nr").all().map((r) => Object.values(r)), [["there", null], ["joined", "there"], ["new", null], ["corrected", null]])
    db.close()
  })
})
