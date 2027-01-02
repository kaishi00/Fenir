// What a person writes while their bot is working: it steers, interrupts or waits.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { parseChat, type Chat, type Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { app } from "./app.ts"

/** Something that a test lets go on, one at a time. */
function gate() {
  const waiting: (() => void)[] = []
  return { go: () => new Promise<void>((r) => waiting.push(r)), next: async () => { await until("the next step", () => waiting.length > 0); waiting.shift()!() } }
}
/** A chat whose bot has a tool that waits for the test. `hears`: it ends early when the person wrote something. */
async function setup(t: TestContext, { hears = false, small = 8000, now }: { hears?: boolean; small?: number; now?: () => number } = {}) {
  const g = gate(), calls: string[] = []
  let reads: Tool | undefined
  const tool: Tool = {
    name: "note", description: "Writes something down.", work: "too", input: { type: "object", properties: { text: { type: "string" } } },
    async run(_, __, { text }, ___, news) {
      calls.push(String(text))
      return { text: await Promise.race([g.go().then(() => `noted ${text}`), ...(hears ? [new Promise<string>((r) => { if (news!.aborted) r("heard you"); news!.addEventListener("abort", () => r("heard you")) })] : [])]) }
    },
  }
  const a = await app(t, { tools: (long) => { reads = long.tool; return [tool] }, tasks: true, small, ...(now ? { now } : {}) }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  const get = async (c = chat): Promise<Chat> => parseChat((await a.ok(ana, "GET", `/v1/chats/${c}`)).chat)
  return {
    a, ana, chat, calls, get, next: g.next,
    /** What the bot gets when it reads this. */
    read: async (what: string) => (await reads!.run(a.server.access(ana.person, ana.space), chat, { what }, new AbortController().signal)).text,
    send: (text: string, more: object = {}, id: string = randomUUID(), c = chat) => a.ok(ana, "POST", `/v1/chats/${c}/messages`, { id, text, ...more }),
    change: (id: string, body: object) => a.ok(ana, "PATCH", `/v1/chats/${chat}/waiting/${id}`, body),
    /** The chat in short. */
    all: async (c = chat) => (await a.messages(ana, c)).map((m) => (m.from === "model" ? `${m.state}: ${m.text}` : m.from === "person" ? m.text : m.card?.kind)),
    waits: async (c = chat) => ((await get(c)).waiting ?? []).map((w) => (w.held ? `held ${w.text}` : w.text)),
    writing: async (c = chat) => { let m: Message | undefined; await until("an answer under way", async () => { m = (await a.messages(ana, c)).findLast((x) => x.from === "model" && x.state === "writing"); return m }); return m!.id },
    quiet: (c = chat) => until("quiet", async () => { const x = await get(c); return x.doing === "nothing" && (await a.messages(ana, c)).at(-1)!.from === "model" }),
  }
}

test("one that waited says when the person sent it, and when its turn came", { tags: ["chat.time"] }, async (t) => {
  let clock = Date.parse("2026-12-30T22:50:00Z")
  const s = await setup(t, { now: () => clock }), zone = "Europe/Berlin"
  await s.send("use note 1 x", { zone })
  await until("the step", () => s.calls.length === 1)
  await s.send("say Tomorrow", { how: "queue", zone })
  clock += 40 * 60_000
  await s.next()
  await until("both answers", async () => (await s.all()).at(-1) === "done: Tomorrow")
  assert.equal(s.a.ai.notes.at(-1)!.at(-1)!.replace(/^\d+ /, ""), "<from-fenir>\nThe person sent this on Wednesday, December 30, 2026 at 11:50 PM (Europe/Berlin).\nIt is now Thursday, December 31, 2026 at 12:30 AM (Europe/Berlin).\n</from-fenir>")
  assert.equal(s.a.db(s.ana).prepare("SELECT day FROM messages WHERE text = 'say Tomorrow'").get()!.day, "2026-12-30", "what it says of tomorrow counts from there")
})

test("one that waited only seconds says when it was sent if another day began meanwhile", { tags: ["chat.time"] }, async (t) => {
  let clock = Date.parse("2026-12-30T22:59:50Z")
  const s = await setup(t, { now: () => clock }), zone = "Europe/Berlin", last = () => s.a.ai.notes.at(-1)!.at(-1)!
  await s.send("use note 1 x", { zone })
  await until("the step", () => s.calls.length === 1)
  await s.send("say Tomorrow", { how: "queue", zone })
  clock += 20_000
  await s.next()
  await until("both answers", async () => (await s.all()).at(-1) === "done: Tomorrow")
  assert.match(last(), /sent this on Wednesday, December 30, 2026 at 11:59 PM .*\nIt is now Thursday, December 31, 2026 at 12:00 AM /)
  // The clock is set back. Its messages stay in order, and the bot hears the time that it is.
  clock -= 3 * 3600_000
  await s.send("say Back", { zone })
  await s.quiet()
  assert.match(last(), /^\d+ <from-fenir>\nIt is now Wednesday, December 30, 2026 at 9:00 PM \(Europe\/Berlin\)\.\n<\/from-fenir>$/)
})

test("asked again after it had used tools, the bot hears the time after what it did, so that all of that stays as it was", { tags: ["chat.time"] }, async (t) => {
  let clock = Date.parse("2026-12-30T08:00:00Z")
  const s = await setup(t, { now: () => clock })
  await s.send("use note 2 x", { zone: "Europe/Berlin" })
  await until("the step", () => s.calls.length === 1)
  await s.next()
  await until("the next step", () => s.calls.length === 2)
  const [before, notes] = [s.a.ai.asked.at(-1)!.messages, s.a.ai.notes.at(-1)!]
  await s.a.ok(s.ana, "POST", `/v1/chats/${s.chat}/stop`, { message: await s.writing() })
  await until("the end", async () => (await s.all()).at(-1)!.startsWith("stopped"))
  clock += 6 * 3600_000
  await s.a.ok(s.ana, "POST", `/v1/chats/${s.chat}/again`, { message: (await s.a.messages(s.ana, s.chat)).at(-1)!.id })
  await s.quiet()
  const after = s.a.ai.asked.at(-1)!.messages
  assert.deepEqual([after.slice(0, before.length), s.a.ai.notes.at(-1)], [before, notes])
  assert.deepEqual(after.at(-1), { from: "person", text: "<from-fenir>\nYou are asked again, and it is now Wednesday, December 30, 2026 at 3:00 PM (Europe/Berlin).\n</from-fenir>" })
})

test("after a step that took hours the bot hears what time it is by then", { tags: ["chat.time"] }, async (t) => {
  let clock = Date.parse("2026-12-30T22:50:00Z")
  const s = await setup(t, { now: () => clock }), result = () => { const m = s.a.ai.asked.at(-1)!.messages.at(-1)!; return m.from === "tool" && m.text }
  await s.send("use note 2 x", { zone: "Europe/Berlin" })
  await until("the step", () => s.calls.length === 1)
  await s.next()
  await until("the next step", () => s.calls.length === 2)
  assert.equal(result(), "noted x")
  clock += 9 * 3600_000
  await s.next()
  await s.quiet()
  const last = result() as string
  assert.ok(last.startsWith("noted x\n\n") && last.endsWith("\n\n<from-fenir>\nIt is now Thursday, December 31, 2026 at 8:50 AM (Europe/Berlin).\n</from-fenir>"), last) // between them it hears that it did the same twice
})

describe("Steer", { tags: ["chat.steer"] }, () => {
  test("the bot reads it in its very next request, with what its step gave, and nothing is cut off", async (t) => {
    const s = await setup(t)
    await s.send("use note 3 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say Only once, please")
    await s.next()
    await s.quiet()
    assert.deepEqual(await s.all(), ["use note 3 x", "steered: ", "say Only once, please", "done: Only once, please"])
    assert.deepEqual([s.calls.length, s.a.ai.asked.length], [1, 2])
    assert.deepEqual(s.a.ai.asked[1]!.messages.map((m) => m.from), ["person", "model", "tool", "person"])
    assert.deepEqual(s.a.ai.asked[1]!.messages.slice(0, 1), s.a.ai.asked[0]!.messages, "what the provider has read stays as it was")
    assert.equal(s.a.db(s.ana).prepare("SELECT count(*) AS n FROM notices").get()!.n, 1, "only the end is news")
  })
  test("without a next step it is answered right after, and several together", async (t) => {
    const s = await setup(t)
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say One", { how: "steer" })
    await s.send("say Two", { how: "steer" })
    await s.next()
    await s.quiet()
    assert.deepEqual(await s.all(), ["use note 1 x", "steered: ", "say One", "say Two", "done: Two"])
    await s.send("slow This is the last of it")
    await s.writing()
    await s.send("say And this")
    await s.quiet()
    assert.deepEqual((await s.all()).slice(5), ["slow This is the last of it", "done: This is the last of it", "say And this", "done: And this"])
  })
  test("a tool that only waits hears of it at once", async (t) => {
    const s = await setup(t, { hears: true })
    await s.send("use note 2 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say Never mind")
    await s.quiet()
    assert.deepEqual([(await s.all()).at(-1), s.calls.length, s.a.ai.asked[1]!.messages.find((m) => m.from === "tool")!.text], ["done: Never mind", 1, "heard you"])
  })
})

describe("Interrupt", { tags: ["chat.interrupt"] }, () => {
  test("the answer ends where it is, at once, and the new message is answered", async (t) => {
    const s = await setup(t)
    await s.send("use note 3 x / Let me see.")
    await until("the step", () => s.calls.length === 1)
    const answer = await s.writing(), begun = performance.now()
    await s.send("say Something else", { how: "interrupt", answer })
    assert.equal((await s.a.messages(s.ana, s.chat)).find((m) => m.id === answer && m.from === "model" && m.state === "stopped")?.text, "Let me see.")
    assert.ok(performance.now() - begun < 1000)
    await s.quiet()
    assert.deepEqual(await s.all(), ["use note 3 x / Let me see.", "stopped: Let me see.", "say Something else", "done: Something else"])
    assert.equal(s.calls.length, 1)
    assert.equal((s.a.ai.asked[1]!.messages.find((m) => m.from === "tool") as { text: string }).text, "This didn't finish. It isn't known whether it took effect. If it only looks something up, call it again if you still need that.")
  })
  test("one that comes late, or twice, stops nothing else", async (t) => {
    const s = await setup(t), id = randomUUID()
    await s.send("say First")
    await s.quiet()
    const first = (await s.a.messages(s.ana, s.chat)).at(-1)!.id
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say Late", { how: "interrupt", answer: first })
    await s.next()
    await s.quiet()
    assert.deepEqual((await s.all()).slice(2), ["use note 1 x", "steered: ", "say Late", "done: Late"])
    await s.send("hang")
    const answer = await s.writing()
    await s.send("hang", { how: "interrupt", answer }, id)
    const second = await s.writing()
    await s.send("hang", { how: "interrupt", answer }, id)
    assert.equal(await s.writing(), second)
    assert.equal((await s.a.call(s.ana, "POST", `/v1/chats/${s.chat}/messages`, { id: randomUUID(), text: "say Which?", how: "interrupt" })).status, 400)
  })
  test("it means the work that goes on after a steer too", async (t) => {
    const s = await setup(t)
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    const answer = await s.writing()
    await s.send("hang")
    await s.next()
    await until("the next answer", async () => (await s.all()).at(-1) === "writing: ")
    await s.send("say Now this", { how: "interrupt", answer })
    await s.quiet()
    assert.deepEqual((await s.all()).slice(-3), ["stopped: ", "say Now this", "done: Now this"])
  })
  test("a task goes on with what the person wrote, and isn't stopped", async (t) => {
    const s = await setup(t), task = (await s.a.ok(s.ana, "POST", "/v1/tasks", { id: randomUUID(), from: s.chat, goal: "use note 3 step %n // say Done" })).chat.id
    await until("the step", () => s.calls.length === 1)
    await s.send("say Leave it there", { how: "interrupt", answer: await s.writing(task) }, randomUUID(), task)
    await until("the next step", async () => (await s.all(task)).includes("done: Leave it there"))
    assert.deepEqual((await s.all(task)).slice(0, 4), ["goal", "stopped: ", "say Leave it there", "done: Leave it there"])
    assert.notEqual((await s.get(task)).task!.state, "stopped")
  })
})

describe("Queue", { tags: ["chat.queue"] }, () => {
  test("each waits for the one before it, gets its own answer, and every device sees them", async (t) => {
    const s = await setup(t), f = s.a.follow(s.ana, { state: await s.a.fresh(s.ana) }), id = randomUUID()
    await f.has("start")
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    const { waiting } = await s.send("say One", { how: "queue" }, id)
    assert.deepEqual([waiting.id, waiting.text, waiting.held], [id, "say One", false])
    assert.equal((await s.send("say One", { how: "queue" }, id)).waiting.id, id)
    await s.send("say Two", { how: "queue" })
    assert.deepEqual(await s.waits(), ["say One", "say Two"])
    await until("the other device", () => f.state.chats[s.chat]?.waiting?.length === 2)
    assert.deepEqual(await s.all(), ["use note 1 x", "writing: "], "none of them is in the chat")
    await s.next()
    await until("both", async () => (await s.all()).at(-1) === "done: Two")
    assert.deepEqual((await s.all()).slice(1), ["done: noted x", "say One", "done: One", "say Two", "done: Two"])
    assert.deepEqual(s.a.ai.asked.at(-2)!.messages.filter((m) => m.from === "person").length, 2, "the first never read the second")
    assert.equal((await s.send("say One", { how: "queue" }, id)).message.text, "say One", "asked again, it is there once")
    await until("the other device", () => f.state.chats[s.chat]?.waiting === undefined)
    await f.cut()
    await s.send("say At once", { how: "queue" })
    await s.quiet()
    assert.equal((await s.all()).at(-1), "done: At once")
  })
  test("the skills that the person picked wait with their message, and one that is deleted meanwhile isn't there", { tags: ["skill.use"] }, async (t) => {
    const s = await setup(t), { bot } = await s.get(), add = async (name: string) => (await s.a.ok(s.ana, "POST", "/v1/skills", { id: randomUUID(), bots: [bot], name, description: `For ${name}`, instructions: `The way of ${name}` })).skill.id as string, trip = await add("trip"), meal = await add("meal")
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say With both", { how: "queue", skills: [trip, meal] })
    assert.deepEqual((await s.get()).waiting![0]!.skills, [{ id: trip, name: "trip" }, { id: meal, name: "meal" }])
    await s.a.ok(s.ana, "DELETE", `/v1/skills/${meal}`)
    assert.deepEqual((await s.get()).waiting![0]!.skills, [{ id: trip, name: "trip" }, { id: null, name: null }])
    await s.next()
    await until("its answer", async () => (await s.all()).at(-1) === "done: With both")
    const sent = (await s.a.messages(s.ana, s.chat)).find((m) => m.text === "say With both")!, asked = JSON.stringify([s.a.ai.asked.at(-1), s.a.ai.notes.at(-1)])
    assert.deepEqual("skills" in sent && sent.skills, [{ id: trip, name: "trip" }, { id: null, name: null }])
    assert.deepEqual([asked.includes("The way of trip"), asked.includes("The way of meal")], [true, false])
  })
  for (const [what, end] of [["Stop", "stopped"], ["a failure", "interrupted"]] as const) test(`after ${what} they stay, and go only when the person says so`, async (t) => {
    const s = await setup(t)
    await s.send(what === "Stop" ? "hang" : "slow end early")
    const id = randomUUID()
    if (what === "Stop") {
      const answer = await s.writing()
      for (const text of ["say One", "say Two"]) await s.send(text, { how: "queue" }, text === "say One" ? id : randomUUID())
      await s.a.ok(s.ana, "POST", `/v1/chats/${s.chat}/stop`, { message: answer })
    } else {
      await s.quiet()
      await s.send("use note 1 x // end early")
      await until("the step", () => s.calls.length === 1)
      for (const text of ["say One", "say Two"]) await s.send(text, { how: "queue" }, text === "say One" ? id : randomUUID())
      await s.next()
    }
    await until("the end", async () => (await s.all()).at(-1)!.startsWith(end))
    assert.deepEqual(await s.waits(), ["held say One", "held say Two"])
    // Something else in between doesn't let them go.
    await s.send("say Wait")
    await s.quiet()
    assert.deepEqual([(await s.all()).at(-1), (await s.waits()).length], ["done: Wait", 2])
    await s.change(id, { how: "queue" })
    await s.quiet()
    assert.deepEqual([(await s.all()).at(-1), await s.waits()], ["done: One", ["held say Two"]])
  })
  test("after an interrupt they go on waiting, and go after it", async (t) => {
    const s = await setup(t)
    await s.send("hang")
    const answer = await s.writing()
    await s.send("say Later", { how: "queue" })
    await s.send("say Now", { how: "interrupt", answer })
    await until("both", async () => (await s.all()).at(-1) === "done: Later")
    assert.deepEqual(await s.all(), ["hang", "stopped: ", "say Now", "done: Now", "say Later", "done: Later"])
  })
  test("one is taken back, or steers or interrupts after all", async (t) => {
    const s = await setup(t), [one, two, three] = [randomUUID(), randomUUID(), randomUUID()], at = `/v1/chats/${s.chat}/waiting/`
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    for (const [id, text] of [[one, "say One"], [two, "hang"], [three, "say Three"]]) await s.send(text!, { how: "queue" }, id)
    await s.a.ok(s.ana, "DELETE", at + one)
    await s.a.ok(s.ana, "DELETE", at + one)
    assert.equal((await s.a.call(s.ana, "POST", `/v1/chats/${s.chat}/messages`, { id: one, text: "say One", how: "queue" })).status, 409, "a device that didn't hear of it can't send it again")
    await s.change(two, { how: "steer" })
    await s.change(two, { how: "steer" })
    await s.next()
    await until("the steer", async () => (await s.all()).at(-1) === "writing: ")
    assert.deepEqual([await s.all(), await s.waits()], [["use note 1 x", "steered: ", "hang", "writing: "], ["say Three"]])
    await s.change(three, { how: "interrupt", answer: await s.writing() })
    await s.quiet()
    assert.deepEqual([(await s.all()).slice(3), await s.waits()], [["stopped: ", "say Three", "done: Three"], []])
    assert.equal((await s.a.call(s.ana, "DELETE", at + three)).status, 409)
    assert.equal((await s.a.call(s.ana, "PATCH", at + randomUUID(), { how: "steer" })).status, 404)
  })
  test("a restart of the server loses none and sends none, also where the answer goes on", async (t) => {
    const s = await setup(t)
    await s.send("use note 1 x")
    await until("the step", () => s.calls.length === 1)
    await s.send("say Still here", { how: "queue" })
    await s.a.stop()
    await s.a.start()
    await until("the rest of the answer", async () => (await s.all()).at(-1)!.startsWith("done: "))
    assert.deepEqual([await s.waits(), (await s.all()).length, s.calls.length], [["held say Still here"], 2, 1])
  })
  test("in a task it waits until that has ended", async (t) => {
    const s = await setup(t), task = (await s.a.ok(s.ana, "POST", "/v1/tasks", { id: randomUUID(), from: s.chat, goal: "use note 2 step %n // say Done" })).chat.id
    await until("the step", () => s.calls.length === 1)
    await s.send("say One more thing", { how: "queue" }, randomUUID(), task)
    await s.next()
    await until("the second step", () => s.calls.length === 2)
    assert.deepEqual(await s.waits(task), ["say One more thing"])
    await s.next()
    await until("both", async () => (await s.all(task)).at(-1) === "done: One more thing")
    assert.deepEqual(await s.all(task), ["goal", "done: Done", "say One more thing", "done: One more thing"])
    await s.send("use note 1 more // say Noted", {}, randomUUID(), task)
    await until("more work", () => s.calls.length === 3)
    await s.send("say Not now", { how: "queue" }, randomUUID(), task)
    await s.a.ok(s.ana, "POST", `/v1/tasks/${task}/stop`)
    assert.deepEqual([await s.waits(task), (await s.get(task)).task!.state], [["held say Not now"], "stopped"])
  })
  test("one that had ended keeps its result when its answer is stopped, and what waits stays for the person", async (t) => {
    const s = await setup(t), task = (await s.a.ok(s.ana, "POST", "/v1/tasks", { id: randomUUID(), from: s.chat, goal: "say Done" })).chat.id
    await until("its end", async () => (await s.get(task)).task!.state === "done")
    await s.send("hang", {}, randomUUID(), task)
    await s.writing(task)
    await s.send("say Not now", { how: "queue" }, randomUUID(), task)
    await s.a.ok(s.ana, "POST", `/v1/tasks/${task}/stop`)
    assert.deepEqual([await s.waits(task), (await s.get(task)).task!.state], [["held say Not now"], "done"])
  })
})

describe("a task that waits", () => {
  const begin = async (s: Awaited<ReturnType<typeof setup>>, goal: string, more: object = {}): Promise<string> => (await s.a.ok(s.ana, "POST", "/v1/tasks", { id: randomUUID(), from: s.chat, goal, ...more })).chat.id
  const why = (s: Awaited<ReturnType<typeof setup>>, task: string, is: string) => until(`it to wait for ${is}`, async () => { const { task: x } = await s.get(task); return x!.state === "waiting" && x!.why === is })

  test("what was queued goes in once the task asks the person something", { tags: ["chat.queue"] }, async (t) => {
    const s = await setup(t), task = await begin(s, "use note 1 x // ask Which one?")
    await until("the step", () => s.calls.length === 1)
    await s.send("say The blue one", { how: "queue" }, randomUUID(), task)
    await s.next()
    await until("its end", async () => (await s.get(task)).task!.state === "done")
    assert.deepEqual([(await s.all(task)).slice(-2), await s.waits(task)], [["say The blue one", "done: The blue one"], []])
  })
  test("one that was held goes in with Send while the task asks", { tags: ["chat.queue"] }, async (t) => {
    const s = await setup(t), task = await begin(s, "ask Which one?"), id = randomUUID()
    await why(s, task, "person")
    // As after a restart in the moment between the question and what waited for it.
    s.a.db(s.ana).prepare("INSERT INTO waiting (id, chat, text, zone, how, held, created) VALUES (?, ?, 'say The red one', 'UTC', 'queue', 1, 1)").run(id, task)
    await s.a.ok(s.ana, "PATCH", `/v1/chats/${task}/waiting/${id}`, { how: "queue" })
    await until("its end", async () => (await s.get(task)).task!.state === "done")
    assert.equal((await s.all(task)).at(-1), "done: The red one")
  })
  test("a steer whose file comes after the answer ended still goes in", { tags: ["chat.steer"] }, async (t) => {
    const s = await setup(t), task = await begin(s, "use note 60 step %n // say Done", { most: 1000 }), file = randomUUID(), bytes = Buffer.from("Two liters of milk")
    await until("the step", () => s.calls.length === 1)
    await s.a.ok(s.ana, "POST", "/v1/files", { id: file, name: "milk.txt", size: bytes.length })
    await s.send("say With a file", { files: [file] }, randomUUID(), task)
    await s.send("say Later", { how: "queue" }, randomUUID(), task)
    let over = false
    const steps = (async () => { let gone = 0; while (!over) { if (s.calls.length > gone) { gone++; await s.next() } await new Promise((r) => setTimeout(r, 5)) } })()
    await why(s, task, "limit")
    assert.deepEqual(await s.waits(task), ["say With a file", "say Later"])
    assert.equal((await fetch(`${s.a.base}/v1/files/${file}/bytes?at=0`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${s.ana.secret}` }, body: bytes })).status, 200)
    await until("it is in the chat", async () => (await s.all(task)).includes("say With a file"))
    assert.deepEqual(await s.waits(task), ["say Later"], "the task isn't done")
    await s.a.ok(s.ana, "PATCH", `/v1/tasks/${task}`, { most: 1_000_000 })
    await until("both", async () => (await s.all(task)).at(-1) === "done: Later")
    over = true
    await steps
  })
  test("an interrupt that names the part before reaches the one that is being written", { tags: ["chat.interrupt"] }, async (t) => {
    const s = await setup(t), task = await begin(s, "use note 60 step %n // say Done", { most: 1000 })
    while ((await s.get(task)).task!.state !== "waiting") { const n = s.calls.length; if (n) await s.next(); await until("another step, or its end", async () => s.calls.length > n || (await s.get(task)).task!.state === "waiting") }
    const before = (await s.a.messages(s.ana, task)).findLast((m) => m.from === "model")!.id
    await s.a.ok(s.ana, "PATCH", `/v1/tasks/${task}`, { most: 1_000_000 })
    const now = await s.writing(task)
    assert.notEqual(now, before)
    await s.send("say Leave it", { how: "interrupt", answer: before }, randomUUID(), task)
    await until("the answer", async () => (await s.all(task)).includes("done: Leave it"))
    assert.equal((await s.a.messages(s.ana, task)).find((m) => m.id === now)!.from === "model" && ((await s.a.messages(s.ana, task)).find((m) => m.id === now) as { state: string }).state, "stopped")
  })
})

test("one that can't be sent at its turn stays and says why when the person sends it", { tags: ["chat.queue"] }, async (t) => {
  const s = await setup(t), id = randomUUID()
  await s.a.ok(s.ana, "PATCH", `/v1/chats/${s.chat}`, { model: { account: "stand-in", model: "stand-in-small" } })
  await s.send("use note 1 x")
  await until("the step", () => s.calls.length === 1)
  await s.send(`say ${"far too long ".repeat(40_000)}`, { how: "queue" }, id)
  await s.next()
  await s.quiet()
  await until("it to be held", async () => (await s.get()).waiting![0]!.held)
  assert.equal((await s.all()).length, 2)
  const r = await s.a.call(s.ana, "PATCH", `/v1/chats/${s.chat}/waiting/${id}`, { how: "queue" })
  assert.deepEqual([r.status, /too long/.test(r.body.error)], [409, true])
  assert.equal((await s.get()).waiting!.length, 1)
})

describe("with files", () => {
  async function withFiles(t: TestContext) {
    const s = await setup(t)
    /** Says that a file comes. `put` brings what is in it. */
    async function file(name: string, text: string) {
      const id = randomUUID(), bytes = Buffer.from(text)
      await s.a.ok(s.ana, "POST", "/v1/files", { id, name, size: bytes.length })
      const put = async () => assert.equal((await fetch(`${s.a.base}/v1/files/${id}/bytes?at=0`, { method: "PUT", headers: { connection: "close", authorization: `Bearer ${s.ana.secret}` }, body: bytes })).status, 200)
      const over = () => until("the file", async () => ["ready", "failed"].includes((await s.a.ok(s.ana, "GET", `/v1/files/${id}`)).file.state))
      return { id, put, over }
    }
    const begin = async () => { await s.send("use note 2 x"); await until("the step", () => s.calls.length === 1) }
    return { ...s, file, begin, there: async (text: string) => (await s.a.messages(s.ana, s.chat)).find((m) => m.from === "person" && m.text === text) }
  }
  const names = (m: Message | undefined) => (m?.from === "person" ? (m.files ?? []).map((f) => f.name) : undefined)

  test("the bot can't read a file that only waits, also after it was taken back, and Remove deletes it", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), g = await s.file("eggs.txt", "Six eggs"), id = randomUUID(), other = randomUUID(), db = s.a.db(s.ana), { read } = s
    for (const x of [f, g]) await x.put()
    await s.begin()
    await s.send("say Read it", { how: "queue", files: [f.id] }, id)
    await s.send("say And this", { how: "queue", files: [g.id] }, other)
    await until("both to be read", () => db.prepare("SELECT count(*) AS n FROM long WHERE whole = 1").get()!.n === 2)
    await assert.rejects(read("milk.txt"), /nothing here/)
    await s.a.ok(s.ana, "DELETE", `/v1/chats/${s.chat}/waiting/${id}`)
    await assert.rejects(read("milk.txt"), /nothing here/)
    assert.equal((await s.a.call(s.ana, "GET", `/v1/files/${f.id}`)).status, 200, "it can be in a message box")
    await s.a.ok(s.ana, "DELETE", `/v1/chats/${s.chat}/waiting/${other}?files=drop`)
    assert.equal((await s.a.call(s.ana, "GET", `/v1/files/${g.id}`)).status, 404)
    // Thrown away late, from another tab: the file is in a new message by then.
    await s.send("say Again", { files: [f.id] })
    assert.match(await read("milk.txt"), /Two liters of milk/)
    await s.a.ok(s.ana, "DELETE", `/v1/chats/${s.chat}/waiting/${id}?files=drop`)
    assert.equal((await s.a.call(s.ana, "GET", `/v1/files/${f.id}`)).status, 200)
  })
  test("a file that another bot has doesn't reach this one before its message does", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), id = randomUUID(), db = s.a.db(s.ana), second = randomUUID(), theirs = randomUUID()
    await f.put(); await f.over()
    await s.a.ok(s.ana, "POST", "/v1/bots", { id: second, name: "Nova" })
    await s.a.ok(s.ana, "POST", "/v1/chats", { id: theirs, bot: second, model: { account: "stand-in", model: "stand-in" } })
    await s.send("say Here", { files: [f.id] }, randomUUID(), theirs)
    await until("the answer", async () => (await s.all(theirs)).at(-1) === "done: Here")
    await s.begin()
    await s.send("say There", { how: "queue", files: [f.id] }, id)
    await until("it to be read for both", () => db.prepare("SELECT count(*) AS n FROM long WHERE whole = 1").get()!.n === 2)
    await assert.rejects(s.read("milk.txt"), /nothing here/)
    await s.a.ok(s.ana, "DELETE", `/v1/chats/${s.chat}/waiting/${id}`)
    await assert.rejects(s.read("milk.txt"), /nothing here/)
    await s.send("say There", { files: [f.id] })
    assert.match(await s.read("milk.txt"), /Two liters of milk/)
  })
  test("the same message again counts only with the same files in the same order", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), g = await s.file("eggs.txt", "Six eggs"), id = randomUUID()
    for (const x of [f, g]) { await x.put(); await x.over() }
    await s.begin()
    await s.send("say Both", { how: "queue", files: [f.id, g.id] }, id)
    await s.send("say Both", { how: "queue", files: [f.id, g.id] }, id)
    for (const files of [[g.id, f.id], [f.id]]) assert.match((await s.a.call(s.ana, "POST", `/v1/chats/${s.chat}/messages`, { id, text: "say Both", zone: "UTC", how: "queue", files })).body.error, /already has this ID/)
  })
  test("deleting a chat leaves a file that waits in another", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), other = await s.a.chat(s.ana)
    await f.put(); await f.over()
    await s.send("say Here", { files: [f.id] }, randomUUID(), other)
    await s.begin()
    await s.send("say There", { how: "queue", files: [f.id] })
    await until("the answer", async () => (await s.all(other)).at(-1) === "done: Here")
    await s.a.ok(s.ana, "DELETE", `/v1/chats/${other}`)
    assert.deepEqual((await s.get()).waiting![0]!.files!.map((x) => x.state), ["ready"])
  })
  test("an interrupt for an answer that is over holds up nothing with its file", { tags: ["chat.interrupt"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk")
    await s.send("say Before")
    await s.quiet()
    const old = (await s.a.messages(s.ana, s.chat)).at(-1)!.id
    await s.begin()
    await s.send("say Late", { how: "interrupt", answer: old, files: [f.id] })
    assert.deepEqual(await s.waits(), ["say Late"])
    await s.send("say Meanwhile")
    await s.next()
    await until("the answer", async () => (await s.all()).includes("done: Meanwhile"))
  })
  test("a queued one keeps them, and goes in with them", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), id = randomUUID()
    await f.put(); await f.over()
    await s.begin()
    await s.send("say Read it", { how: "queue", files: [f.id] }, id)
    await s.send("say Read it", { how: "queue", files: [f.id] }, id) // sent twice, it waits once
    const [w] = (await s.get()).waiting!
    assert.deepEqual([w!.text, w!.how, w!.files!.map((x) => [x.name, x.state])], ["say Read it", "queue", [["milk.txt", "ready"]]])
    await s.next(); await s.next()
    await until("the answer", async () => (await s.all()).at(-1) === "done: Read it")
    assert.deepEqual(names(await s.there("say Read it")), ["milk.txt"])
    assert.match(s.a.ai.notes.at(-1)!.join("\n"), /Two liters of milk/)
  })
  test("one that steers lets the work and what is written later go on until its file is there", { tags: ["chat.steer"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk")
    await s.begin()
    await s.send("say With a file", { files: [f.id] })
    await s.send("use note 3 y")
    assert.deepEqual([(await s.get()).waiting!.map((w) => [w.text, w.how]), await s.there("say With a file")], [[["say With a file", "steer"]], undefined])
    await s.next()
    await until("the later one", () => s.calls.length === 2)
    await f.put(); await f.over()
    assert.equal(await s.there("say With a file"), undefined, "it goes in at a step, not in the middle of one")
    await s.next()
    await until("the answer", async () => (await s.all()).at(-1) === "done: With a file")
    assert.deepEqual([names(await s.there("say With a file")), await s.waits()], [["milk.txt"], []])
    assert.match(s.a.ai.notes.at(-1)!.join("\n"), /Two liters of milk/)
  })
  test("if the bot is done first, it is answered once its file is there", { tags: ["chat.steer"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk")
    await s.begin()
    await s.send("say With a file", { files: [f.id] })
    await s.send("say After it", { how: "queue" })
    await s.next(); await s.next()
    await until("it is in the chat", () => s.there("say With a file"))
    assert.deepEqual(await s.waits(), ["say After it"])
    const asked = s.a.ai.asked.length
    await f.put()
    await until("both answers", async () => (await s.all()).at(-1) === "done: After it")
    assert.deepEqual([(await s.all()).slice(-4), s.a.ai.asked.length], [["say With a file", "done: With a file", "say After it", "done: After it"], asked + 2])
  })
  test("an interrupt ends the answer at once, and only the new one waits for the file", { tags: ["chat.interrupt"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk")
    await s.begin()
    await s.send("say Now this", { how: "interrupt", answer: await s.writing(), files: [f.id] })
    await until("the end of it", async () => (await s.a.messages(s.ana, s.chat)).every((m) => m.from !== "model" || m.state !== "writing"))
    assert.deepEqual([names(await s.there("say Now this")), s.a.ai.asked.length], [["milk.txt"], 1])
    await f.put()
    await until("the answer", async () => (await s.all()).at(-1) === "done: Now this")
    assert.match(s.a.ai.notes.at(-1)!.join("\n"), /Two liters of milk/)
  })
  test("one whose file was deleted stays until the person sends it without", { tags: ["chat.queue"] }, async (t) => {
    const s = await withFiles(t), f = await s.file("milk.txt", "Two liters of milk"), g = await s.file("eggs.txt", "Six eggs"), id = randomUUID(), empty = randomUUID()
    for (const x of [f, g]) { await x.put(); await x.over() }
    await s.begin()
    await s.send("say First", { how: "queue", files: [f.id, g.id] }, id)
    await s.send("", { how: "queue", files: [f.id] }, empty)
    await s.send("say Second", { how: "queue" })
    await s.a.ok(s.ana, "DELETE", `/v1/files/${f.id}`)
    await s.next(); await s.next()
    await until("the second one", async () => (await s.all()).at(-1) === "done: Second")
    assert.deepEqual(await s.waits(), ["held say First", "held "])
    assert.equal((await s.a.call(s.ana, "PATCH", `/v1/chats/${s.chat}/waiting/${empty}`, { how: "steer" })).status, 409)
    await s.change(id, { how: "steer" })
    await until("the first one", async () => (await s.all()).at(-1) === "done: First")
    assert.deepEqual(names(await s.there("say First")), ["eggs.txt"])
    await s.send("say First", { how: "queue", files: [f.id, g.id] }, id) // a device that never heard that it had arrived
    assert.equal((await s.a.messages(s.ana, s.chat)).filter((m) => m.text === "say First").length, 1)
  })
})
