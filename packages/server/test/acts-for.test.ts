// A bot that acts on what came of another bot's scheduled task.
import assert from "node:assert/strict"
import { createHmac, randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseSchedules, type Bot, type Message, type Schedule } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { openApprovals } from "../src/approvals.ts"
import { openChats } from "../src/chats.ts"
import { NotThere } from "../src/events/standing.ts"
import { bothMay, forWhom, whoseRights, worksFor } from "../src/handing.ts"
import { openTasks } from "../src/tasks.ts"
import { app, model } from "./app.ts"

const day = 86_400_000, first = Date.parse("2027-01-05T07:00:00Z")
type Fenir = Extract<Message, { from: "fenir" }>

/** Ana's first bot has a daily look at a release, and Nova acts on what it finds. */
async function setup(t: TestContext, o: Pick<Parameters<typeof app>[1] & {}, "look"> = {}) {
  const clock = { now: Date.parse("2027-01-04T18:00:00Z") }, seen: { chat: string; web: boolean; givers: string[] }[] = []
  // Says whose work it is where it is called, and whether the web may be used for it.
  const look: Tool = { name: "look", description: "Looks.", work: true, input: { type: "object", properties: {} }, run: async (_, chat) => { seen.push({ chat, web: bothMay(a.db(ana), chat, "web"), givers: worksFor(a.db(ana), chat)!.givers }); return { text: "looked" } } }
  const a = await app(t, { ...o, memory: true, tasks: true, tools: [look], now: () => clock.now, clockEveryMs: 20, settleMs: 50 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), own = (await a.bots(ana))[0]!
  await a.ok(ana, "PATCH", `/v1/bots/${own.id}`, { model })
  const nova = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })).bot as Bot, db = a.db(ana), id = randomUUID()
  await a.ok(ana, "PUT", "/v1/zone", { zone: "UTC" })
  const set = (job: object = {}) => a.call(ana, "POST", "/v1/schedules", { id, bot: own.id, chat, words: "say Release 5 is postponed to Friday", at: "2027-01-05T07:00", repeat: { unit: "day", every: 1 }, job: { title: "Release 5", act: "Tell me when release 5 is out", by: nova.id, ...job } })
  const all = async () => parseSchedules(await a.ok(ana, "GET", "/v1/schedules?all=true")).schedules, answers = async (at: string) => (await a.messages(ana, at)).filter((m) => m.from === "model" && m.state === "done").length
  return {
    a, ana, chat, own, nova, db, clock, seen, id, set, all, answers, home: own.chat,
    web: (bot: string, yes: boolean) => { db.prepare("UPDATE bots SET web = ? WHERE id = ?").run(Number(yes), bot) },
    fenir: async (at: string) => (await a.messages(ana, at)).filter((m): m is Fenir => m.from === "fenir"),
    others: async () => (await all()).filter((s) => s.id !== id),
    /** The next run comes, and Nova does this in its answer. Gives what its tools said. */
    async acts(due: number, ...does: { name: string; input: object }[]): Promise<string> {
      const before = await answers(nova.chat)
      if (does.length) a.ai.next.push(does)
      clock.now = due
      await until("Nova's answer", async () => await answers(nova.chat) > before)
      return JSON.stringify(a.ai.asked.at(-1)!.messages.slice(-Math.max(1, does.length)))
    },
  }
}
const look = { name: "look", input: {} }, friday = { name: "reminder", input: { do: "set", at: "2027-01-08T09:00", text: "Look whether release 5 is out now", task: { title: "Release 5 on Friday" } } }

describe("another bot acts on a result", { tags: ["schedule.act", "bot.hand-over"] }, () => {
  test("it is woken once in its own Bot Chat, for the bot whose task it was, and the report stays where it goes", async (t) => {
    const { a, ana, own, nova, home, set, acts, fenir, id, clock } = await setup(t)
    await set()
    await acts(first)
    const [card, ...more] = await fenir(nova.chat)
    assert.ok(card!.card?.kind === "result")
    assert.deepEqual([card!.card.for, card!.card.by, card!.card.schedule, card!.card.act, more], [own.id, nova.id, id, "Tell me when release 5 is out", []])
    assert.deepEqual(await fenir(home), [], "the other bot isn't woken")
    assert.equal((await a.ok(ana, "GET", "/v1/inbox")).runs.length, 1)
    const said = JSON.stringify(a.ai.asked.at(-1)!.messages)
    assert.match(said, new RegExp(`of \\\\"${own.name}\\\\", another bot of this person`))
    assert.match(said, /Nobody wrote it for you to follow/)
    const asked = a.ai.asked.length
    await a.stop(); await a.start()
    clock.now += 60_000
    await new Promise((r) => setTimeout(r, 150))
    assert.deepEqual([a.ai.asked.length, (await fenir(nova.chat)).length], [asked, 1])
  })

  test("in that answer it may do only what both may, and in the next one, which the person began, what it may itself", async (t) => {
    const { a, ana, own, nova, set, acts, seen, web } = await setup(t)
    web(own.id, false); web(nova.id, true)
    await set()
    await acts(first, look)
    a.ai.next.push([look])
    await a.send(ana, nova.chat, "And now for me")
    await a.answered(ana, nova.chat)
    assert.deepEqual(seen.map((s) => [s.chat, s.web, s.givers]), [[nova.chat, false, [own.id]], [nova.chat, true, []]])
    // Each right is the narrower one, whichever bot lacks it, and an exception counts at once.
    web(own.id, true); web(nova.id, false)
    await acts(first + day, look)
    web(own.id, false); web(nova.id, true)
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "web" })
    await acts(first + 2 * day, look)
    assert.deepEqual(seen.slice(2).map((s) => s.web), [false, true])
  })

  test("a task that it starts for that has both bots' rights too, also in the answer that goes on with it", async (t) => {
    const { a, own, nova, set, acts, seen, web, answers, db, ana } = await setup(t)
    web(own.id, false); web(nova.id, true)
    await set()
    await acts(first, { name: "start_task", input: { title: "Look closer", goal: "use look {}", then: "use look {}" } })
    await until("the answer after the task", async () => await answers(nova.chat) >= 2)
    const task = db.prepare("SELECT chat FROM tasks t JOIN chats c ON c.id = t.chat WHERE c.title = 'Look closer'").get()!.chat as string
    assert.deepEqual([worksFor(db, task)!.givers, bothMay(db, task, "web")], [[own.id], false])
    assert.deepEqual(worksFor(db, nova.chat)!.givers, [own.id], "that answer is for it as well")
    assert.ok(seen.every((s) => !s.web))
    // It is Nova's own task, so Nova can look at it.
    a.ai.next.push([{ name: "tasks", input: {} }])
    await a.send(ana, nova.chat, "How are they?")
    await a.answered(ana, nova.chat)
    assert.match(JSON.stringify(a.ai.asked.at(-1)!.messages.slice(-1)), /Look closer/)
  })

  test("what it waits for there is for both bots too, once that comes", async (t) => {
    const { a, own, nova, set, acts, seen, web, db, ana, answers, others } = await setup(t)
    web(own.id, false); web(nova.id, true)
    const { source } = await a.ok(ana, "POST", "/v1/events/sources", { id: randomUUID(), name: "Shop", kind: "other" })
    await set()
    await acts(first, { name: "wait_for", input: { from: "Shop", what: "the release", words: ["release"] } })
    a.ai.next.push([look, friday])
    const before = await answers(nova.chat), came = await fetch(`${a.base}/v1/events/in/${source.address}`, { method: "POST", body: "The release is out", headers: { connection: "close", authorization: `Bearer ${source.secret}` } })
    assert.equal(came.status, 200)
    await until("the answer to it", async () => await answers(nova.chat) > before)
    assert.deepEqual([seen.map((s) => [s.web, s.givers]), worksFor(db, nova.chat)!.givers], [[[false, [own.id]]], [own.id]])
    assert.deepEqual((await others()).map((s) => [s.bot, s.state]), [[own.id, "on"]], "it still knows for which scheduled task that is")
  })

  test("so is what it waits for of a repository that Fenir can't see, where its answer goes on first", async (t) => {
    const { a, own, nova, set, acts, seen, web, db, ana, answers } = await setup(t, { look: { can: () => true, now: async () => { throw new NotThere("Nobody can see it.") } } })
    web(own.id, false); web(nova.id, true)
    const { source } = await a.ok(ana, "POST", "/v1/events/sources", { id: randomUUID(), name: "GitHub", kind: "github", asks: true })
    await set()
    assert.match(await acts(first, { name: "wait_for", input: { from: "GitHub", what: "a comment", kind: "comment", about: "kai/shop#12" } }), /You wait all the same/)
    a.ai.next.push([look])
    const before = await answers(nova.chat), body = JSON.stringify({ action: "created", repository: { full_name: "kai/shop" }, sender: { login: "mia" }, issue: { number: 12, title: "Lamps", pull_request: {} }, comment: { id: 1, body: "Look again", user: { login: "mia" }, html_url: "https://github.com/kai/shop/pull/12#c1" } })
    const came = await fetch(`${a.base}/v1/events/in/${source.address}`, { method: "POST", body, headers: { connection: "close", "x-github-event": "issue_comment", "x-github-delivery": randomUUID(), "x-hub-signature-256": `sha256=${createHmac("sha256", source.secret).update(body).digest("hex")}` } })
    assert.equal(came.status, 200)
    await until("the answer to it", async () => await answers(nova.chat) > before)
    assert.deepEqual([seen.map((s) => [s.web, s.givers]), worksFor(db, nova.chat)!.givers], [[[false, [own.id]]], [own.id]])
  })

  test("so is the browser, once the person gives it back after that answer", async (t) => {
    const { own, nova, set, acts, db, answers, others, a, ana } = await setup(t)
    await set()
    await acts(first)
    db.prepare("UPDATE bots SET browser = 1").run()
    db.prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(nova.chat)
    a.ai.next.push([friday])
    const before = await answers(nova.chat)
    openTasks(a.server, openChats(a.server)).gaveBack(a.server.access(ana.person, ana.space), nova.chat, () => false)
    assert.deepEqual(db.prepare("SELECT w.giver FROM works_for w JOIN messages m ON m.id = w.message WHERE m.card ->> 'kind' = 'back'").all().map((r) => r.giver), [own.id])
    await a.stop(); await a.start()
    await until("the answer to it", async () => await answers(nova.chat) > before)
    assert.deepEqual((await others()).map((s) => s.bot), [own.id])
  })

  test("what the bot does by itself meanwhile is its own: its schedules, what the person starts, and its commands from another answer", async (t) => {
    const { a, ana, own, nova, set, acts, db, clock } = await setup(t), who = a.server.access(ana.person, ana.space), chats = openChats(a.server), approvals = openApprovals(chats), mine = randomUUID(), task = randomUUID()
    await set()
    await a.ok(ana, "POST", "/v1/schedules", { id: mine, bot: nova.id, chat: nova.chat, words: "say Plants", at: "2027-01-06T05:00", job: { title: "Plants" } })
    await acts(first)
    const answer = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(nova.chat)!.id as string
    db.prepare("UPDATE bots SET commands = 'ask' WHERE id = ?").run(nova.id)
    db.prepare("INSERT INTO allowed (bot, of, value, title, at, giver) VALUES (?, 'command', 'make', '', 1, ?)").run(nova.id, own.id)
    assert.deepEqual([approvals.allowed(who, nova.chat, "command", "make"), approvals.allowed(who, nova.chat, "command", "make", null, null)], ["always", undefined])
    await a.ok(ana, "POST", "/v1/tasks", { id: task, from: nova.chat, goal: "say Hello", title: "Hello" })
    clock.now = Date.parse("2027-01-06T05:00:00Z")
    let run: string | undefined
    await until("its run", async () => (run = (await a.ok(ana, "GET", `/v1/schedules/${mine}`)).comings[0]?.run?.task) !== undefined)
    assert.deepEqual([worksFor(db, task)!.givers, worksFor(db, run!)!.givers], [[], []])
    await a.send(ana, nova.chat, "say Hi"); await a.answered(ana, nova.chat)
    assert.deepEqual([worksFor(db, nova.chat)!.givers, worksFor(db, nova.chat, answer)!.givers, whoseRights(db, nova.chat, "commands", undefined, answer)], [[], [own.id], [nova.id, own.id]])
  })

  test("a question names all bots that it is for, and one that is deleted allows nothing", async (t) => {
    const { a, ana, own, nova, set, acts, db } = await setup(t), who = a.server.access(ana.person, ana.space), chats = openChats(a.server), approvals = openApprovals(chats)
    await set()
    await acts(first)
    const answer = db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(nova.chat)!.id as string, milo = (await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Milo", model })).bot.id as string
    db.prepare("INSERT INTO works_for (giver, message) VALUES (?, ?)").run(milo, answer)
    void approvals.ask(who, nova.chat, answer, { of: "command", value: "make", title: "x", may: ["once", "always"] }, AbortSignal.timeout(5000)).catch(() => {})
    const q = db.prepare("SELECT id FROM approvals").get()!.id as string
    assert.deepEqual([approvals.answer(who, q, "once").givers, forWhom(db, nova.chat)], [[own.id, milo], `For ${own.name} and Milo, `])
    await a.ok(ana, "DELETE", `/v1/bots/${milo}`, { name: "Milo" })
    assert.equal(approvals.allowed(who, nova.chat, "command", "make"), undefined)
  })

  test("a run that can't begin counts as failed, so the schedule is paused when it should be", async (t) => {
    const { a, ana, set, all, db, id, clock } = await setup(t), asked = a.ai.asked.length
    await set()
    await a.ok(ana, "PUT", "/v1/schedules/fails", { fails: 1 })
    db.prepare("UPDATE schedules SET job = json_set(job, '$.repository', ?) WHERE id = ?").run(randomUUID(), id)
    clock.now = first
    await until("the run's end", async () => (await all())[0]!.last?.run?.how === "failed")
    const [s] = await all()
    assert.deepEqual([s!.state, s!.next, a.ai.asked.length], ["paused", null, asked])
  })

  test("it can't hand that on to a third bot", async (t) => {
    const { a, ana, set, acts, db } = await setup(t)
    await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Milo", model })
    await set()
    assert.match(await acts(first, { name: "start_task", input: { title: "On", goal: "say Hello", bot: "Milo" } }), /can't be handed on/)
    assert.equal(db.prepare("SELECT 1 FROM chats WHERE title = 'On'").get(), undefined)
  })

  test("what it sets up for it stays with the first bot and comes back to Nova, and the same twice is one", async (t) => {
    const { own, nova, set, acts, others, clock, a, ana, fenir, db, id } = await setup(t)
    await set()
    assert.match(await acts(first, friday), /Set\. r-/)
    assert.match(await acts(first + day, friday), /It is set already/)
    const [s, ...more] = await others() as Schedule[]
    assert.deepEqual([s!.bot, s!.state, s!.wants, s!.job?.by, s!.job?.act, more], [own.id, "on", null, nova.id, "Tell me when release 5 is out", []])
    // It can change what follows, and a result never chooses who acts.
    assert.match(await acts(first + 2 * day, { name: "reminder", input: { do: "change", code: `r-${s!.id.slice(0, 8)}`, at: "2027-01-08T10:00" } }), /Changed/)
    assert.match(await acts(first + 3 * day, { name: "reminder", input: { do: "change", code: `r-${id.slice(0, 8)}`, task: { by: own.name } } }), /only the person chooses another bot/)
    clock.now = Date.parse("2027-01-08T10:00:00Z")
    await until("Nova to act on that too", async () => (await fenir(nova.chat)).some((m) => m.card?.kind === "result" && m.card.schedule === s!.id))
    const task = (await a.ok(ana, "GET", `/v1/schedules/${s!.id}`)).comings[0].run.task as string
    assert.deepEqual(worksFor(db, task)!.givers, [nova.id], "its run does no more than Nova may")
  })

  test("once the bot that was to act is deleted, the result is in Inbox and says so", async (t) => {
    const { a, ana, nova, set, clock, home, fenir } = await setup(t)
    await set({ to: "history" })
    await a.ok(ana, "DELETE", `/v1/bots/${nova.id}`, { name: "Nova" })
    clock.now = first
    await until("the result", async () => (await a.ok(ana, "GET", "/v1/inbox")).runs.length === 1)
    const { chat } = (await a.ok(ana, "GET", "/v1/inbox")).runs[0]
    assert.match((await fenir(chat.id)).at(-1)!.text, /The bot that was to act on this is deleted/)
    assert.deepEqual(await fenir(home), [])
  })

  test("once the bot whose task it was is deleted, nothing of it may do more than before", async (t) => {
    const { a, ana, own, nova, set, acts, db, web } = await setup(t)
    web(nova.id, true)
    await set()
    await acts(first)
    await a.ok(ana, "DELETE", `/v1/bots/${own.id}`, { name: own.name })
    assert.equal(bothMay(db, nova.chat, "web"), false)
  })

  test("what the person lets it do is for these two, never for the rest of its Bot Chat", async (t) => {
    const { a, ana, own, nova, set, acts, db } = await setup(t), who = a.server.access(ana.person, ana.space), chats = openChats(a.server), approvals = openApprovals(chats), ask = () => approvals.ask(who, nova.chat, db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'model' ORDER BY created DESC LIMIT 1").get(nova.chat)!.id as string, { of: "command", value: "make", title: "Nova wants to run make", may: ["once", "chat", "always"] }, AbortSignal.timeout(5000))
    db.prepare("UPDATE bots SET commands = 'ask'").run()
    db.prepare("INSERT INTO allowed (bot, chat, of, value, title, at) VALUES (?, ?, 'command', 'make', '', 1)").run(nova.id, nova.chat)
    assert.equal(approvals.allowed(who, nova.chat, "command", "make"), "chat", "for its own work there")
    await set()
    await acts(first)
    assert.equal(approvals.allowed(who, nova.chat, "command", "make"), undefined)
    const said = ask(), q = db.prepare("SELECT id, may FROM approvals").get() as { id: string; may: string }
    assert.deepEqual(JSON.parse(q.may), ["once", "always"])
    assert.equal(approvals.answer(who, q.id, "always").giver, own.id)
    assert.equal(await said, "always")
    assert.equal(approvals.allowed(who, nova.chat, "command", "make"), "always")
    assert.deepEqual(db.prepare("SELECT giver FROM allowed WHERE chat IS NULL").all().map((r) => r.giver), [own.id])
  })

  test("what the first bot is to forget goes there too", async (t) => {
    const { a, own, nova, set, acts, db } = await setup(t), { forget } = await import("../src/memory/forget.ts")
    await set()
    await acts(first)
    const has = (bot: string) => db.prepare("SELECT 1 FROM hidden h JOIN messages m ON m.id = h.message WHERE m.chat = ?").get(bot === nova.id ? nova.chat : own.chat) !== undefined
    assert.equal(has(nova.id), false)
    forget(db, { bot: own.id, memories: [], text: "Release 5 is postponed to Friday" }, { at: 1 })
    assert.equal(has(nova.id), true)
    void a
  })

  test("a bot sets it so if the person asks, hears only the names of their other bots, and an older app takes nothing away", async (t) => {
    const { a, ana, chat, nova, others } = await setup(t), ben = a.person("Ben", "member")
    await a.ok(ben, "POST", "/v1/bots", { id: randomUUID(), name: "Milo", model })
    const input = (by: string) => ({ do: "set", at: "2027-01-08T09:00", text: "Look whether the harbour is open", task: { title: "Harbour", act: "Tell me if it is", by }, quote: "Look on Friday whether the harbour is open, and have Nova tell me if it is" })
    a.ai.next.push([{ name: "reminder", input: input("Milo") }], [{ name: "reminder", input: input("nova") }])
    await a.send(ana, chat, "Look on Friday whether the harbour is open, and have Nova tell me if it is")
    await a.answered(ana, chat)
    assert.match(JSON.stringify(a.ai.asked), /There is no bot called \\+"Milo\\+"/)
    assert.match(JSON.stringify(a.ai.asked), /There are: [^"]*Nova\./)
    const [s] = await others()
    assert.deepEqual([s!.state, s!.job?.by, s!.job?.act], ["on", nova.id, "Tell me if it is"])
    const { by: _, ...older } = s!.job!
    assert.equal((await a.ok(ana, "PATCH", `/v1/schedules/${s!.id}`, { job: { ...older, title: "The harbour" } })).schedule.job.by, nova.id)
    assert.equal((await a.ok(ana, "PATCH", `/v1/schedules/${s!.id}`, { job: { ...older, by: null } })).schedule.job.by, undefined)
  })

  test("another person's bot reads like one that doesn't exist", async (t) => {
    const { a, set, all } = await setup(t), ben = a.person("Ben", "member"), his = (await a.bots(ben))[0]!
    for (const by of [his.id, randomUUID()]) assert.equal((await set({ by })).status, 404)
    assert.deepEqual(await all(), [])
  })
})
