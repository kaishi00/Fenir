// What becomes of an answer in a chat when the server stops while it is under way: it goes on by itself, as the same answer.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import { wholeOf, type Tool } from "../src/answers.ts"
import type { Approvals } from "../src/approvals.ts"
import { writingIn } from "../src/web/pages.ts"
import { until } from "../../runner/test/helpers.ts"
import { openServer } from "../src/storage.ts"
import { app, type App, type Device } from "./app.ts"

const never = () => new Promise<never>(() => {})
/** Ana's Fenir with a tool that does something and never ends the first time, and one that first asks her. */
async function setup(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const ran: string[] = [], by: string[] = [], had: { approvals?: Approvals } = {}
  const a = await app(t, { slowMs: 15, ...o, tools: (_, approvals): Tool[] => [
    { name: "note", description: "Writes something down.", input: { type: "object", properties: {} }, acts: () => true, async run(of, _c, { text }) { by.push(of.person); ran.push(String(text)); return ran.length > 1 || text === "quick" ? { text: `noted ${text}` } : never() } },
    { name: "try", description: "Does something with a yes.", input: { type: "object", properties: {} }, async run(of, chat, _, signal) {
      const said = await approvals.ask(of, chat, writingIn(a.server.space(of), chat), { of: "command", value: "deploy", title: "Fenir wants to run deploy.", may: ["once"] }, signal)
      if (said === "once") ran.push("deploy")
      return { text: said }
    } },
    { name: "offer", description: "Leaves the person a button.", input: { type: "object", properties: {} }, async run(of, chat) {
      had.approvals = approvals
      approvals.offer(of, chat, writingIn(a.server.space(of), chat), { of: "command", value: "deploy", title: "Fenir wants to run deploy.", may: ["once"], later: { part: 1, what: {}, command: "deploy" } })
      return { text: "offered" }
    } },
  ] }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  return { a, ana, chat, ran, by, had, async restart() { await a.stop(); await a.start() },
    /** As after a crash or a power cut: nothing says that it was stopped on purpose. */
    async crash() {
      await a.stop()
      const server = openServer(a.dir)
      server.space(server.access(ana.person, ana.space)).exec("UPDATE starts SET ended = NULL")
      server.close()
      await a.start()
    } }
}
const last = async (a: App, d: Device, chat: string) => { const m = (await a.messages(d, chat)).at(-1)!; assert.equal(m.from, "model"); return m as Extract<typeof m, { from: "model" }> }
/** What the model got, in short. */
const got = (a: App) => a.ai.asked.at(-1)!.messages.map((m) => ("kept" in m ? `kept: ${(JSON.parse(m.kept) as { content?: { text?: string }[] }).content?.map((c) => c.text ?? "").join("") ?? m.kept}` : m.text))
const story = "The canoe left at dawn.\n\nThe river was wide and slow. "

describe("an answer that was under way when the server stopped", { tags: ["chat.recover"] }, () => {
  test("its model goes on after the last whole paragraph that it wrote, in the same answer", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story}${"And on it went, bend after bend. ".repeat(40)}`
    await a.send(ana, chat, "Tell it")
    await until("some of the second paragraph", () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes("wide"))
    const { id } = await last(a, ana, chat)
    a.ai.means["Tell it"] = "say By noon they were at the sea."
    await restart()
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.id, m.state, m.text, m.problem], [id, "done", "The canoe left at dawn.\n\nBy noon they were at the sea.", undefined])
    const [asked, wrote, note, ...more] = got(a)
    assert.equal(asked, "Tell it")
    assert.match(wrote!, /^kept: .*The canoe left at dawn\.$/)
    assert.match(note!, /Fenir was restarted while you wrote this answer/)
    assert.deepEqual([more, a.ai.asked.length, (await a.messages(ana, chat)).length], [[], 2, 2])
    const { steps } = await a.ok(ana, "GET", `/v1/chats/${chat}/messages/${id}/steps`)
    assert.deepEqual(steps.filter((s: { kind: string }) => s.kind === "said").map((s: { start: number; length: number }) => m.text.slice(s.start, s.start + s.length)), ["The canoe left at dawn."])
    // The next request still has all of it, as it was.
    await a.send(ana, chat, "say Thanks")
    await a.answered(ana, chat)
    assert.deepEqual(a.ai.asked[2]!.messages.slice(0, 3), a.ai.asked[1]!.messages)
  })

  test("an app that had more of it has what the server has, before its model writes on", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story}${"On and on. ".repeat(80)}`
    const first = a.follow(ana, { state: await a.fresh(ana) })
    await first.has("start")
    await a.send(ana, chat, "Tell it")
    await until("some of it", () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes("wide"))
    a.ai.means["Tell it"] = "hang"
    await restart()
    const back = a.follow(ana, { after: first.place!, state: first.state })
    await until("the shorter text", () => back.state.messages[chat]?.at(-1)?.text === "The canoe left at dawn.")
    await back.cut()
  })

  test("with nothing whole there, or nothing at all, it is written from the beginning", async (t) => {
    const { a, ana, chat } = await setup(t), none = await a.chat(ana), before = await a.chat(ana)
    a.ai.means["Tell it"] = `slow ${"One long sentence that goes on and on ".repeat(40)}`
    a.ai.means["Wait"] = "hang"
    await a.send(ana, chat, "Tell it")
    await a.send(ana, none, "Wait")
    await a.send(ana, before, "Wait")
    await until("some words", () => a.db(ana).prepare("SELECT text FROM messages WHERE chat = ? AND length(text) > 9").get(chat))
    await a.stop()
    // As if it had stopped before the first request was made.
    const { openServer } = await import("../src/storage.ts"), server = openServer(a.dir)
    server.space(server.access(ana.person, ana.space)).prepare("DELETE FROM requests WHERE chat = ?").run(before)
    server.close()
    Object.assign(a.ai.means, { "Tell it": "say Once upon a time", Wait: "say Here I am" })
    await a.start()
    assert.deepEqual(await Promise.all([chat, none, before].map(async (c) => { const m = await a.answered(ana, c); return [m.state, m.text] })), [["done", "Once upon a time"], ["done", "Here I am"], ["done", "Here I am"]])
    for (const c of [chat, none, before]) assert.equal((await a.messages(ana, c)).length, 2)
  })

  test("a tool that it stopped in never runs again by itself: the model hears that nobody knows, and the person sees it", async (t) => {
    const { a, ana, chat, ran, restart } = await setup(t)
    a.ai.next.push([{ name: "note", input: { text: "milk" } }, { name: "note", input: { text: "bread" } }], { name: "note", input: { text: "milk" } })
    await a.send(ana, chat, "Write it down")
    await until("the tool", () => ran.length)
    const { id } = await last(a, ana, chat)
    await restart()
    const m = await a.answered(ana, chat), results = a.ai.asked[1]!.messages.filter((x) => x.from === "tool").map((x) => x.text)
    assert.match(results[0]!, /^Fenir was restarted in the middle of this\. .*isn't known whether it took effect.*tell the person/)
    assert.match(results[1]!, /^Fenir was restarted before this ran, so it did nothing/)
    assert.deepEqual([m.id, m.state, ran], [id, "done", ["milk"]], "not even when the model asks for the same again")
    assert.match(m.text, /^This didn't run\. You did exactly this before, and it isn't known/)
    const { steps } = await a.ok(ana, "GET", `/v1/chats/${chat}/messages/${id}/steps`)
    assert.equal(steps[0].failed, true)
  })

  test("a question that only its tool could carry out is gone, and the bot hears that nothing was done", async (t) => {
    const { a, ana, chat, ran, restart } = await setup(t)
    await a.send(ana, chat, "use try 1 {}")
    const card = async () => (await last(a, ana, chat)).did?.find((d) => d.kind === "approval")
    await until("the question", async () => (await card())?.answer === "open")
    await restart()
    const m = await a.answered(ana, chat)
    assert.equal(m.state, "done")
    assert.match(m.text, /^Fenir was restarted while this waited for the person's yes\. .*wasn't done/)
    assert.deepEqual([(await card())!.answer, ran], ["withdrawn", []])
  })

  test("one that an earlier step left and that was taken back meanwhile says nothing about the step that it stopped in", async (t) => {
    const { a, ana, chat, ran, had, restart } = await setup(t)
    a.ai.next.push([{ name: "offer", input: {} }, { name: "note", input: { text: "milk" } }])
    await a.send(ana, chat, "Write it down")
    await until("the second step", () => ran.length)
    had.approvals!.forget(a.db(ana), "command", "deploy") // so that nothing of it is kept once it is over
    had.approvals!.withdraw(a.server.access(ana.person, ana.space), chat)
    await restart()
    await a.answered(ana, chat)
    const results = a.ai.asked[1]!.messages.filter((x) => x.from === "tool").map((x) => x.text)
    assert.equal(results[0], "offered")
    assert.match(results[1]!, /^Fenir was restarted in the middle of this\. .*isn't known whether it took effect/)
    assert.deepEqual(ran, ["milk"])
  })

  test("what the person wrote meanwhile is answered instead, and what had come stays", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story.repeat(20)}`
    await a.send(ana, chat, "Tell it")
    await until("some words", () => a.db(ana).prepare("SELECT 1 FROM messages WHERE length(text) > 9").get())
    await a.send(ana, chat, "say Something else")
    await restart()
    await until("its answer", async () => (await a.messages(ana, chat)).length === 4)
    assert.equal((await a.answered(ana, chat)).text, "Something else")
    const first = (await a.messages(ana, chat)).filter((m) => m.from === "model")[0]!
    assert.equal(first.from === "model" && first.state, "steered")
    assert.ok(first.text.length > 9)
    assert.equal(a.ai.asked.length, 2)
  })

  test("one that is there each time the server breaks down waits longer each time, and the person can have it go on at once", async (t) => {
    const { a, ana, chat, crash, restart } = await setup(t), rows = () => a.db(ana).prepare("SELECT until, problem FROM messages WHERE state = 'writing'").get() as { until: number | null; problem: string | null }
    a.ai.means["Wait"] = "hang"
    await a.send(ana, chat, "Wait")
    const { id } = await last(a, ana, chat), now = () => a.ok(ana, "POST", `/v1/chats/${chat}/now`, { message: id }), waits: number[] = []
    await until("the request", () => a.ai.asked.length === 1)
    await crash() // once is nothing: it goes on by itself, at once
    await until("the request", () => a.ai.asked.length === 2)
    for (let n = 3; n <= 9; n++) {
      const at = Date.now()
      await crash()
      const m = await last(a, ana, chat)
      assert.deepEqual([m.id, m.state, m.problem], [id, "writing", "Fenir stopped unexpectedly more than once while this was being written."])
      waits.push(Math.round((m.until! - at) / 1000))
      await new Promise((r) => setTimeout(r, 50))
      assert.equal(a.ai.asked.length, n - 1, "it asks nothing meanwhile")
      await now()
      await until("the request", () => a.ai.asked.length === n)
      assert.deepEqual({ ...rows() }, { until: null, problem: null })
    }
    assert.ok([8, 32, 128, 512, 2048, 3600, 3600].every((s, i) => Math.abs(s - waits[i]!) <= 5), String(waits))
    await crash()
    const { until: then } = rows()
    for (const again of [restart, crash]) { await again(); assert.equal(rows().until, then, "a stop while it waits changes nothing") }
    a.ai.means["Wait"] = "say Here"
    await now()
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.id, m.state, m.text, m.problem], [id, "done", "Here", undefined])
    await now() // a late press does nothing
    assert.equal(a.ai.asked.length, 10)
  })

  test("one that goes on by itself after each of them never does a step again whose end nobody knows", async (t) => {
    const { a, ana, chat, ran, crash } = await setup(t)
    a.ai.plans.set("list", [{ name: "note", input: { text: "milk" } }]) // after that it hangs
    await a.send(ana, chat, "follow list")
    await until("the tool", () => ran.length)
    const { id } = await last(a, ana, chat)
    for (let n = 2; n <= 5; n++) {
      await crash()
      if (n > 2) await a.ok(ana, "POST", `/v1/chats/${chat}/now`, { message: id })
      await until("the request", () => a.ai.asked.length === n)
      const results = a.ai.asked.at(-1)!.messages.filter((x) => x.from === "tool").map((x) => x.text)
      assert.equal(results.length, 1)
      assert.match(results[0]!, /isn't known whether it took effect/)
    }
    assert.deepEqual(ran, ["milk"])
  })

  test("nobody waits for one because Fenir was restarted on purpose, however often", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Wait"] = "hang"
    await a.send(ana, chat, "Wait")
    for (let n = 1; n <= 6; n++) { await until("the request", () => a.ai.asked.length === n); await restart() }
    await until("the request", () => a.ai.asked.length === 7)
    assert.equal((await last(a, ana, chat)).problem, undefined)
  })

  test("it can be stopped while it waits for that", async (t) => {
    const { a, ana, chat, crash } = await setup(t)
    a.ai.means["Wait"] = "hang"
    await a.send(ana, chat, "Wait")
    const { id } = await last(a, ana, chat)
    for (const n of [1, 2]) { await until("the request", () => a.ai.asked.length === n); await crash() }
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: id })
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.id, m.state, a.ai.asked.length], [id, "stopped", 2])
  })

  test("one that got further each time isn't held up by that, however often the server breaks down", async (t) => {
    const { a, ana, chat, crash } = await setup(t)
    for (let n = 1; n <= 5; n++) {
      a.ai.means["Tell it"] = `slow Part ${n}.\n\n${"On and on. ".repeat(80)}`
      if (n === 1) await a.send(ana, chat, "Tell it")
      else await crash()
      await until(`part ${n}`, () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes(`Part ${n}.\n\nOn`))
    }
    a.ai.means["Tell it"] = "say The end."
    await crash()
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.text], ["done", "Part 1.\n\nPart 2.\n\nPart 3.\n\nPart 4.\n\nPart 5.\n\nThe end."])
  })

  test("it goes on with its own person's rights and in their chat alone, whoever comes back first", { tags: ["household.isolation"] }, async (t) => {
    const { a, ana, chat, ran, by, restart } = await setup(t), ben = a.person("Ben"), his = await a.chat(ben)
    a.ai.means["Wait"] = "hang"
    await a.send(ana, chat, "Wait")
    await until("the request", () => a.ai.asked.length === 1)
    a.ai.means["Wait"] = "use note 1 quick"
    await restart()
    const seen = a.follow(ben, { state: await a.fresh(ben) })
    await seen.has("start")
    await a.send(ben, his, "say Hello Ben")
    assert.equal((await a.answered(ben, his)).text, "Hello Ben")
    assert.equal((await a.call(ben, "GET", `/v1/chats/${chat}/messages`)).status, 404)
    assert.equal((await a.answered(ana, chat)).text, "noted quick")
    assert.deepEqual([ran, by], [["quick"], [ana.person]], "her tool ran once, for her")
    assert.ok(!/noted quick|Wait/.test(JSON.stringify([seen.state, seen.got])) && !JSON.stringify(seen.got).includes(chat), "he hears nothing of it")
    assert.deepEqual(a.db(ben).prepare("SELECT text FROM messages ORDER BY created").all().map((m) => m.text), ["say Hello Ben", "Hello Ben"])
    await seen.cut()
  })

  test("if its model can't go on, all that had come stays", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story}${"On and on. ".repeat(80)}`
    await a.send(ana, chat, "Tell it")
    await until("some of it", () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes("wide"))
    a.ai.means["Tell it"] = "fail"
    await restart()
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.problem], ["interrupted", "The stand-in failed, as it was asked to."])
    assert.match(m.text, /^The canoe left at dawn\.\n\nThe river was wide/)
  })

  test("also if it only used a tool before that, without a word", async (t) => {
    const { a, ana, chat, ran, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story}${"On and on. ".repeat(80)}`
    await a.send(ana, chat, "Tell it")
    await until("some of it", () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes("wide"))
    a.ai.next.push({ name: "note", input: { text: "milk" } })
    await restart()
    await until("the tool", () => ran.length)
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await last(a, ana, chat)).id })
    const m = await a.answered(ana, chat)
    assert.equal(m.state, "stopped")
    assert.match(m.text, /^The canoe left at dawn\.\n\nThe river was wide/)
  })

  test("words that may have what was forgotten meanwhile aren't given to the model", async (t) => {
    const { a, ana, chat, restart } = await setup(t)
    a.ai.means["Tell it"] = `slow ${story}${"On and on. ".repeat(80)}`
    await a.send(ana, chat, "Tell it")
    await until("some of it", () => String(a.db(ana).prepare("SELECT text FROM messages WHERE state = 'writing'").get()?.text).includes("wide"))
    a.db(ana).prepare("UPDATE bots SET forgot = forgot + 1").run()
    a.ai.means["Tell it"] = "say Anew"
    await restart()
    assert.equal((await a.answered(ana, chat)).text, "Anew")
    assert.ok(!JSON.stringify(a.ai.asked.at(-1)!.messages).includes("canoe"))
  })

  test("only whole paragraphs stay, and never half of a block of code", () => {
    for (const [text, whole] of [
      ["", ""], ["One line", ""], ["One.\n\nTwo", "One."], ["One.\n\nTwo.\n\n", "One.\n\nTwo."], ["One.\n  \nTwo", "One."], ["One.\r\n\r\nTwo", "One."],
      ["See:\n\n```js\na\n\nb\n\nc", "See:"], ["See:\n\n```js\na\n\nb\n```\n\nThen", "See:\n\n```js\na\n\nb\n```"], ["````\n```\n\nx\n```\n\ny", ""],
      ["See:\n\n- ```js\n  a\n\n  b", "See:"], ["- ```js\n  a\n\n  b\n  ```\n\nThen", "- ```js\n  a\n\n  b\n  ```"], ["1. One\n\n   ```\n   a\n\n   b\n   ```\n\nThen", "1. One\n\n   ```\n   a\n\n   b\n   ```"],
      ["See:\n\n```\na\n    ```\n\nb", "See:"],
    ]) assert.equal(wholeOf(text!), whole, JSON.stringify(text))
  })
})
