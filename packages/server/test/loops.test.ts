// What is work that goes on, and what is a loop: which calls run, what the model hears, and when the person is asked.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import type { ToolCall } from "@fenir/engine"
import { parseChat, type Chat, type Task } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { noted, refusal, sameOf, stuck, type Does, type Gave } from "../src/loops.ts"
import { app } from "./app.ts"

type Step = [tool: string, input: Record<string, unknown>, gave: Gave | string, does?: Does]
/** Goes through steps as an answer does. Gives what the model got for each. */
async function steps(t: TestContext) {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), db = a.db(ana)
  let nr = 0, at = Date.now() + 1000, message = ""
  const says = (sender: "person" | "fenir" | "model", card?: object) => {
    const id = `m${++at}`
    db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, card, wakes) VALUES (?, ?, 1, ?, 'x', ?, ?, ?)").run(id, chat, at, sender, card ? JSON.stringify(card) : null, Number(card !== undefined))
    if (sender === "model") message = id
    else says("model")
  }
  says("person")
  const call = (tool: string, input: Record<string, unknown>): ToolCall => ({ id: "c", name: tool, input })
  const row = (c: ToolCall) => db.prepare("INSERT INTO step_counts (message, nr, tool, started, same) VALUES (?, ?, ?, 1, ?)").run(message, ++nr, c.name, sameOf(c))
  const does = (...[tool, input, gave, what = {}]: Step): string => {
    const c = call(tool, input), no = refusal(db, chat, c, what)
    row(c)
    return noted(db, chat, message, nr, c, what, no ? { text: no, failed: true, refused: true } : typeof gave === "string" ? { text: gave } : gave)
  }
  return { a, ana, chat, db, says, does, cutOff: (tool: string, input: Record<string, unknown>) => row(call(tool, input)), stuck: () => stuck(db, chat) }
}
const fails = (text: string): Gave => ({ text, failed: true }), ran = (x: string) => !x.startsWith("This didn't run")
const now = "Do something else now."

describe("what counts as a loop", { tags: ["work.loops"] }, () => {
  test("the same failure is told from the second time on, doesn't run a fourth time, and then the person has to help", async (t) => {
    const s = await steps(t), again = () => s.does("read", { what: "a", part: 1 }, fails("Gone"))
    assert.equal(again(), "Gone")
    assert.ok(again().includes("exactly this twice, and it failed each time"))
    assert.ok(s.does("read", { part: 1, what: "a" }, fails("Gone, in other words")).includes("3 times")) // the order of its input doesn't matter
    assert.ok(!ran(again()) && !s.stuck())
    assert.ok(!again().includes("no more tools"))
    assert.ok(again().includes("Tell the person what you tried") && s.stuck())
    s.says("person")
    assert.ok(!s.stuck() && again() === "Gone")
  })

  test("a call that can't run at all, for its name or its input, ends the same way", async (t) => {
    const { a, ana, chat, calls } = await setup(t, () => ({ text: "never" }))
    for (let n = 0; n < 20; n++) a.ai.next.push({ name: "nothing_like_it", input: { text: "x", ...(n % 2 ? { other: null } : {}) } })
    await a.send(ana, chat, "say It isn't there")
    await until("the answer", async () => { const m = (await a.messages(ana, chat)).at(-1)!; return m.from === "model" && m.state !== "writing" })
    // Three times, three more that count as refused, and then its last words.
    assert.deepEqual([calls.length, a.ai.asked.length, a.ai.asked.at(-1)!.answerNow], [0, 7, true])
  })

  test("a test that is run again after a change is no loop, however often it fails", async (t) => {
    const s = await steps(t)
    for (let i = 0; i < 20; i++) {
      assert.equal(s.does("edit", { file: "a.ts", to: `version ${i}` }, "Changed", { acts: true }), "Changed")
      assert.equal(s.does("command", { run: "npm test" }, fails("1 failed")), "1 failed")
    }
    assert.ok(!s.stuck())
  })

  test("a status that changes is no loop, and one that doesn't is", async (t) => {
    const s = await steps(t)
    for (let i = 0; i < 12; i++) assert.equal(s.does("status", {}, `${i}%`), `${i}%`)
    assert.ok(s.does("status", {}, "11%").includes(now))
    s.does("status", {}, "11%")
    assert.ok(!ran(s.does("status", {}, "11%")))
    s.does("search", { words: "why" }, "A new finding")
    assert.ok(ran(s.does("status", {}, "12%"))) // something new came in between
  })

  test("waiting for a build or its checks is never a loop, however often it is asked and whatever else is asked beside it", async (t) => {
    const s = await steps(t), watch = (run: string, gave: string) => s.does("command", { run }, gave, { watches: true })
    for (let i = 0; i < 60; i++) {
      assert.ok(watch("gh run view 7", "queued").startsWith("queued"))
      assert.ok(watch("gh pr checks 8", "3 pending").startsWith("3 pending"))
      assert.ok(!s.stuck())
    }
    assert.ok(watch("gh run view 7", "queued").includes("wait longer"))
    assert.equal(watch("gh run view 7", "failed: 1 test"), "failed: 1 test")
    for (let i = 0; i < 30; i++) assert.ok(s.does("end_task", { how: "done" }, { text: "A command of yours hasn't ended", failed: true, waits: true }).startsWith("A command"))
    // The same tests again and again, after changes that were made in ways that Fenir can't see, too.
    for (let i = 0; i < 30; i++) assert.ok(watch("pnpm test", "exit 1: 1 failed").startsWith("exit 1"))
    assert.ok(!s.stuck())
  })

  test("going round between the same few calls is a loop too", async (t) => {
    const s = await steps(t), got: boolean[] = []
    for (let i = 0; i < 6; i++) for (const x of ["a", "b"]) got.push(ran(s.does("read", { x }, `page ${x}`)))
    assert.deepEqual(got.indexOf(false) > 4 && got.indexOf(false) < 9, true, got.join())
    assert.ok(s.stuck())
  })

  test("different calls of one tool that all bring nothing are told, and end after eight", async (t) => {
    const s = await steps(t), one = (i: number) => s.does("read", { address: `/${i}` }, fails("Blocked"))
    assert.deepEqual([one(1), one(2)], ["Blocked", "Blocked"])
    assert.ok(one(3).includes("3 different calls of read in a row brought nothing new"))
    s.does("search", { words: "x" }, "Something")
    assert.equal(one(4), "Blocked")
    for (let i = 5; i < 11; i++) one(i)
    assert.ok(!s.stuck())
    assert.ok(one(11).includes("no more tools") && s.stuck())
  })

  test("the same result for other words is nothing new where a tool only looks, whatever code it has, and is where it changes something", async (t) => {
    const s = await steps(t), ask = (i: number) => s.does("search_web", { words: [`words ${i}`] }, `t-0000000${i}, 2 results: the same`, { looks: true })
    assert.deepEqual([ask(1), ask(2), ask(3)].map((x) => x.includes("nothing new")), [false, false, false])
    assert.ok(ask(4).includes("3 different calls"))
    for (let i = 5; i < 9; i++) ask(i)
    assert.ok(!s.stuck())
    ask(9)
    assert.ok(s.stuck())
    s.says("person")
    for (let i = 0; i < 20; i++) assert.equal(s.does("edit", { to: i }, "Changed", { acts: true }), "Changed")
  })

  test("what changes something isn't done twice in a row, and never again while nobody knows whether it took effect", async (t) => {
    const s = await steps(t), send = (gave: Gave | string) => s.does("send", { to: "Ben", text: "Hello" }, gave, { acts: true })
    assert.equal(send("Sent, 1"), "Sent, 1")
    assert.match(send("Sent, 2"), /did exactly this already, and it worked/)
    s.says("person")
    assert.equal(send({ text: "Unclear", failed: true, unknown: true }), "Unclear")
    assert.match(send("Sent, 3"), /isn't known whether that took effect/)
    s.says("person")
    s.cutOff("send", { to: "Ben", text: "Hello" }) // the server stopped in the middle of it
    s.says("fenir", { kind: "part" })
    assert.match(send("Sent, 4"), /isn't known whether that took effect/)
    s.does("look", {}, "Nothing was sent")
    assert.equal(send("Sent, 5"), "Sent, 5")
  })

  test("what can be meant again, as a click, waits for something else only while nobody knows whether it took effect", async (t) => {
    const s = await steps(t), click = () => s.does("browser", { do: "click" }, "Clicked", { acts: "again" })
    assert.deepEqual([click(), ran(click())], ["Clicked", true])
    s.does("browser", { do: "read" }, "Something else")
    s.cutOff("browser", { do: "click" })
    s.says("fenir", { kind: "part" })
    assert.match(click(), /isn't known whether that took effect/)
    s.does("browser", { do: "read" }, "Page 5\n1 Shop")
    assert.ok(ran(click()))
  })

  test("the rest of what was asked for at once doesn't run either, once it leads nowhere", async (t) => {
    const s = await steps(t)
    for (let i = 0; i < 8; i++) assert.ok(ran(s.does("read", { address: `/${i}` }, fails("Blocked"))))
    assert.ok(!ran(s.does("read", { address: "/8" }, "Something new")) && s.stuck())
  })

  test("it holds over the parts of a task and rounds that brought nothing, and a useful round or another cause begins anew", async (t) => {
    const s = await steps(t), again = () => ran(s.does("read", { what: "a" }, fails("Gone"))), idle = { kind: "then", tasks: [], group: "g", idle: 1 }
    assert.ok(again())
    s.says("fenir", { kind: "part" })
    assert.ok(again())
    s.says("fenir", idle)
    assert.ok(again())
    s.says("fenir", { ...idle, idle: 2 })
    assert.ok(!again())
    s.says("fenir", { kind: "then", tasks: [], group: "g" })
    assert.ok(again() && again() && again() && !again() && !again())
    again()
    assert.ok(s.stuck())
    s.says("fenir", { kind: "told", from: "x" })
    assert.ok(!s.stuck() && again())
  })
})

/** Ana, her bot, and a tool that gives what the test says. */
async function setup(t: TestContext, run: (text: string) => Gave | Promise<Gave>) {
  const calls: string[] = [], note: Tool = { name: "note", description: "Writes something down.", work: true, input: { type: "object", properties: { text: { type: "string" } } }, async run(_, __, { text }) { calls.push(String(text)); return run(String(text)) } }
  const a = await app(t, { tools: [note], tasks: true }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  return { a, ana, chat, calls, tasks: async () => (await a.ok(ana, "GET", "/v1/tasks")).tasks as (Chat & { task: Task })[], get: async (id: string) => parseChat((await a.ok(ana, "GET", `/v1/chats/${id}`)).chat) as Chat & { task: Task } }
}

/** The same, and each task has the bot start the next one, `most` in all, once it is told how that came out. Their goals end with `ends`. */
async function rounds(t: TestContext, most: number, ends: (n: number) => string) {
  const start = (n: number) => { h.a.ai.next.push({ name: "start_task", input: { title: `Round ${n}`, goal: `use note 1 ${n} // ${ends(n)}`, then: "Start the next one" } }) }
  const h = await setup(t, async (text) => {
    // It ends only after the answer that started it, so that the next one is started in an answer of its own.
    await until("the bot's answer", async () => { const m = (await h.a.messages(h.ana, h.chat)).at(-1)!; return m.from === "model" && m.state === "done" })
    if (Number(text) < most) start(Number(text) + 1)
    return { text: `noted ${text}` }
  })
  start(1)
  return h
}

describe("a bot that gets nowhere", { tags: ["work.loops"] }, () => {
  test("a task says what is in its way and waits for the person, whose answer lets it go on", async (t) => {
    let gone = true
    const { a, ana, chat, calls, get } = await setup(t, () => (gone ? { text: "Gone", failed: true } : { text: "Here" })), id = crypto.randomUUID()
    await a.ok(ana, "POST", "/v1/tasks", { id, from: chat, goal: "use note 20 this / // quiet It is gone" })
    await until("its question", async () => (await get(id)).task.state === "waiting")
    assert.deepEqual([(await get(id)).task.why, calls.length, a.ai.asked.at(-1)!.answerNow, a.ai.asked.length], ["person", 3, true, 7])
    const report = (await a.messages(ana, chat)).at(-1)!
    assert.ok(report.from === "fenir" && report.text === "It is gone")
    gone = false
    await a.send(ana, id, "say Found it")
    await until("its end", async () => (await get(id)).task.state === "done")
    assert.equal(a.ai.asked.at(-1)!.answerNow, undefined)
  })

  test("a task that wants another tool instead of its last words waits for the person too", async (t) => {
    const { a, ana, chat, get } = await setup(t, () => ({ text: "Gone", failed: true })), id = crypto.randomUUID()
    const { ask } = a.ai
    a.ai.ask = async (r) => ask(r.answerNow ? { ...r, answerNow: false } : r)
    await a.ok(ana, "POST", "/v1/tasks", { id, from: chat, goal: "use note 20 this" })
    await until("its end", async () => (await get(id)).task.state !== "running" && (await get(id)).task.state !== "queued")
    assert.deepEqual([(await get(id)).task.state, (await get(id)).task.why, a.ai.asked.length], ["waiting", "person", 7])
    assert.match((await a.messages(ana, chat)).at(-1)!.text, /went on using tools/)
  })

  test("one that was corrected twice and then gets nowhere isn't told to do the rest, which it can't", async (t) => {
    const { a, ana, chat, calls, get } = await setup(t, async () => {
      // The person writes while the first and the second one run.
      if (calls.length <= 2) await a.send(ana, id, "use note 20 this / // quiet It is gone")
      return { text: "Gone", failed: true }
    }), id = crypto.randomUUID()
    await a.ok(ana, "POST", "/v1/tasks", { id, from: chat, goal: "use note 20 this / // quiet It is gone" })
    await until("its question", async () => (await get(id)).task.state === "waiting")
    assert.deepEqual([(await get(id)).task.why, calls.length], ["person", 5])
    assert.deepEqual((await a.messages(ana, id)).flatMap((m) => (m.from === "fenir" ? [m.card?.kind] : [])), ["goal"])
    assert.equal((await a.messages(ana, chat)).at(-1)!.text, "It is gone")
  })

  test("follow-up rounds go on without the person as long as they bring something, and no request is made while they run", async (t) => {
    const { a, ana, chat, tasks } = await rounds(t, 12, (n) => `say Result ${n}`)
    await a.send(ana, chat, "Do all of it while I'm away")
    await until("the last", async () => (await tasks()).length === 12 && (await a.messages(ana, chat)).filter((m) => m.from === "model" && m.state === "done").length === 13)
    assert.deepEqual((await tasks()).map((x) => x.task.state), Array(12).fill("done"))
    // Two for each task, two for each answer that starts one, and one for the last answer.
    assert.equal(a.ai.asked.length, 12 * 2 + 12 * 2 + 1)
  })

  test("rounds that come out the same with the same words end, though each has another goal", async (t) => {
    const { a, ana, chat, tasks } = await rounds(t, 9, () => "partly Still blocked")
    await a.send(ana, chat, "Get it done")
    await until("the end", async () => { const m = (await a.messages(ana, chat)).at(-1)!; return m.from === "model" && m.state === "done" && m.text.includes("brought nothing new") })
    assert.equal((await tasks()).length, 4) // the first was new, and three more weren't
    assert.ok(a.ai.asked.some((r) => JSON.stringify(r.messages).includes("the last 2 rounds of tasks for this brought nothing new")))
  })
})
