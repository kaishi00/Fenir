// How an answer came about, for the person whose chat it is, and for nobody else.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, test, type TestContext } from "node:test"
import { openEndpoint } from "@fenir/engine"
import { parseMemory, parseMessage, parseSteps, type AnswerStep, type Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { app, type App, type Device } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const tool = (run: Tool["run"] = async (_, __, { text }) => ({ text: `noted ${text}` })): Tool => ({ name: "note", description: "Writes something down.", input: { type: "object", properties: { text: { type: "string" } } }, run })
const steps = async (a: App, d: Device, chat: string, message: string): Promise<AnswerStep[]> => parseSteps(await a.ok(d, "GET", `/v1/chats/${chat}/messages/${message}/steps`))
/** In short: what it was, without its times. */
const short = (all: AnswerStep[], text: string) => all.map((s) => (s.kind === "thought" ? `thought ${s.text}` : s.kind === "said" ? `said ${text.slice(s.start, s.start + s.length)}` : `${s.tool} ${s.of}${s.failed ? " failed" : ""}`))
/** Each thing that it said, as an app takes it apart. */
const said = (m: Answer) => m.said?.map((at, i, all) => m.text.slice(at, all[i + 1]).trim())
async function setup(t: TestContext, o: Parameters<typeof app>[1] = {}) {
  const a = await app(t, { tools: [tool()], ...o }), ana = a.person("Ana", "owner")
  return { a, ana, chat: await a.chat(ana) }
}

describe("how an answer came about", { tags: ["chat.steps"] }, () => {
  test("what it thought, said and did are there in order and with their times, and what it said on the way is apart from the answer", async (t) => {
    let time = Date.now()
    const { a, ana, chat } = await setup(t, { thinks: (_, n) => `Thought ${n} is this one`, now: () => (time += 10) })
    await a.send(ana, chat, "use note 2 cup %n / Let me see.")
    const m = parseMessage(await a.answered(ana, chat)) as Answer, all = await steps(a, ana, chat, m.id)
    assert.equal(m.text, "Let me see.\n\nLet me see.\n\nnoted cup 2")
    assert.deepEqual(said(m), ["Let me see.", "Let me see.", "noted cup 2"])
    assert.deepEqual(short(all, m.text), ["thought Thought 1 is this one", "said Let me see.", "note null", "thought Thought 2 is this one", "said Let me see.", "note null", "thought Thought 3 is this one"])
    const timed = all.filter((s) => s.kind !== "said")
    assert.ok(timed.every((s) => s.ms! > 0) && timed.every((s, i) => !i || s.started! >= timed[i - 1]!.started! + timed[i - 1]!.ms!))
    assert.deepEqual(m.work!.tools, [{ tool: "note", times: 2 }])
    assert.equal(m.work!.thought, all.reduce((n, s) => n + (s.kind === "thought" ? s.ms! : 0), 0))
    assert.equal(m.work!.ms, timed.at(-1)!.started! + timed.at(-1)!.ms! - m.created)
    assert.ok(!m.work!.now)
    // An answer without any of it says nothing of steps.
    const plain = await setup(t)
    await plain.a.send(plain.ana, plain.chat, "say Hello")
    const hello = await plain.a.answered(plain.ana, plain.chat) as Answer
    assert.deepEqual([hello.work, hello.said, await steps(plain.a, plain.ana, plain.chat, hello.id)], [undefined, undefined, []])
  })

  test("an app that follows along sees what is under way, and in the end the same as one that opens now", async (t) => {
    const go = Promise.withResolvers<void>(), { a, ana, chat } = await setup(t, { tools: [{ ...tool(async () => { await go.promise; return { text: "found", failed: true } }), name: "read" }], thinks: (_, n) => (n === 1 ? "What page is it?" : undefined) }), f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    a.ai.next.push({ name: "read", input: { what: "https://example.com/a" } })
    await a.send(ana, chat, "Go on")
    const now = () => { const m = f.state.messages[chat]?.at(-1); return m?.from === "model" ? m.work?.now : undefined }
    await until("the tool", () => now()?.tool === "read")
    assert.equal(now()!.of, "https://example.com/a")
    assert.ok(f.got.some((u) => u.kind === "message" && u.message.from === "model" && u.message.work?.now?.tool === null), "it was never shown to think")
    go.resolve()
    const m = await a.answered(ana, chat) as Answer
    await until("the end", () => f.state.chats[chat]!.doing === "nothing")
    await f.cut()
    assert.deepEqual(f.state.messages[chat], await a.messages(ana, chat))
    assert.deepEqual(short(await steps(a, ana, chat, m.id), m.text), ["thought What page is it?", "read https://example.com/a failed"])
    const doing = f.got.flatMap((u) => (u.kind === "message" && u.message.from === "model" ? [u.message.work?.now?.tool] : [])), thinks = doing.indexOf(null)
    assert.equal(doing[thinks + 1], undefined, "it still seems to think once it asks for a tool")
    assert.ok(!f.got.some((u) => JSON.stringify(u).includes("What page is it?")), "what it thought is only sent to who asks for it")
  })

  test("a stopped answer keeps its steps, and the last that it said stands for the answer", async (t) => {
    const { a, ana, chat } = await setup(t, { tools: [tool((_, __, ___, signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))))] })
    await a.send(ana, chat, "use note 1 cup / Let me see.")
    const last = async () => (await a.messages(ana, chat)).at(-1) as Answer
    await until("the tool", async () => { const m = await last(); return m.from === "model" && m.work?.now?.tool === "note" })
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await last()).id })
    const m = await last(), all = await steps(a, ana, chat, m.id)
    assert.deepEqual([m.state, m.work!.now, m.said!.filter((at) => at < m.text.length)], ["stopped", undefined, [0]])
    assert.deepEqual([short(all, m.text), all.at(-1)!.ms], [["said Let me see.", "note null"], undefined])
  })

  test("what it thought before a tool is there once if it is stopped in it, and a tool that never ran isn't there", async (t) => {
    const { a, ana, chat } = await setup(t, { thinks: () => "Both, then", tools: [tool((_, __, ___, signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))))] })
    a.ai.next.push([{ name: "note", input: { text: "cup" } }, { name: "note", input: { text: "plate" } }])
    await a.send(ana, chat, "Go on")
    const last = async () => (await a.messages(ana, chat)).at(-1) as Answer
    await until("the tool", async () => { const m = await last(); return m.from === "model" && m.work?.now?.tool === "note" })
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await last()).id })
    const m = await last()
    assert.deepEqual(short(await steps(a, ana, chat, m.id), m.text), ["thought Both, then", "note null"])
  })

  test("an answer from before this has what it said among its steps too, and a clock that was set back takes no time off", async (t) => {
    let time = Date.now()
    const { a, ana, chat } = await setup(t, { now: () => (time += 10) })
    await a.send(ana, chat, "use note 2 cup %n / Let me see.")
    const m = await a.answered(ana, chat) as Answer, all = await steps(a, ana, chat, m.id)
    a.db(ana).prepare("UPDATE messages SET said = NULL, written = created, created = created + 1000000 WHERE id = ?").run(m.id)
    assert.deepEqual(await steps(a, ana, chat, m.id), all)
    const after = (await a.messages(ana, chat)).find((x) => x.id === m.id) as Answer
    assert.deepEqual([after.said, after.work!.ms], [undefined, m.work!.ms])
  })

  test("a name and a password in an address aren't shown", async (t) => {
    const { a, ana, chat } = await setup(t, { tools: [{ ...tool(), name: "browser" }, { ...tool(), name: "read" }] }), given = ["https://ana:hunter2@example.com/a?to=x@y.z", "ana:hunter2@example.com", "https://hunter2@example.com", "https://example.com/@ana"], file = "Re: invoice from a@b.com.pdf"
    a.ai.next.push([...given.map((address) => ({ name: "browser", input: { do: "open", address } })), ...[given[0]!, "https://ana:hunter2@example.com/search?q=two words", file].map((what) => ({ name: "read", input: { what } }))])
    await a.send(ana, chat, "Go on")
    const m = await a.answered(ana, chat) as Answer
    assert.deepEqual((await steps(a, ana, chat, m.id)).map((s) => s.kind === "tool" && s.of), ["https://example.com/a?to=x@y.z", "example.com", "https://example.com", "https://example.com/@ana", "https://example.com/a?to=x@y.z", "https://example.com/search?q=two words", file])
  })

  test("no other model ever gets what one thought, and what it types into a page isn't shown", async (t) => {
    const { a, ana, chat } = await setup(t, { tools: [{ ...tool(), name: "browser" }], thinks: () => "Zanzibar" })
    a.ai.next.push({ name: "browser", input: { do: "type", text: "hunter2" } })
    await a.send(ana, chat, "Go on")
    const m = await a.answered(ana, chat) as Answer
    await a.send(ana, chat, "say More")
    await a.answered(ana, chat)
    assert.doesNotMatch(JSON.stringify([a.ai.asked, a.ai.notes, a.ai.read, a.ai.noticed]), /Zanzibar/)
    assert.doesNotMatch(JSON.stringify(await steps(a, ana, chat, m.id)), /hunter2/)
  })

  test("another person gets nothing of it, whatever they ask for", async (t) => {
    const { a, ana, chat } = await setup(t, { thinks: () => "Zanzibar" }), ben = a.person("Ben", "member"), own = await a.chat(ben), f = a.follow(ben)
    await f.has("start")
    await a.send(ana, chat, "use note 1 cup / Let me see.")
    const m = await a.answered(ana, chat) as Answer, none = await a.call(ben, "GET", `/v1/chats/${own}/messages/${randomUUID()}/steps`)
    assert.equal(none.status, 404)
    for (const c of [chat, own]) assert.deepEqual(await a.call(ben, "GET", `/v1/chats/${c}/messages/${m.id}/steps`), none)
    await f.cut()
    assert.ok(!f.got.some((u) => u.kind === "message" || JSON.stringify(u).includes("Zanzibar")))
  })

  test("what was forgotten is gone from the steps too, also if only the thinking had it", async (t) => {
    const { a, ana, chat } = await setup(t, { memory: true, thinks: (_, n) => (n === 2 ? "Walnuts are what they can't have, so no pesto" : undefined) }), [bot] = await a.bots(ana)
    await a.send(ana, chat, "say Hello")
    const first = await a.answered(ana, chat) as Answer
    await a.send(ana, chat, "say Pasta it is")
    const second = await a.answered(ana, chat) as Answer
    assert.equal((await steps(a, ana, chat, second.id)).length, 1)
    assert.ok(second.work)
    const memory = parseMemory((await a.ok(ana, "POST", `/v1/bots/${bot!.id}/memory`, { id: randomUUID(), text: "Can't have walnuts" })).memory)
    await a.ok(ana, "DELETE", `/v1/bots/${bot!.id}/memory/${memory.id}`)
    for (const m of [first, second]) assert.deepEqual(await steps(a, ana, chat, m.id), [])
    const now = (await a.messages(ana, chat)).find((m) => m.id === second.id) as Answer
    assert.ok(now.n > second.n && !now.work, "apps keep what it shows of its steps")
    assert.doesNotMatch(JSON.stringify(a.db(ana).prepare("SELECT * FROM thoughts").all()), /walnut/i)
  })
})

test("what a model at an address of one's own shows of its thinking comes apart from its answer", { tags: ["chat.steps"] }, async (t) => {
  const server = createServer((req, res) => {
    req.resume()
    res.writeHead(200, { "content-type": "text/event-stream" })
    for (const delta of [{ reasoning_content: "Two and " }, { reasoning_content: "two." }, { content: "Four" }]) res.write(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta }] })}\n\n`)
    res.end(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go))
  t.after(() => server.close())
  const got = { text: "", thought: "" }, ai = openEndpoint({ id: "home", name: "Home", address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, style: "openai" } as Parameters<typeof openEndpoint>[0])
  await ai.ask({ model: "m", system: "", messages: [{ from: "person", text: "2+2" }], tools: [], signal: AbortSignal.timeout(10_000), write: (x) => { got.text += x }, think: (x) => { got.thought += x }, heard() {} })
  assert.deepEqual(got, { text: "Four", thought: "Two and two." })
})

test("a model gets its own thinking back, and another one that goes on from there gets none of it", { tags: ["chat.steps"] }, async (t) => {
  const got: string[] = [], server = createServer(async (req, res) => {
    got.push(Buffer.concat(await req.toArray()).toString())
    res.writeHead(200, { "content-type": "text/event-stream" })
    for (const delta of [{ reasoning_content: "Zanzibar" }, { content: "Four" }]) res.write(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta }] })}\n\n`)
    res.end(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go))
  t.after(() => server.close())
  const ai = openEndpoint({ id: "home", name: "Home", address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, style: "openai" } as Parameters<typeof openEndpoint>[0])
  const ask = (model: string, messages: Parameters<typeof ai.ask>[0]["messages"]) => ai.ask({ model, system: "", messages, tools: [], signal: AbortSignal.timeout(10_000), write() {}, heard() {} })
  const first = await ask("one", [{ from: "person", text: "2+2" }])
  assert.ok("kept" in first && first.kept.includes("Zanzibar"))
  for (const model of ["one", "two"]) await ask(model, [{ from: "person", text: "2+2" }, { from: "model", kept: first.kept }, { from: "person", text: "And 3?" }])
  assert.deepEqual(got.slice(1).map((x) => [x.includes("Four"), x.includes("Zanzibar")]), [[true, true], [true, false]])
})

test("a model that goes from thinking straight to a tool says so", { tags: ["chat.steps"] }, async (t) => {
  const server = createServer((req, res) => {
    req.resume()
    res.writeHead(200, { "content-type": "text/event-stream" })
    for (const delta of [{ reasoning_content: "A note." }, { tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "note", arguments: "{}" } }] }]) res.write(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta }] })}\n\n`)
    res.end(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 5, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go))
  t.after(() => server.close())
  const got: string[] = [], ai = openEndpoint({ id: "home", name: "Home", address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, style: "openai" } as Parameters<typeof openEndpoint>[0])
  await ai.ask({ model: "m", system: "", messages: [{ from: "person", text: "Note it" }], tools: [{ name: "note", description: "Notes.", input: { type: "object" } }], signal: AbortSignal.timeout(10_000), write() {}, think: (x) => { if (x) got.push(x) }, calls: () => { got.push("calls") }, heard() {} })
  assert.deepEqual(got, ["A note.", "calls"])
})
