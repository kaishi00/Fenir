// Stopping an answer, asking again, and what is left when something breaks.
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { parseChats, parseMessages, type Message } from "@fenir/protocol"
import { folder, kill, until } from "../../runner/test/helpers.ts"
import { openChats } from "../src/chats.ts"
import { openServer } from "../src/storage.ts"
import { app, model, type App, type Device } from "./app.ts"
import { json, openai, streams } from "./openai.ts"
import { signedIn } from "./session.ts"

type Answer = Extract<Message, { from: "model" }>
const requests = (a: App, d: Device) =>
  a.server.space(a.server.access(d.person, d.space)).prepare("SELECT id, message, state, counted FROM requests ORDER BY started, rowid").all().map((r) => ({ ...r })) as { id: string; message: string; state: string; counted: string }[]
const last = async (a: App, d: Device, chat: string) => (await a.messages(d, chat)).at(-1) as Answer
/** The start of an answer that takes its time. */
async function writing(a: App, d: Device, chat: string, text = "slow one two three four five six seven"): Promise<Answer> {
  await a.send(d, chat, text)
  await until("the first words", async () => (await last(a, d, chat)).text)
  return last(a, d, chat)
}
const stop = (a: App, d: Device, chat: string, message: string) => a.call(d, "POST", `/v1/chats/${chat}/stop`, { message })
const again = (a: App, d: Device, chat: string, message: string) => a.call(d, "POST", `/v1/chats/${chat}/again`, { message })

describe("stopping", { tags: ["chat.reply"] }, () => {
  test("two devices stop the same answer at once, and both see it stopped with what was there", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), phone = { ...ana, ...signedIn(a.server, ana.person) }, chat = await a.chat(ana)
    const both = [a.follow(ana), a.follow(phone)]
    for (const f of both) await f.has("start")
    const m = await writing(a, ana, chat)
    const answers = await Promise.all([ana, phone].map((d) => stop(a, d, chat, m.id)))
    assert.deepEqual(answers.map((r) => [r.status, r.body.message.state]), [[200, "stopped"], [200, "stopped"]])
    assert.deepEqual(answers[0]!.body, answers[1]!.body)
    const { text, count, problem } = await last(a, ana, chat)
    assert.ok(text && "one two three four five six seven".startsWith(text) && text.length < 33)
    assert.deepEqual([count!.kind, problem], ["estimated", undefined])
    for (const f of both) {
      await until("it to be stopped there", () => (f.state.messages[chat]?.at(-1) as Answer)?.state === "stopped" && f.state.chats[chat]!.doing === "nothing")
      assert.equal(f.state.messages[chat]!.at(-1)!.text, text)
    }
    assert.deepEqual(requests(a, ana).map((r) => [r.state, r.counted]), [["stopped", "estimated"]])
    assert.ok(a.ai.asked[0]!.signal.aborted, "the provider is told")
    // The model goes on from what the person sees.
    await a.send(ana, chat, "say Fine")
    await a.answered(ana, chat)
    assert.deepEqual(a.ai.asked[1]!.messages[1], { from: "model", text })
  })

  test("one that hasn't written anything yet can be stopped, and whether it cost anything isn't known", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.send(ana, chat, "hang")
    const { message } = (await stop(a, ana, chat, (await last(a, ana, chat)).id)).body
    assert.deepEqual([message.state, message.text, message.count.kind], ["stopped", "", "unknown"])
  })

  test("what waits behind a stopped answer is answered next, and a late stop doesn't touch it", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), first = await writing(a, ana, chat)
    await a.send(ana, chat, "slow the second answer takes a while too")
    await stop(a, ana, chat, first.id)
    await until("the second answer", async () => { const m = await last(a, ana, chat); return m.from === "model" && m.text })
    assert.equal((await stop(a, ana, chat, first.id)).body.message.state, "stopped")
    const second = await a.answered(ana, chat)
    assert.deepEqual([second.state, second.text], ["done", "the second answer takes a while too"])
    assert.equal((await stop(a, ana, chat, second.id)).body.message.state, "done", "a finished one stays finished")
  })

  test("only an answer in that chat can be stopped", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), other = await a.chat(ana), m = await writing(a, ana, chat)
    assert.equal((await stop(a, ana, other, m.id)).status, 404)
    assert.equal((await stop(a, ana, chat, (await a.messages(ana, chat))[0]!.id)).status, 409)
    assert.equal((await a.call(ana, "POST", `/v1/chats/${chat}/stop`)).status, 400)
    assert.equal((await a.answered(ana, chat)).state, "done")
  })

  test("a chat that is deleted while its answer is written keeps only the row of its request", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await writing(a, ana, chat)
    await a.ok(ana, "DELETE", `/v1/chats/${chat}`)
    assert.deepEqual(requests(a, ana).map((r) => [r.state, r.counted]), [["stopped", "estimated"]])
    assert.equal(a.ai.asked.length, 1)
  })
})

describe("asking again", { tags: ["chat.recover"] }, () => {
  test("a new answer comes below the old one, with a request of its own, and only when it is asked for", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.send(ana, chat, "break once one two three four")
    const broken = await a.answered(ana, chat)
    assert.deepEqual([broken.state, broken.text], ["interrupted", "one two t"])
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(a.ai.asked.length, 1, "nothing is asked again by itself")
    const newer = await a.chat(ana), first = async () => parseChats(await a.ok(ana, "GET", "/v1/chats")).find((c) => c.kind === "session")!.id
    assert.equal(await first(), newer)
    // Pressed twice at once, and once more because the answer to it got lost.
    const both = await Promise.all([again(a, ana, chat, broken.id), again(a, ana, chat, broken.id)])
    assert.equal(await first(), chat, "it moves up in the list")
    assert.equal(both[0]!.body.message.id, both[1]!.body.message.id)
    const m = await a.answered(ana, chat)
    assert.equal((await again(a, ana, chat, broken.id)).body.message.id, m.id)
    assert.deepEqual((await a.messages(ana, chat)).map((m) => m.text), ["break once one two three four", "one two t", "one two three four"])
    assert.equal(a.ai.asked.length, 2)
    assert.deepEqual(a.ai.asked[1]!.messages, a.ai.asked[0]!.messages, "the same question, without the answer that broke off")
    assert.deepEqual(requests(a, ana).map((r) => [r.message, r.state]), [[broken.id, "interrupted"], [m.id, "done"]])
    // From then on only the whole answer goes along.
    await a.send(ana, chat, "say Thanks")
    await a.answered(ana, chat)
    assert.deepEqual(a.ai.asked[2]!.messages, [...a.ai.asked[1]!.messages, { from: "model", kept: JSON.stringify({ standin: "one two three four" }) }, { from: "person", text: "say Thanks" }])
  })

  test("it works after a stop and a failure, with the model the chat has by then", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const { id } = await writing(a, ana, chat)
    await stop(a, ana, chat, id)
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { ...model, model: "stand-in-2" } })
    assert.equal((await again(a, ana, chat, id)).status, 200)
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.model.model], ["done", "stand-in-2"])
    await a.send(ana, chat, "fail")
    const failed = await a.answered(ana, chat)
    assert.equal((await again(a, ana, chat, failed.id)).status, 200)
    await until("the second failure", async () => { const m = await last(a, ana, chat); return m.id !== failed.id && m.state === "failed" })
  })

  test("a finished answer, one being written and one the chat has moved on from aren't asked again", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), m = await writing(a, ana, chat)
    assert.match((await again(a, ana, chat, m.id)).body.error, /still being written/)
    const { message } = (await stop(a, ana, chat, m.id)).body
    await a.send(ana, chat, "say Something else")
    const done = await a.answered(ana, chat)
    assert.match((await again(a, ana, chat, message.id)).body.error, /gone on/)
    assert.match((await again(a, ana, chat, done.id)).body.error, /finished/)
    assert.equal((await again(a, ana, chat, randomUUID())).status, 404)
    assert.equal(a.ai.asked.length, 2)
  })
})

test("a connection that ends without an error is cut off, not finished", { tags: ["chat.recover"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.planChat(ana)
  const ai = openai(t, { model: () => streams(["Half an"], "quietly") })
  await a.send(ana, chat, "Hi")
  const m = await a.answered(ana, chat)
  assert.deepEqual([m.state, m.text, m.count!.kind, ai.asks().length], ["interrupted", "Half an", "estimated", 1])
})

test("a plan's limit says when it can work again, if the provider does", { tags: ["chat.recover"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.planChat(ana)
  let after: string | undefined
  openai(t, { model: () => { const r = json({ error: { message: "Too much", code: "subscription_sharing_usage_limit_exceeded" } }, 429); if (after) r.headers.set("retry-after", after); return r } })
  const ends = async (said?: string) => { after = said; await a.send(ana, chat, "Hi"); return a.answered(ana, chat) }
  const none = await ends()
  assert.deepEqual([none.state, none.until, none.count], ["failed", undefined, undefined])
  const soon = await ends("3600")
  assert.ok(Math.abs(soon.until! - Date.now() - 3_600_000) < 30_000)
  const date = new Date(Date.now() + 7_200_000).toUTCString()
  assert.equal((await ends(date)).until, Date.parse(date))
  for (const wrong of ["soon", new Date(0).toUTCString()]) assert.equal((await ends(wrong)).until, undefined)
})

test("the server is killed before, after and in the middle of asking", { tags: ["chat.recover"] }, async (t) => {
  const dir = folder(t), asked = path.join(dir, "asked"), house = path.join(dir, "server")
  const server = openServer(house), person = server.addPerson("Ana", "owner"), { secret } = signedIn(server, person), chats = openChats(server), a = server.access(person, server.personalSpace(person))
  const bot = chats.bots(a)[0]!, id = () => chats.make(a, randomUUID(), bot.id, { model }).id, before = id(), after = id(), halfway = id(), tool = id()
  server.close()

  let p: ChildProcess | undefined, base = ""
  t.after(async () => { if (p?.exitCode === null && p.signalCode === null) await kill(p) })
  async function start(...hold: string[]): Promise<void> {
    p = spawn(process.execPath, [path.join(import.meta.dirname, "fixtures", "holding.ts"), house, asked, ...hold], { stdio: ["ignore", "pipe", "inherit"] })
    let out = ""
    p.stdout!.on("data", (d) => { out += d })
    await until("the server", () => /http:\S+\n/.test(out))
    base = /http:\S+/.exec(out)![0]
  }
  async function call(method: string, chat: string, rest: string, body?: unknown): Promise<any> {
    const res = await fetch(`${base}/v1/chats/${chat}/${rest}`, { method, headers: { connection: "close", authorization: `Bearer ${secret}` }, ...(body ? { body: JSON.stringify(body) } : {}) })
    assert.equal(res.status, 200)
    return res.json()
  }
  const messages = async (chat: string) => parseMessages(await call("GET", chat, "messages"))
  const times = (text: string) => fs.readFileSync(asked, "utf8").split("\n").filter((l) => l === text).length

  await start("hold")
  for (const [chat, text] of [[before, "before it"], [after, "after it"], [halfway, "halfway through"], [halfway, "say I waited behind it"], [tool, "use note 1 the milk / One moment."]] as const) await call("POST", chat, "messages", { id: randomUUID(), text })
  await until("the words that came", async () => (await messages(halfway))[1]!.text === "As far as this")
  await until("the tool to run", () => times("noted the milk") === 1)
  await new Promise((r) => setTimeout(r, 1200)) // text is saved every second
  await kill(p!)
  assert.deepEqual([times("before it"), times("after it"), times("halfway through")], [0, 1, 1])

  await start()
  const shown = async (chat: string) => (await messages(chat)).map((m) => (m.from === "model" ? [m.state, m.text, m.count?.kind] : m.text))
  assert.deepEqual(await shown(before), ["before it", ["interrupted", "", "unknown"]])
  assert.deepEqual(await shown(after), ["after it", ["interrupted", "", "unknown"]])
  assert.deepEqual(await shown(tool), ["use note 1 the milk / One moment.", ["interrupted", "One moment.", "final"]])
  // The message behind it was never sent to a model, and waits for the person.
  assert.deepEqual(await shown(halfway), ["halfway through", ["interrupted", "As far as this", "estimated"], "say I waited behind it"])
  await new Promise((r) => setTimeout(r, 300))
  assert.deepEqual([times("before it"), times("after it"), times("halfway through"), times("say I waited behind it")], [0, 1, 1, 0], "nothing is asked again by itself")

  for (const chat of [before, after, halfway]) {
    await call("POST", chat, "again", { message: (await messages(chat)).at(-1)!.id })
    await until("the new answer", async () => { const m = (await messages(chat)).at(-1)!; return m.from === "model" && m.state === "done" })
  }
  assert.deepEqual([times("before it"), times("after it"), times("halfway through"), times("say I waited behind it")], [1, 2, 1, 1])
  assert.equal((await messages(halfway)).at(-1)!.text, "I waited behind it")
  // The model hears that nobody knows, and what the tool did isn't done again.
  await call("POST", tool, "again", { message: (await messages(tool)).at(-1)!.id })
  await until("the new answer", async () => (await messages(tool)).at(-1)!.text === "This didn't finish. It isn't known whether it took effect. If it only looks something up, call it again if you still need that.")
  assert.equal(times("noted the milk"), 1)
})

test("a tool that nobody offered isn't called, and the chat goes on without it", { tags: ["chat.recover"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
  await a.send(ana, chat, "call Let me look")
  const said = await a.answered(ana, chat)
  assert.deepEqual([said.state, said.text], ["done", "Let me look"])
  await a.send(ana, chat, "call")
  const none = await a.answered(ana, chat)
  assert.deepEqual([none.state, none.text, none.problem, none.count!.kind], ["failed", "", "The model tried to use a tool instead of answering, and there are none here.", "final"])
  await a.send(ana, chat, "say And now?")
  assert.equal((await a.answered(ana, chat)).text, "And now?")
  // What it said is still there, and neither call is.
  assert.deepEqual(a.ai.asked[2]!.messages, [{ from: "person", text: "call Let me look" }, { from: "model", text: "Let me look" }, { from: "person", text: "call" }, { from: "person", text: "say And now?" }])
})

test("each chat says how its last answer ended, on every device, also after a restart", { tags: ["chat.activity"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), phone = a.device(ana.person), chat = await a.chat(ana)
  const seen: string[] = []
  const f = a.follow(phone, { state: await a.fresh(phone), seen: (u) => { if (u.kind === "chat") { const s = `${u.chat.doing} ${u.chat.ended}`; if (seen.at(-1) !== s) seen.push(s) } } })
  await f.has("start")
  const inList = async () => parseChats(await a.ok(ana, "GET", "/v1/chats")).find((c) => c.id === chat)!.ended
  assert.equal(await inList(), null)
  for (const [text, ended] of [["say Hello", "done"], ["end early", "interrupted"], ["fail", "failed"], ["limit", "failed"]] as const) {
    seen.length = 0
    await a.send(ana, chat, text)
    await a.answered(ana, chat)
    await until(ended, () => seen.at(-1) === `nothing ${ended}`)
    assert.ok(seen.slice(0, -1).every((s) => s === "thinking null" || s === "writing null"), seen.join())
    assert.equal(await inList(), ended)
  }
  await a.send(ana, chat, "hang")
  assert.equal(await inList(), null)
  await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(ana, chat)).at(-1)!.id })
  await until("stopped", () => seen.at(-1) === "nothing stopped")
  await f.cut()
  await a.send(ana, chat, "hang")
  await a.stop()
  await a.start()
  assert.equal(await inList(), "interrupted")
})
