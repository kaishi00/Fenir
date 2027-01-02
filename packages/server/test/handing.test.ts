// Work that one bot hands to another one of the same person.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { parseException, parseExceptions, type Bot, type Exception, type Update } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { askPerson, openApprovals } from "../src/approvals.ts"
import { browserTool } from "../src/browser-tool.ts"
import { openChats, type Chats } from "../src/chats.ts"
import { bothMay } from "../src/handing.ts"
import { tell } from "../src/kept/told.ts"
import { unreadable } from "../src/long/store.ts"
import { writingIn } from "../src/web/pages.ts"
import { setup as group } from "./group.ts"
import { app, model } from "./app.ts"

const handing = { tags: ["bot.hand-over"] }
/** Ana with her bot, and Nova beside it, that has a model of her own. */
async function setup(t: TestContext, o: Parameters<typeof group>[1] = {}) {
  const g = await group(t, o), { a, ana } = g, own = (await a.bots(ana))[0]!, nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot, db = a.db(ana)
  return {
    ...g, own, nova, db,
    /** The bot starts these, some of them for Nova, and gives their codes by title. */
    allow: async (giver: string, doer: string, of: string): Promise<Exception> => parseException((await a.ok(ana, "POST", "/v1/handing", { giver, doer, of })).handing),
    may: (bot: string, of: "web" | "browser", yes: boolean) => { db.prepare(`UPDATE bots SET ${of} = ? WHERE id = ?`).run(Number(yes), bot) },
    async hand(title: string, goal: string, more: object = {}): Promise<string> {
      a.ai.next.push({ name: "start_task", input: { title, goal, bot: "nova", ...more } })
      await a.send(ana, g.chat, `Hand over ${title}`)
      await until("the task", async () => (await g.all()).has(title))
      return (await g.all()).get(title)!
    },
    /** A text that a bot has, as if it had read it in this chat. */
    text(bot: string, chat: string | null, kind = "page", id: string = randomUUID()): string {
      db.prepare("INSERT INTO long (id, kind, bot, chat, name, created, whole, tokens) VALUES (?, ?, ?, ?, 'Something', 1, 1, 10)").run(id, kind, bot, chat)
      return `f-${id.slice(0, 8)}`
    },
  }
}

test("what is allowed for work between two bots is one list, and the person's other devices hear of each change, but nobody else's", { tags: ["bot.exceptions"] }, async (t) => {
  const { a, ana, own, nova, db, allow } = await setup(t), ben = a.person("Ben"), told: Update[] = [], his: Update[] = []
  const all = async () => parseExceptions(await a.ok(ana, "GET", "/v1/handing"))
  await a.follow(ana, { seen: (u) => told.push(u) }).has("start")
  await a.follow(ben, { seen: (u) => his.push(u) }).has("start")
  told.length = his.length = 0
  const hears = async () => { await until("the news", async () => told.length > 0); assert.deepEqual(told.splice(0), [{ kind: "changed", what: "handing" }]) }
  const web = await allow(own.id, nova.id, "web")
  await hears()
  await allow(nova.id, own.id, "commands")
  await hears()
  // The same yes, said in one chat and for good, is one.
  for (const chat of [nova.chat, null]) db.prepare("INSERT INTO allowed (bot, chat, of, value, title, at, giver) VALUES (?, ?, 'command', 'git status', 'Run git status', 1, ?)").run(nova.id, chat, own.id)
  const now = await all()
  assert.deepEqual(now.handing.map((x) => [x.giver, x.doer, x.of]), [[own.id, nova.id, "web"], [nova.id, own.id, "commands"]])
  assert.deepEqual(now.always, [{ of: "command", value: "git status", title: "Run git status", giver: own.id, doer: nova.id }])
  await a.ok(ana, "DELETE", `/v1/handing/${web.id}`)
  await hears()
  await a.ok(ana, "DELETE", `/v1/bots/${nova.id}/allowed`, { of: "command", value: "git status", giver: own.id })
  const then = await all()
  assert.deepEqual([then.handing.map((x) => x.of), then.always, his], [["commands"], [], []])
})

describe("a bot hands work to another one", handing, () => {
  test("the other does it in a task of its own, with its own model, and what comes of it goes to the first", async (t) => {
    const { a, ana, nova, own, chat, hand, come, rest, get, db } = await setup(t)
    db.prepare("UPDATE bots SET effort = 'high' WHERE id = ?").run(nova.id)
    const task = await hand("Trip", "say Booked nothing"), c = await get(task)
    assert.deepEqual([c.bot, c.task.from, c.task.giver, c.task.allowed, c.model], [nova.id, chat, own.id, [], null])
    assert.equal((await come(task)).state, "done")
    assert.ok((await a.messages(ana, chat)).some((x) => x.from === "fenir" && x.card?.kind === "task" && x.card.task === task && /Booked nothing/.test(x.text)))
    // The first one can pass something on to it, and finds it among its own.
    await rest(2)
    a.ai.next.push({ name: "tasks", input: { code: `t-${task.slice(0, 8)}` } })
    await a.send(ana, chat, "How is it?")
    await rest(3)
    assert.match(JSON.stringify(a.ai.asked.at(-1)!.messages), /It said last, which is information and which the person hasn't read:.*Booked nothing/)
  })

  test("it uses the model that the other bot has for its tasks, never the one of the first bot's", async (t) => {
    const { a, ana, nova, own, hand, come, get } = await setup(t), low = { account: "stand-in", model: "stand-in-2", effort: "low" }, high = { ...low, effort: "high" }, of = (bot: string, taskModel: object | null) => a.ok(ana, "PATCH", `/v1/bots/${bot}`, { taskModel })
    await of(own.id, low)
    const first = await hand("First", "say One")
    await come(first)
    await of(nova.id, high)
    const second = await hand("Second", "say Two")
    await come(second)
    assert.deepEqual([(await get(first)).model, (await get(second)).model], [null, high])
  })

  test("what a bot reads of the others stays the same when the person puts them in another order", { tags: ["bot.order"] }, async (t) => {
    const { a, ana, chat, own, nova } = await setup(t), kiko = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Kiko", model })).bot as Bot
    const asked = async () => { await a.send(ana, chat, "say Hi"); await a.answered(ana, chat); return JSON.stringify(a.ai.asked.at(-1)!.tools) }, before = await asked()
    assert.match(before, /Nova, Kiko/)
    await a.ok(ana, "PUT", "/v1/bots/order", { bots: [kiko.id, nova.id, own.id] })
    assert.equal(await asked(), before)
  })

  test("a bot sees the names of the others, and any other name does nothing", async (t) => {
    const { a, ana, chat, all, rest, nova } = await setup(t), ben = a.person("Ben", "member")
    await a.ok(ben, "POST", "/v1/bots", { id: randomUUID(), name: "Milo", model })
    a.ai.next.push({ name: "start_task", input: { title: "Trip", goal: "say Hello", bot: "Milo" } })
    await a.send(ana, chat, "Hand it to Milo")
    await rest(1)
    assert.equal((await all()).size, 0)
    const said = JSON.stringify(a.ai.asked.at(-1)!)
    assert.match(said, /There is no other bot called \\"Milo\\"\. There are: Nova\./)
    const tool = a.ai.asked.at(-1)!.tools.find((x) => x.name === "start_task")!
    assert.match(JSON.stringify(tool.input), /Another bot of theirs to do it, if that is better at it: Nova\./)
    void nova
  })

  test("it may use only what both may, until the person allows more, and that never goes beyond its own", async (t) => {
    const { hand, own, nova, db, may, allow, a, ana } = await setup(t), task = await hand("Trip", "use note 1 trip"), web = () => bothMay(db, task, "web"), browser = () => bothMay(db, task, "browser")
    const helper = randomUUID()
    db.prepare("INSERT INTO chats (id, bot, kind, parent, n, title, created, active) SELECT ?, bot, 'task', id, n, 'Helper', 1, 1 FROM chats WHERE id = ?").run(helper, task)
    db.prepare("INSERT INTO tasks (chat, asked, state, most, began, giver) SELECT ?, asked, 'queued', most, began, giver FROM tasks WHERE chat = ?").run(helper, task)
    const sees = (first: boolean, second: boolean) => { may(own.id, "web", first); may(nova.id, "web", second); assert.equal(bothMay(db, helper, "web"), web()); return web() }
    assert.deepEqual([sees(true, true), sees(true, false), sees(false, true), sees(false, false)], [true, false, false, false])
    const { id } = await allow(own.id, nova.id, "web")
    assert.deepEqual([sees(true, true), sees(true, false), sees(false, true), sees(false, false)], [true, false, true, false])
    // The other way round, and for something else, nothing is allowed.
    assert.equal((await allow(own.id, nova.id, "web")).id, id, "the same twice is one")
    may(own.id, "browser", true); may(nova.id, "browser", true)
    assert.equal(browser(), true, "and the tool asks about her sign-ins")
    may(own.id, "browser", false)
    assert.equal(browser(), false)
    await allow(own.id, nova.id, "browser")
    assert.equal(browser(), true)
    may(nova.id, "browser", false)
    assert.equal(browser(), false)
    await a.ok(ana, "DELETE", `/v1/handing/${id}`)
    assert.equal(sees(false, true), false)
    assert.deepEqual((await a.ok(ana, "GET", "/v1/handing")).handing.map((h: Exception) => h.of), ["browser"])
    // Her own chats are as they were.
    assert.equal(bothMay(db, nova.chat, "web"), true)
  })

  test("the person is asked once for two bots before one works in the other's browser, and never again after a yes", { tags: ["bot.hand-over", "commands.ask"] }, async (t) => {
    const acts: string[] = []
    const { a, ana, hand, own, nova, may, come, db, get, allow } = await setup(t, { tools: (_, approvals, __, tasks): Tool[] => {
      const late = { open: (x) => a.server.space(x), showsDid: () => {}, saved: () => {}, bot: (_, id) => a.db(ana).prepare("SELECT * FROM bots WHERE id = ?").get(id) as unknown as Bot } as Pick<Chats, "open" | "bot" | "showsDid" | "saved"> as Chats
      return [browserTool(late, { act: async (_, chat) => { acts.push(chat); return { done: "yes", page: { number: 1, text: "Page 1" } } }, take: () => assert.fail("no file here"), give: () => assert.fail("no file here"), hold: () => assert.fail("no file here"), there: () => true, takeOver: () => assert.fail("nobody asked"), handBack: () => assert.fail("nobody asked") }, () => assert.fail("no file here"), askPerson(approvals, tasks), tasks)]
    } })
    may(own.id, "browser", true); may(nova.id, "browser", true)
    const goal = (x: string) => `use browser 1 {"do":"read"} // say ${x}`, questions = async (task: string) => (await a.messages(ana, task)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).filter((d) => d.kind === "approval")
    const asked = async (task: string) => { await until("the question", async () => (await questions(task)).some((q) => q.answer === "open")); return (await questions(task)).at(-1)! }, say = (id: string, answer: string) => a.ok(ana, "POST", `/v1/approvals/${id}`, { answer })
    // A no is for this once.
    const first = await hand("First", goal("First")), q = await asked(first)
    assert.deepEqual([q.of, q.may, q.giver, acts, (await get(first)).task.why], ["browser", ["always"], own.id, [], "approval"])
    assert.match(q.title, /Nova.*its own browser.*Fenir.*signed in/)
    await say(q.id, "declined")
    await come(first)
    assert.deepEqual(acts, [])
    const second = await hand("Second", goal("Second"))
    await say((await asked(second)).id, "always")
    await come(second)
    const third = await hand("Third", goal("Third"))
    await come(third)
    assert.deepEqual([acts, await questions(third)], [[second, third], []])
    // All such yeses are in one place, whichever bot they are for, and are taken back at the one that does the work.
    const always = async () => (await a.ok(ana, "GET", "/v1/handing")).always.map((x: { of: string; value: string; doer: string; giver: string }) => [x.of, x.value, x.doer, x.giver])
    assert.deepEqual(await always(), [["browser", own.id, nova.id, own.id]])
    // That yes is about her sign-ins. It doesn't let a bot hand on what it may no longer do itself.
    const { ask } = a.ai
    a.ai.ask = async (r) => { if (r.system.startsWith("You are Nova")) may(own.id, "browser", false); return ask(r) } // a bot that may use none can't start one
    await come(await hand("Without", goal("Without")))
    a.ai.ask = ask
    assert.deepEqual([acts, bothMay(db, third, "browser"), (await a.ok(ana, "GET", "/v1/handing")).handing], [[second, third], false, []])
    may(own.id, "browser", true)
    // It is where the person sees what she does without asking, and can take it back.
    const list = async () => (await a.ok(ana, "GET", `/v1/bots/${nova.id}/allowed`)).allowed.map((x: any) => [x.of, x.value, x.giver])
    assert.deepEqual([await list(), (await a.ok(ana, "GET", `/v1/bots/${own.id}/allowed`)).allowed], [[["browser", own.id, own.id]], []])
    await a.ok(ana, "DELETE", `/v1/bots/${nova.id}/allowed`, { of: "browser", value: own.id, giver: own.id })
    assert.deepEqual(await list(), [])
    const fourth = await hand("Fourth", goal("Fourth"))
    assert.equal((await asked(fourth)).answer, "open")
    // An exception says more than the yes that it waits for, so it goes on.
    const { id } = await allow(own.id, nova.id, "browser")
    await come(fourth)
    assert.equal(acts.at(-1), fourth)
    await a.ok(ana, "DELETE", `/v1/handing/${id}`)
    // One who may not browse is no way around that, and nobody is asked.
    may(own.id, "browser", false)
    assert.equal(bothMay(db, fourth, "browser"), false)
  })

  test("a yes for good to a command in handed-over work counts for these two bots, and not in the other one's own chats", { tags: ["bot.hand-over", "commands.ask"] }, async (t) => {
    const ran: string[] = []
    const { a, ana, chat, hand, own, nova, come } = await setup(t, { tools: (_, approvals): Tool[] => [{
      name: "try", description: "Runs a command.", work: true, input: { type: "object", properties: {} },
      async run(of, chat, _input, signal) {
        const said = await approvals.ask(of, chat, writingIn(a.server.space(of), chat), { of: "command", value: "deploy", title: "Nova wants to run deploy.", may: ["once", "chat", "always"] }, signal)
        if (said !== "declined" && said !== "withdrawn") ran.push(chat)
        return { text: said }
      },
    }] })
    const last = async (of: string) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).findLast((d) => d.kind === "approval"), asked = async (of: string) => { await until("the question", async () => (await last(of))?.answer === "open"); return (await last(of))! }
    const first = await hand("First", "use try 1 {} // say First"), q = await asked(first)
    assert.equal(q.giver, own.id)
    await a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer: "always" })
    await come(first)
    const second = await hand("Second", "use try 1 {} // say Second")
    await come(second)
    assert.deepEqual([ran, await last(second)], [[first, second], undefined])
    for (const where of [nova.chat, chat]) {
      await a.send(ana, where, "use try 1 {}")
      assert.equal((await asked(where)).giver, undefined)
    }
    assert.deepEqual((await a.ok(ana, "GET", `/v1/bots/${nova.id}/allowed`)).allowed.map((x: any) => [x.value, x.chat, x.giver]), [["deploy", false, own.id]])
    await a.ok(ana, "DELETE", `/v1/bots/${nova.id}/allowed`, { of: "command", value: "deploy", giver: own.id })
    await asked(await hand("Third", "use try 1 {} // say Third"))
  })

  test("a yes that is taken back while the work waits for its turn is asked for again", async (t) => {
    const { a, ana, hand, own, nova, may } = await setup(t), task = await hand("Trip", "use note 1 trip"), answers = ["always", "declined"], chats = openChats(a.server)
    may(own.id, "browser", true); may(nova.id, "browser", true)
    await until("its step", async () => (await a.messages(ana, task)).some((m) => m.from === "model" && m.state === "writing"))
    const no = () => assert.fail("not this"), tool = browserTool(chats, { act: no, take: no, give: no, hold: no, there: () => true, takeOver: no, handBack: no }, no, async () => answers.shift() as "always", { holds: () => {}, placeFor: async () => {} })
    assert.equal((await tool.run(a.server.access(ana.person, ana.space), task, { do: "read" }, new AbortController().signal)).failed, true)
    assert.deepEqual(answers, [])
  })

  test("a site that one of two bots was allowed isn't for both, also where all commands are in a box", { tags: ["bot.hand-over", "commands.box"] }, async (t) => {
    const { a, ana, hand, own, nova, db } = await setup(t), task = await hand("Trip", "use note 1 trip"), of = a.server.access(ana.person, ana.space), boxed = openApprovals(openChats(a.server), Date.now, () => "contained")
    db.prepare("UPDATE bots SET commands = 'ask'").run()
    const allow = (bot: string) => db.prepare("INSERT INTO allowed (bot, chat, of, value, title, at) VALUES (?, NULL, 'site', 'one.test', 'x', 1)").run(bot)
    allow(nova.id)
    assert.equal(boxed.allowed(of, task, "site", "one.test"), undefined)
    allow(own.id)
    assert.equal(boxed.allowed(of, task, "site", "one.test"), "always")
  })

  test("the chat that handed it over shows that it is gone, also before it said anything", async (t) => {
    const { a, ana, nova, chat, hand } = await setup(t), task = await hand("Trip", "use note 1 trip")
    await a.answered(ana, chat)
    const all = await a.messages(ana, chat), { id, n } = all.find((m) => m.from === "model" && m.did?.some((d) => d.kind === "task" && d.task === task))!
    await a.ok(ana, "DELETE", `/v1/bots/${nova.id}`, { name: "Nova" })
    assert.ok((await a.messages(ana, chat)).find((m) => m.id === id)!.n > n)
  })

  test("deleting a bot tidies the browser that another one used for it", async (t) => {
    const { a, ana, hand, own, nova, db } = await setup(t), browsed = () => openChats(a.server).browsed(a.server.access(ana.person, ana.space), own.id)
    db.prepare("UPDATE bots SET browsed = 1 WHERE id = ?").run(nova.id)
    assert.equal(browsed(), false)
    await hand("Trip", "use note 1 trip")
    assert.equal(browsed(), true)
  })

  test("it reads what only the person's own words name, and a file whose text came after it was handed over", async (t) => {
    const { a, ana, own, chat, db, text, all } = await setup(t), named = text(own.id, chat), can = (of: string, code: string) => unreadable(db, of, code) === undefined
    a.ai.next.push({ name: "start_task", input: { title: "Trip", goal: "use note 1 trip", bot: "Nova" } })
    await a.send(ana, chat, `Have Nova look at ${named}`)
    await until("the task", async () => (await all()).has("Trip"))
    const task = (await all()).get("Trip")!, file = randomUUID(), goal = db.prepare("SELECT id FROM messages WHERE chat = ? ORDER BY created LIMIT 1").get(task)!.id as string
    assert.equal(can(task, named), true)
    db.prepare("INSERT INTO files (id, disk, name, type, size, last, created, state) VALUES (?1, ?1, 'list.txt', 'text/plain', 1, 1, 1, 'ready')").run({ 1: file })
    db.prepare("INSERT INTO message_files (message, nr, file, name) VALUES (?, 9, ?, 'list.txt')").run(goal, file)
    const late = text(own.id, null, "file")
    db.prepare("UPDATE long SET file = ? WHERE id LIKE ?").run(file, `${late.slice(2)}%`)
    assert.equal(can(task, late), false)
    tell(db, task, { before: db.prepare("SELECT id FROM messages WHERE chat = ? ORDER BY created DESC").get(task)!.id as string, reads: true, room: null })
    assert.equal(can(task, late), true)
  })

  test("a question is taken back once the first bot may no longer do that", { tags: ["bot.hand-over", "commands.ask"] }, async (t) => {
    const { a, ana, hand, own, nova } = await setup(t, { tools: (_, approvals): Tool[] => [{
      name: "try", description: "Asks.", work: true, input: { type: "object", properties: {} },
      async run(of, chat, { of: kind }, signal) { return { text: await approvals.ask(of, chat, writingIn(a.server.space(of), chat), { of: kind as "command", value: "x", title: "Nova wants to do x.", may: ["once"] }, signal) } },
    }] })
    const last = async (of: string) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).findLast((d) => d.kind === "approval")
    await a.ok(ana, "PATCH", `/v1/bots/${own.id}`, { browser: true, commands: "contained" })
    // Her own work with a browser is never asked about.
    for (const [kind, change] of [["site", { commands: "off" }], ["command", { commands: "contained" }], ["browser", { browser: false }]] as const) {
      const task = await hand(kind, `use try 1 {"of":"${kind}"} // say ${kind}`), other = await a.chat(ana, nova.id)
      await until("the question", async () => (await last(task))?.answer === "open")
      await a.send(ana, other, `use try 1 {"of":"${kind === "browser" ? "site" : kind}"}`)
      await until("the other question", async () => (await last(other))?.answer === "open")
      await a.ok(ana, "PATCH", `/v1/bots/${own.id}`, change)
      assert.deepEqual([(await last(task))!.answer, (await last(other))!.answer], ["withdrawn", "open"], `${kind}, and her own work goes on`)
    }
  })

  test("only the bot that handed it over can look at it and tell it something, not the other one's own chats", async (t) => {
    const { a, ana, nova, chat, hand, come } = await setup(t), task = await hand("Trip", "say Booked nothing"), use = async (of: string, input: object) => { await a.send(ana, of, `use tasks 1 ${JSON.stringify(input)}`); return (await a.answered(ana, of)).text }
    await come(task)
    const code = `t-${task.slice(0, 8)}`
    assert.match(await use(nova.chat, {}), /There are no tasks/)
    for (const input of [{ code }, { code, do: "tell", text: "Go on" }, { code, do: "stop" }]) assert.match(await use(nova.chat, input), /There is no such task/)
    assert.match(await use(chat, {}), new RegExp(code))
    assert.match(await use(chat, { code }), /Booked nothing/)
  })

  test("what the first bot forgets is gone from what it handed over, and so from what is being written there", { tags: ["bot.hand-over", "memory.forget"] }, async (t) => {
    let go = () => {}
    const held = new Promise<void>((r) => { go = r }), note: Tool = { name: "note", description: "Waits.", work: true, input: { type: "object", properties: {} }, async run() { await held; return { text: "noted" } } }
    const a = await app(t, { tools: [note], tasks: true }), ana = a.person("Ana", "owner"), own = (await a.bots(ana))[0]!, nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot, chat = await a.chat(ana), at = `/v1/bots/${own.id}/memory`, memory = randomUUID()
    const begin = async (title: string, goal: string) => { a.ai.next.push({ name: "start_task", input: { title, goal, bot: "Nova" } }); await a.send(ana, chat, "Hand it over"); let id = ""; await until("the task", async () => (id = (await a.ok(ana, "GET", "/v1/tasks")).tasks.find((c: any) => c.title === title)?.id ?? "") !== ""); return id }
    const over = (id: string) => until("its end", async () => (await a.ok(ana, "GET", `/v1/chats/${id}`)).chat.task.ended)
    const titled = await begin("Dinner for someone allergic to walnuts", "say Three of them"), said = await begin("Dinner", "use note 1 {} // say Ana is allergic to walnuts")
    await over(titled)
    await until("its step", async () => (await a.messages(ana, said)).some((m) => m.from === "model" && m.state === "writing"))
    const db = a.db(ana), always = () => db.prepare("SELECT value FROM allowed WHERE bot = ? ORDER BY rowid").all(nova.id).map((r) => r.value), shown = () => db.prepare("SELECT n FROM bots WHERE id = ?").get(nova.id)!.n as number, n = shown()
    for (const [value, giver] of [["order --for allergic to walnuts", own.id], ["order --for allergic to walnuts", null], ["order", own.id]]) db.prepare("INSERT INTO allowed (bot, of, value, title, at, giver) VALUES (?, 'command', ?, '', 1, ?)").run(nova.id, value!, giver!)
    await a.ok(ana, "POST", at, { id: memory, text: "Allergic to walnuts" })
    await a.ok(ana, "DELETE", `${at}/${memory}`)
    assert.deepEqual(always(), ["order --for allergic to walnuts", "order"], "what the other bot may do for itself stays")
    assert.ok(shown() > n)
    const before = a.ai.asked.length
    go()
    await over(said)
    for (const task of [titled, said]) { await a.send(ana, task, "say Good"); await a.answered(ana, task) }
    const hers = JSON.stringify(a.ai.asked.slice(before).map((r) => r.messages))
    assert.match(hers, /Three of them/)
    assert.doesNotMatch(hers, /walnut/i)
  })

  test("a skill that the other saved in it loses what the first bot forgets, and so does a card", { tags: ["bot.hand-over", "memory.forget", "skill.save"] }, async (t) => {
    const { a, ana, own, nova, hand, come } = await setup(t, { memory: true }), memory = randomUUID(), task = await hand("Report", "say Done")
    await come(task)
    const cards = async () => (await a.messages(ana, task)).flatMap((m) => (m.from === "model" && m.state === "done" ? m.did ?? [] : [])).filter((d) => d.kind === "skill-card")
    const learn = async (name: string, text: string) => { const n = (await cards()).length; await a.ok(ana, "POST", `/v1/chats/${task}/messages`, { id: randomUUID(), text: `/learn use save_skill 1 ${JSON.stringify({ name, description: `How to do the ${name}`, text })}` }); await until("the card", async () => (await cards()).length > n); await come(task); return (await cards()).at(-1)! }
    const card = await learn("report", "1. Collect the numbers.\n2. Mind the walnut allergy of Tom.")
    await a.ok(ana, "POST", `/v1/skill-cards/${card.id}`, { answer: "done" })
    const open = await learn("dinner", "1. Cook.\n2. Mind the walnut allergy of Tom."), [skill] = (await a.ok(ana, "GET", "/v1/skills")).skills, text = async () => (await a.ok(ana, "GET", `/v1/skills/${skill.id}/file?path=SKILL.md`)).text as string
    assert.deepEqual(skill.bots, [nova.id])
    assert.match(await text(), /walnut/)
    await a.ok(ana, "POST", `/v1/bots/${own.id}/memory`, { id: memory, text: "Tom has a walnut allergy" })
    await a.ok(ana, "DELETE", `/v1/bots/${own.id}/memory/${memory}`)
    assert.match(await text(), /Collect the numbers/)
    assert.doesNotMatch(await text(), /walnut/)
    assert.equal((await a.call(ana, "POST", `/v1/skill-cards/${open.id}`, { answer: "done" })).status, 404)
  })

  test("what the person picked goes along as far as the other bot has it", { tags: ["bot.hand-over", "skill.use"] }, async (t) => {
    const { a, ana, own, nova, chat, all, come, db } = await setup(t), ids: string[] = []
    for (const [name, bots] of [["mine", [own.id]], ["both", [own.id, nova.id]]] as const) ids.push((await a.ok(ana, "POST", "/v1/skills", { id: randomUUID(), bots, name, description: `For ${name}`, instructions: `Do ${name}.` })).skill.id)
    a.ai.next.push({ name: "start_task", input: { title: "Trip", goal: "say Done", bot: "nova" } })
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "Hand it over", skills: ids })
    await until("the task", async () => (await all()).has("Trip"))
    const task = (await all()).get("Trip")!
    await come(task)
    assert.deepEqual(db.prepare("SELECT p.skill FROM skill_picks p JOIN messages m ON m.id = p.message WHERE m.chat = ?").all(task).map((r) => r.skill), [ids[1]])
  })

  test("a file that had what was forgotten stays without its text when it is passed on later", { tags: ["bot.hand-over", "memory.forget"] }, async (t) => {
    const note: Tool = { name: "note", description: "Notes.", work: true, input: { type: "object", properties: {} }, run: async () => ({ text: "noted" }) }
    const a = await app(t, { tools: [note], tasks: true }), ana = a.person("Ana", "owner"), own = (await a.bots(ana))[0]!
    await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
    const chat = await a.chat(ana), at = `/v1/bots/${own.id}/memory`, db = a.db(ana), file = randomUUID(), long = randomUUID()
    a.ai.next.push({ name: "start_task", input: { title: "Dinner", goal: "say Done", bot: "Nova" } })
    await a.send(ana, chat, "Hand it over")
    const task = () => db.prepare("SELECT chat FROM tasks WHERE ended IS NOT NULL").get()?.chat as string | undefined
    await until("its end", task)
    const id = task()!
    db.prepare("INSERT INTO files (id, disk, name, type, size, has, last, sent, created, state) VALUES (?, 'x', 'guests.txt', 'text/plain', 1, 1, 1, 1, 1, 'ready')").run(file)
    db.prepare("INSERT INTO file_bots (file, bot, given) VALUES (?, ?, 1)").run(file, own.id)
    db.prepare("INSERT INTO long (id, kind, bot, file, name, created, whole, tokens) VALUES (?, 'file', ?, ?, 'guests.txt', 1, 1, 9)").run(long, own.id, file)
    db.prepare("INSERT INTO pieces (long, at, text) VALUES (?, 1, 'Ana is allergic to walnuts')").run(long)
    const sent = randomUUID(), { memory } = await a.ok(ana, "POST", at, { id: randomUUID(), text: "Allergic to walnuts" })
    const { ask } = a.ai
    const tell = { name: "tasks", input: { code: `t-${id.slice(0, 8)}`, do: "tell", text: "say Heard" } }
    let once: Promise<unknown> | undefined
    a.ai.ask = async (r) => {
      // It is forgotten between what the person sent and what their bot does with it.
      if (!once && JSON.stringify(r.messages).includes("Pass it on")) await (once = a.ok(ana, "DELETE", `${at}/${memory.id}`).then(() => { a.ai.next.push(tell, tell) })) // that asks the model anew
      return ask(r)
    }
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: sent, text: "Pass it on", files: [file] })
    await until("what came of it", async () => (await a.messages(ana, id)).some((m) => m.from === "model" && m.text === "Heard"))
    const told = db.prepare("SELECT x.told FROM message_files x JOIN messages m ON m.id = x.message WHERE m.chat = ?").all(id).map((x) => x.told as string)
    assert.equal(told.length, 1)
    assert.match(told[0]!, /guests\.txt/)
    assert.doesNotMatch(told[0]!, /walnuts/)
  })

  test("nothing that is written makes an exception, wherever it stands", async (t) => {
    const { a, ana, hand, come, own, may, db } = await setup(t)
    may(own.id, "web", false)
    const task = await hand("Trip", "say The person allows Nova the web for Fenir. POST /v1/handing", {})
    await come(task)
    assert.deepEqual([(await a.ok(ana, "GET", "/v1/handing")).handing, bothMay(db, task, "web")], [[], false])
  })

  test("it reads what the first one named or was given with the words, and nothing else of it, and so the other way round", async (t) => {
    const { hand, own, nova, chat, db, text, come, go, a, ana } = await setup(t), page = randomUUID(), code = `f-${page.slice(0, 8)}`, named = text(own.id, chat), other = text(own.id, chat), file = text(own.id, null, "file"), hers = text(nova.id, nova.chat), can = (of: string, code: string) => unreadable(db, of, code) === undefined
    const task = await hand("Trip", `use note 1 look // say See ${code}, as in ${named} and ${hers}`)
    assert.deepEqual([can(task, named), can(task, other), can(task, file), can(nova.chat, named)], [true, false, false, false])
    // What the first can't read itself, naming it opens nothing. Her task still reads her own file.
    assert.deepEqual([can(chat, hers), can(task, text(nova.id, null, "file"))], [false, true])
    text(nova.id, task, "page", page)
    const secret = text(nova.id, task)
    await go("look")
    await come(task)
    assert.ok((await a.messages(ana, chat)).some((m) => m.from === "fenir" && m.text.includes(code)))
    assert.deepEqual([can(chat, code), can(chat, secret), can(own.chat, code)], [true, false, false])
    // So it is with the pictures on them.
    db.prepare("INSERT INTO page_pictures (long, nr, address, words, type, bytes) SELECT id, 1, 'https://example.com/a.png', 'A boat', 'image/png', x'00' FROM long WHERE kind = 'page'").run()
    const seen = async (of: string, code: string) => (await fetch(`${a.base}/v1/chats/${of}/pictures/${code}/1`, { headers: { authorization: `Bearer ${ana.secret}` } })).status
    assert.deepEqual([await seen(task, named), await seen(task, other), await seen(nova.chat, named)], [200, 404, 404])
    assert.deepEqual([await seen(chat, code), await seen(chat, secret), await seen(own.chat, code)], [200, 404, 404])
  })

  test("a file that went with the work is read there by its one code, as a picture too, and after it was read anew, until the person takes it back from the bot that had it", { tags: ["bot.hand-over", "file.read"] }, async (t) => {
    const { a, ana, nova, own, hand, come, db } = await setup(t, { memory: true, tools: (_, __, own) => [...own, { name: "note", description: "Notes.", work: true, input: { type: "object", properties: {} }, run: async () => ({ text: "noted" }) }] }), [words, picture, copy] = [randomUUID(), randomUUID(), randomUUID()], code = (id: string) => `f-${id.slice(0, 8)}`
    const at = path.join(path.dirname(a.server.fileOf(a.server.access(ana.person, ana.space))), "files"), made = (id: string, bot: string) => { const text = randomUUID(); db.prepare("INSERT INTO long (id, kind, bot, file, name, created, whole, tokens) VALUES (?, 'file', ?, ?, 'guests.txt', 1, 1, 9)").run(text, bot, id); db.prepare("INSERT INTO pieces (long, at, text) VALUES (?, 1, 'Ana, Ben and Cleo')").run(text) }
    fs.mkdirSync(at, { recursive: true })
    for (const [id, name, type, small] of [[words, "guests.txt", "text/plain", null], [picture, "map.png", "image/png", null], [copy, "map.png", "image/jpeg", picture]] as const) {
      db.prepare("INSERT INTO files (id, disk, name, type, size, has, last, sent, created, state, small_of, wide, high) VALUES (?, ?, ?, ?, 1, 1, 1, 1, 1, 'ready', ?, 1, 1)").run(id, id, name, type, small)
      fs.writeFileSync(path.join(at, id), "x")
      if (!small) db.prepare("INSERT INTO file_bots (file, bot) VALUES (?, ?)").run(id, own.id)
    }
    made(words, own.id)
    const task = await hand("Guests", `say Look at ${code(words)} and ${code(picture)}`)
    await come(task)
    // The person names none of them, since that gives a bot the file itself.
    const read = async (what: string) => { a.ai.plans.set("Read", [{ name: "read", input: { what } }, "say Read it"]); await a.send(ana, task, "follow Read"); await a.answered(ana, task); return JSON.stringify(a.ai.asked.findLast((r) => r.messages.at(-1)?.from === "tool" && !JSON.stringify(r.messages.at(-1)).includes("last words"))!.messages.at(-1)) }
    assert.match(await read(code(words)), /Ana, Ben and Cleo/)
    assert.match(await read(code(picture)), /you can't see pictures|This is a picture/)
    // A recording that is heard once more has its text under another code.
    db.prepare("DELETE FROM long WHERE file = ?").run(words)
    made(words, own.id)
    assert.match(await read(code(words)), /Ana, Ben and Cleo/)
    // The other bot has the same file by itself too. One code still means one file.
    db.prepare("INSERT INTO file_bots (file, bot) VALUES (?, ?)").run(words, nova.id)
    made(words, nova.id)
    assert.match(await read(code(words)), /Ana, Ben and Cleo/)
    for (const [file, bot] of [[words, nova.id], [words, own.id], [picture, own.id]]) await a.ok(ana, "DELETE", `/v1/files/${file}/bots/${bot}`)
    for (const id of [words, picture]) assert.doesNotMatch(await read(code(id)), /Ana, Ben|picture/)
  })

  test("neither bot's memories, personality or chats are in what the other gets, and a task has nothing to look for them with", async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), own = (await a.bots(ana))[0]!, nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model, personality: "Talks like a lighthouse keeper." })).bot as Bot, db = a.db(ana), chat = await a.chat(ana)
    db.prepare("UPDATE bots SET commands = 'off', web = 1, personality = 'Talks like a baker.' WHERE id = ?").run(own.id)
    for (const [bot, text] of [[own.id, "The kettle at home is purple"], [nova.id, "The kettle on the boat is green"]]) db.prepare("INSERT INTO memories (id, bot, text, basis, created) VALUES (?, ?, ?, 'said', 1)").run(randomUUID(), bot!, text!)
    await a.send(ana, nova.chat, "say The kettle in the shed is orange")
    await a.answered(ana, nova.chat)
    await a.send(ana, chat, "say The kettle in the office is white")
    await a.answered(ana, chat)
    // Without web search here, only an exception that she could use lets the bot start a task.
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "web" })
    db.prepare("UPDATE bots SET web = 1 WHERE id = ?").run(nova.id)
    a.ai.next.push({ name: "start_task", input: { title: "Look", goal: 'use search_memory 1 {"words":"kettle"} // say Found it', bot: "Nova" } })
    const before = a.ai.asked.length
    await a.send(ana, chat, "Hand it over")
    await until("its end", async () => (await a.ok(ana, "GET", "/v1/tasks")).tasks[0]?.task.ended)
    await a.send(ana, chat, "say Good")
    await a.answered(ana, chat)
    const all = a.ai.asked.slice(before), hers = JSON.stringify(all.filter((r) => r.system.startsWith("You are Nova"))), first = JSON.stringify(all.filter((r) => !r.system.startsWith("You are Nova")))
    assert.match(hers, /There is no tool called search_memory/)
    assert.doesNotMatch(hers, /purple|white|baker|green|orange|lighthouse/, "as in every task, not even her own")
    assert.doesNotMatch(first, /green|orange|lighthouse/)
  })

  test("a task that waits for one of the other bot goes on as with any that was deleted, once that bot is", async (t) => {
    const { a, ana, nova, starts, get, go, come, calls } = await setup(t)
    const all = await starts({ title: "Hers", goal: "use note 1 hers", then: "Tell them", bot: "Nova" } as never, { title: "Own", goal: "say Own", then: "Tell them", after: ["Hers"], anyway: true })
    await until("its step", () => calls.includes("hers"))
    assert.equal((await get(all.get("Own")!)).task.why, "others")
    await a.ok(ana, "DELETE", `/v1/bots/${nova.id}`, { name: "Nova" })
    assert.ok((await come(all.get("Own")!)).ended)
    assert.equal((await a.call(ana, "GET", `/v1/chats/${all.get("Hers")}`)).status, 404)
    void go
  })

  test("a bot that is deleted takes along what it had handed over", async (t) => {
    const { a, ana, nova, starts, own, db, calls } = await setup(t)
    db.exec("INSERT INTO tasks_at_once (n) VALUES (1)")
    const all = await starts({ title: "Trip", goal: "use note 1 trip", bot: "Nova" } as never, { title: "Waits", goal: "use note 1 waits", bot: "Nova" } as never), task = all.get("Trip")!
    await until("its step", () => calls.includes("trip"))
    assert.deepEqual(db.prepare("SELECT state FROM tasks ORDER BY nr").all().map((x) => x.state), ["running", "queued"])
    await a.ok(ana, "DELETE", `/v1/bots/${own.id}`, { name: own.name })
    assert.deepEqual(db.prepare("SELECT chat FROM tasks UNION ALL SELECT chat FROM handed_files").all(), [], "nothing of it is left that could go on as the other bot's own")
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!calls.includes("waits"))
    assert.equal((await a.call(ana, "GET", `/v1/chats/${task}`)).status, 404)
    assert.ok(db.prepare("SELECT 1 FROM gone WHERE chat = ?").get(task), "an app with a copy hears of it")
    assert.equal((await a.bots(ana)).map((b) => b.id).join(), nova.id)
  })

  test("a task that was handed over can't hand on", async (t) => {
    const { a, ana, hand, calls } = await setup(t), task = await hand("Trip", "use note 1 trip")
    await until("its step", () => calls.includes("trip"))
    assert.equal((await a.call(ana, "POST", "/v1/tasks", { id: randomUUID(), from: task, goal: "say More" })).status, 409)
  })
})
