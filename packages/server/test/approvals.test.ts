// What a bot asks before it does it, with a tool that stands in for running commands.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import type { Tool } from "../src/answers.ts"
import { writingIn } from "../src/web/pages.ts"
import { until } from "../../runner/test/helpers.ts"
import { app } from "./app.ts"

/** Ana's Fenir, whose bot runs `deploy` only with a yes. */
async function setup(t: TestContext) {
  const ran: string[] = []
  const a = await app(t, { tools: (_, approvals): Tool[] => [{
    name: "try", description: "Runs a command.", input: { type: "object", properties: {} },
    async run(of, chat, _input, signal) {
      const said = await approvals.ask(of, chat, writingIn(a.server.space(of), chat), { of: "command", value: "deploy", title: "Fenir wants to run deploy.", may: ["chat", "always"] }, signal)
      if (said !== "declined" && said !== "withdrawn") ran.push(chat)
      return { text: said }
    },
  }] }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const card = async (of = chat) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).findLast((d) => d.kind === "approval")
  const use = async (of = chat) => { await a.send(ana, of, "use try 1 {}") }
  const asked = async (of = chat) => { await use(of); await until("the question", async () => (await card(of))?.answer === "open"); return (await card(of))! }
  const say = (id: string, answer: string) => a.ok(ana, "POST", `/v1/approvals/${id}`, { answer })
  const waits = () => a.db(ana).prepare("SELECT why FROM notices").all().length
  const allowed = async () => (await a.ok(ana, "GET", `/v1/bots/${bot.id}/allowed`)).allowed.map((x: { value: string; chat: boolean }) => [x.value, x.chat])
  return { a, ana, bot, chat, ran, card, use, asked, say, waits, allowed }
}

describe("a bot that asks before it does something", () => {
  test("it waits for a yes, which counts for this chat, and no model is asked again meanwhile", async (t) => {
    const { a, ana, bot, chat, ran, card, use, asked, say, waits, allowed } = await setup(t), q = await asked()
    assert.deepEqual({ ...q, id: "" }, { kind: "approval", id: "", of: "command", value: "deploy", title: "Fenir wants to run deploy.", may: ["chat", "always"], answer: "open" })
    assert.deepEqual([a.ai.asked.length, ran, waits()], [1, [], 1])
    assert.equal((await say(q.id, "once")).approval.answer, "open", "that kind of yes wasn't offered")
    const n = async () => (await a.bots(ana)).find((b) => b.id === bot.id)!.n, before = await n()
    assert.equal((await say(q.id, "chat")).approval.answer, "chat")
    assert.ok(await n() > before, "every app hears that there is something new about the bot")
    assert.deepEqual(await allowed(), [["deploy", true]])
    await a.answered(ana, chat)
    assert.equal((await say(q.id, "declined")).approval.answer, "chat", "the first answer counts")
    await use()
    await a.answered(ana, chat)
    assert.deepEqual(ran, [chat, chat], "not asked again here")
    const other = await a.chat(ana, bot.id)
    await say((await asked(other)).id, "declined")
    await a.answered(ana, other)
    assert.deepEqual([(await card(other))!.answer, ran.length], ["declined", 2])
  })

  test("the message that it came from, sent again, leaves the question open", async (t) => {
    const { a, ana, chat, card, asked, say } = await setup(t), q = await asked(), m = (await a.messages(ana, chat)).findLast((x) => x.from === "person")!
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: m.id, text: m.text })
    assert.equal((await card())!.answer, "open")
    await say(q.id, "declined")
    await a.answered(ana, chat)
  })

  test("always counts everywhere, until it is taken back", async (t) => {
    const { a, ana, bot, chat, ran, card, use, asked, say, allowed } = await setup(t), other = await a.chat(ana, bot.id)
    await asked(other)
    await say((await asked()).id, "always")
    await a.answered(ana, chat)
    await a.answered(ana, other)
    assert.equal((await card(other))!.answer, "always", "the same question in another chat has its answer too")
    await use(other)
    await a.answered(ana, other)
    assert.equal(ran.length, 3)
    assert.deepEqual(await allowed(), [["deploy", false]])
    await a.ok(ana, "DELETE", `/v1/bots/${bot.id}/allowed`, { of: "command", value: "deploy" })
    assert.deepEqual(await allowed(), [])
    await say((await asked(other)).id, "declined")
    await a.answered(ana, other)
  })

  test("an interrupt takes the question back, and one that waits for the bot to be done leaves it open and is no yes", { tags: ["chat.queue", "chat.interrupt", "commands.ask"] }, async (t) => {
    const { a, ana, chat, ran, card, asked, say } = await setup(t), send = (more: object) => a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say yes, do it", ...more })
    const last = async () => (await a.messages(ana, chat)).at(-1)!, first = await asked()
    await send({ how: "interrupt", answer: (await last()).id })
    await until("the end of the question", async () => (await card())!.answer === "withdrawn")
    await a.answered(ana, chat)
    assert.equal((await say(first.id, "always")).approval.answer, "withdrawn")
    const second = await asked()
    assert.equal((await send({ how: "queue" })).waiting.how, "queue")
    assert.deepEqual([(await card())!.answer, ran], ["open", []])
    await say(second.id, "chat")
    await until("what waited", async () => (await last()).text === "yes, do it" && (await a.messages(ana, chat)).length === 8)
    assert.deepEqual([(await card())!.answer, ran], ["chat", [chat]])
    // One that waits and then steers instead takes it back too.
    await a.ok(ana, "DELETE", `/v1/bots/${(await a.bots(ana))[0]!.id}/allowed`, { of: "command", value: "deploy" })
    const third = await asked(), { waiting } = await send({ how: "queue" })
    await a.ok(ana, "PATCH", `/v1/chats/${chat}/waiting/${waiting.id}`, { how: "steer" })
    await until("the end of the question", async () => (await card())!.answer === "withdrawn")
    assert.equal((await say(third.id, "chat")).approval.answer, "withdrawn")
    assert.deepEqual(ran, [chat])
  })

  test("a message, a stop and a restart take the question back, and nothing is done", async (t) => {
    const { a, ana, chat, ran, card, asked, say, waits } = await setup(t), q = await asked()
    await a.send(ana, chat, "say yes, do it")
    await until("the end of the question", async () => (await card())!.answer === "withdrawn")
    await a.answered(ana, chat)
    assert.equal((await say(q.id, "always")).approval.answer, "withdrawn")
    const second = await asked(), m = (await a.messages(ana, chat)).at(-1)!
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: m.id })
    await until("the end of the question", async () => (await card())!.answer === "withdrawn")
    assert.equal((await say(second.id, "chat")).approval.answer, "withdrawn")
    const third = await asked()
    await a.stop()
    await a.start()
    assert.equal((await card())!.answer, "withdrawn")
    assert.equal((await say(third.id, "always")).approval.answer, "withdrawn")
    assert.deepEqual(ran, [])
    assert.ok(waits() <= 1)
  })
})
