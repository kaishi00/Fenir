// Bots that use tools while they answer: what is saved, sent and counted, and what a stop leaves.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { EngineError, type Answer as Answered, type AskRequest, type Message as Said } from "@fenir/engine"
import type { Count, Did, Message, ModelRef, Update } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import type { Tool } from "../src/answers.ts"
import { openChats } from "../src/chats.ts"
import { openClaude } from "../src/claude.ts"
import { contextOf } from "../src/context.ts"
import { plainly } from "../src/shorter.ts"
import { app, model, type App, type Device } from "./app.ts"

type Answer = Extract<Message, { from: "model" }>
const unfinished = "This didn't finish. It isn't known whether it took effect. If it only looks something up, call it again if you still need that."
/** A made-up tool that keeps what it was called with. */
function note(run: Tool["run"] = async (_, __, { text }) => ({ text: `noted ${text}` })) {
  const calls: { person: string; chat: string; input: unknown }[] = []
  const tool: Tool = {
    name: "note", description: "Writes something down.", input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    run(a, chat, input, signal, news, sees) { calls.push({ person: a.person, chat, input }); return run(a, chat, input, signal, news, sees) },
  }
  return { tool, calls }
}
const parts = (a: App, d: Device) => a.db(d).prepare("SELECT nr, text, call, name, input, result, failed FROM parts ORDER BY rowid").all().map((r) => ({ ...r }))
const requests = (a: App, d: Device) => a.db(d).prepare("SELECT state, counted FROM requests ORDER BY rowid").all().map((r) => `${r.state} ${r.counted}`)
/** What the model got after the first message, in short. */
const short = (all: Said[]) => all.map((m) => (m.from === "tool" ? `${m.name}: ${m.text}` : "text" in m ? `${m.from}: ${m.text}` : `kept: ${JSON.parse(m.kept).standin}`))
const last = async (a: App, d: Device, chat: string) => (await a.messages(d, chat)).at(-1) as Answer
const act = (a: App, d: Device, chat: string, what: "stop" | "again", message: string) => a.ok(d, "POST", `/v1/chats/${chat}/${what}`, { message })
/** Each request begins with all of the one before it. */
function growing(asked: AskRequest[]): void {
  for (const [i, r] of asked.entries()) if (i) assert.deepEqual([r.system, r.tools, r.messages.slice(0, asked[i - 1]!.messages.length)], [asked[i - 1]!.system, asked[i - 1]!.tools, asked[i - 1]!.messages])
}
async function setup(t: TestContext, run?: Tool["run"], o: Parameters<typeof app>[1] = {}) {
  const { tool, calls } = note(run), a = await app(t, { tools: [tool], ...o }), ana = a.person("Ana", "owner")
  return { a, ana, calls, chat: await a.chat(ana) }
}

describe("an answer with tools", { tags: ["chat.reply"] }, () => {
  test("a tool runs, the model gets what it gave, and the answer goes on", async (t) => {
    const { a, ana, calls, chat } = await setup(t), f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    await a.send(ana, chat, "use note 2 cup %n / Let me see.")
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.text], ["done", "Let me see.\n\nLet me see.\n\nnoted cup 2"])
    assert.deepEqual(calls, [1, 2].map((n) => ({ person: ana.person, chat, input: { text: `cup ${n}` } })))
    assert.deepEqual(parts(a, ana).map((p) => [p.nr, p.text, p.call, p.result]), [[1, "Let me see.", null, null], [2, "", "c1", "noted cup 1"], [3, "Let me see.", null, null], [4, "", "c2", "noted cup 2"]])
    await a.send(ana, chat, "say Thanks")
    await a.answered(ana, chat)
    const { asked } = a.ai
    assert.deepEqual(asked.map((r) => r.tools.map((x) => Object.keys(x))), Array(4).fill(Array(1).fill(["name", "description", "input"])))
    assert.deepEqual(short(asked[3]!.messages), ["person: use note 2 cup %n / Let me see.", "kept: Let me see.", "note: noted cup 1", "kept: Let me see.", "note: noted cup 2", "kept: noted cup 2", "person: say Thanks"])
    growing(asked)
    // An app that followed along shows the same as one that opens now.
    await until("the end", () => f.state.messages[chat]?.length === 4 && f.state.chats[chat]!.doing === "nothing")
    await f.cut()
    assert.deepEqual(f.state.messages[chat], await a.messages(ana, chat))
  })

  test("no number of steps ends an answer, as long as they bring something new", { tags: ["work.loops"] }, async (t) => {
    const { a, ana, calls, chat } = await setup(t)
    await a.send(ana, chat, "use note 30 page %n")
    assert.deepEqual([(await a.answered(ana, chat)).text, calls.length, a.ai.asked.length, a.ai.asked.some((r) => r.answerNow)], ["noted page 30", 30, 31, false])
    growing(a.ai.asked)
  })

  describe("whose steps fill what its model can read", { tags: ["chat.long-answer"] }, () => {
    const pages = (size = 60_000) => async (_: unknown, __: unknown, { text }: Record<string, unknown>) => ({ text: `${text} ${"x".repeat(size)}` }) // the stand-in has no known room, so 100,000 tokens count
    const asks = (r: AskRequest) => r.messages.some((m) => "text" in m && m.text.includes("are about to be taken out")), inShort = (r: AskRequest) => r.messages.find((m): m is Extract<Said, { text: string }> => "text" in m && m.text.includes("The older steps of this answer"))?.text
    const tokens = (r: AskRequest) => JSON.stringify(r.messages).length / 4

    test("goes on as the same answer, with its older steps in short", async (t) => {
      const { a, ana, calls, chat } = await setup(t, pages())
      await a.send(ana, chat, "use note 20 page %n x / Page %n")
      const m = await a.answered(ana, chat), { asked } = a.ai
      assert.deepEqual([m.state, calls.length, (await a.messages(ana, chat)).length], ["done", 20, 2])
      assert.deepEqual(calls.map((c) => (c.input as { text: string }).text), Array.from({ length: 20 }, (_, i) => `page ${i + 1} x`))
      assert.ok(asked.filter(asks).length >= 3)
      assert.ok(asked.every((r) => tokens(r) < 100_000), "no request is more than it can read")
      assert.ok(asked.every((r) => r.messages[0]!.from === "person" && "text" in r.messages[0]! && r.messages[0]!.text.startsWith("use note 20")), "what the person wanted is always there")
      for (const [i, r] of asked.entries()) if (asks(r)) { // from what it has read already, so that a provider finds that again
        assert.deepEqual(r.messages.slice(0, -1), asked[i - 1]!.messages)
        assert.deepEqual([r.system, r.tools, r.answerNow], [asked[i - 1]!.system, asked[i - 1]!.tools, true])
        assert.match(inShort(asked[i + 1]!)!, /In short: \d+/)
      } else assert.equal(r.answerNow, undefined)
      assert.ok(!m.text.includes("In short"), "the person sees nothing of it")
      assert.equal(a.db(ana).prepare("SELECT count(*) AS n FROM parts WHERE call IS NOT NULL").get()!.n, 20, "all steps stay saved")
      // The next message goes on from that too.
      await a.send(ana, chat, "say Thanks")
      assert.equal((await a.answered(ana, chat)).text, "Thanks")
      assert.ok(inShort(asked.at(-1)!) && tokens(asked.at(-1)!) < 100_000)
    })

    test("takes in what the person writes, and stops when they say so, also while that is made", async (t) => {
      const { a, ana, calls, chat } = await setup(t, pages()), real = a.ai.ask, held = Promise.withResolvers<void>(), made = Promise.withResolvers<void>()
      a.ai.ask = async (r) => { if (asks(r)) { made.resolve(); await Promise.race([held.promise, new Promise((_, no) => r.signal.addEventListener("abort", () => no(r.signal.reason)))]) } return real.call(a.ai, r) }
      await a.send(ana, chat, "use note 20 page %n x")
      await made.promise
      const ran = calls.length
      await a.send(ana, chat, "say Something else")
      held.resolve()
      await until("the answer to that", async () => (await last(a, ana, chat)).text === "Something else")
      assert.equal(calls.length, ran)
      assert.ok(inShort(a.ai.asked.at(-1)!), "what it did is there in short")

      const b = await setup(t, pages()), { ask } = b.a.ai, there = Promise.withResolvers<void>()
      b.a.ai.ask = async (r) => { if (asks(r)) { there.resolve(); await new Promise((_, no) => r.signal.addEventListener("abort", () => no(r.signal.reason))) } return ask.call(b.a.ai, r) }
      await b.a.send(b.ana, b.chat, "use note 20 page %n x")
      await there.promise
      const m = await last(b.a, b.ana, b.chat)
      await act(b.a, b.ana, b.chat, "stop", m.id)
      assert.equal((await last(b.a, b.ana, b.chat)).state, "stopped")
    })

    test("goes on without its model's words for it, if that can't write them", async (t) => {
      const { a, ana, calls, chat } = await setup(t, pages()), real = a.ai.ask
      a.ai.ask = async (r) => { if (asks(r)) throw new EngineError("refused", "Not that.", 400); return real.call(a.ai, r) }
      await a.send(ana, chat, "use note 9 page %n x")
      const m = await a.answered(ana, chat)
      assert.deepEqual([m.state, calls.length], ["done", 9])
      assert.match(inShort(a.ai.asked.at(-1)!)!, /- note \{"text":"page 1 x"\}: page 1 x x+ \[… \d+ more characters are left out here\]/)
    })

    test("is told when one step alone was too much, and how to get the rest", async (t) => {
      const { a, ana, chat } = await setup(t, pages(9000), { small: 2000 })
      await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { ...model, model: "stand-in-small" } })
      await a.send(ana, chat, "use note 1 page %n x")
      const m = await a.answered(ana, chat)
      assert.equal(m.state, "done")
      assert.match(inShort(a.ai.asked.at(-1)!)!, /It was too much to read at once\. If you need more of something that you read, get it again in smaller parts\./)
    })

    test("still says which steps did something, or may have, when nothing else of them fits", async (t) => {
      const { a, ana, chat } = await setup(t)
      await a.send(ana, chat, "use note 9 page %n x")
      const m = await a.answered(ana, chat), db = a.db(ana)
      db.prepare("UPDATE parts SET result = NULL WHERE message = ? AND nr = 2").run(m.id)
      const text = plainly(db, m.id, 18, 60)
      assert.match(text, /- Before these, without what they gave: note, \d times\./)
      assert.match(text, /- note \{"text":"page 1 x"\}: nobody knows whether it took effect/)
    })

    test("a model that can't use tools isn't asked for steps that it doesn't get", async (t) => {
      const { a, ana, calls, chat } = await setup(t, pages()), real = a.ai.ask
      let n = -2
      a.ai.ask = async (r) => { if (r.model === "stand-in-2" && r.tools.length) throw new EngineError("refused", "The stand-in answered with an error (400): This model does not support tools", 400); if (++n === 4) throw new EngineError("refused", "Not now.", 429, { passes: true, until: Date.now() + 7200_000 }); return real.call(a.ai, r) }
      const other = await a.chat(ana), plain = { ...model, model: "stand-in-2" }
      await a.ok(ana, "PATCH", `/v1/chats/${other}`, { model: plain })
      await a.send(ana, other, "say Hi") // from here on it is known that it takes none
      await a.answered(ana, other)
      n = 0
      await a.send(ana, chat, "use note 20 page %n x")
      await until("it to wait", async () => (await last(a, ana, chat)).until)
      await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: plain })
      await a.answered(ana, chat)
      assert.deepEqual([a.ai.asked.some(asks), calls.length], [false, 3])
    })

    test("has nothing of a fact or a file in short once that is forgotten or deleted", async (t) => {
      const { a, ana, chat } = await setup(t, undefined, { memory: true }), db = a.db(ana), [bot] = await a.bots(ana), n = () => db.prepare("SELECT count(*) AS n FROM shorter").get()!.n
      await a.send(ana, chat, "use note 2 page %n x")
      const m = await a.answered(ana, chat)
      db.prepare("INSERT INTO shorter (message, upto, text) VALUES (?, 2, 'Walnuts are what they can''t have')").run(m.id)
      const { memory } = await a.ok(ana, "POST", `/v1/bots/${bot!.id}/memory`, { id: randomUUID(), text: "Can't have walnuts" })
      await a.ok(ana, "DELETE", `/v1/bots/${bot!.id}/memory/${memory.id}`)
      assert.equal(n(), 0)
    })

    test("has nothing of a step in short once that is taken out", async (t) => {
      const { a, ana, chat } = await setup(t, pages())
      await a.send(ana, chat, "use note 9 page %n x")
      const m = await a.answered(ana, chat), db = a.db(ana), n = () => db.prepare("SELECT count(*) AS n FROM shorter").get()!.n
      assert.equal(n(), 1)
      db.prepare("UPDATE parts SET result = 'The person deleted this file.' WHERE message = ? AND nr = 2").run(m.id)
      assert.equal(n(), 0)
    })
  })

  test("what the person writes meanwhile is in its next request, after what the tool gave", async (t) => {
    const go = Promise.withResolvers<void>(), { a, ana, calls, chat } = await setup(t, async () => { await go.promise; return { text: "found" } })
    await a.send(ana, chat, "use note 1 this")
    await until("the tool", () => calls.length)
    await a.send(ana, chat, "say And that?")
    go.resolve()
    await until("the answer", async () => (await last(a, ana, chat)).text === "And that?")
    assert.deepEqual(a.ai.asked.map((r) => short(r.messages).length), [1, 4])
    growing(a.ai.asked)
  })

  test("a call in an answer that was cut off doesn't run", async (t) => {
    const { a, ana, calls, chat } = await setup(t), { ask } = a.ai
    a.ai.ask = async (r) => ({ ...await ask(r) as Answered, cut: true })
    await a.send(ana, chat, "use note 1 this / Let me")
    const m = await a.answered(ana, chat)
    assert.deepEqual([m.state, m.text, calls.length, parts(a, ana)], ["too-long", "Let me", 0, []])
    // Also when there was nothing but the call. That isn't the model's doing.
    await a.send(ana, chat, "use note 1 this")
    const none = await a.answered(ana, chat)
    assert.deepEqual([none.state, none.text, none.problem, calls.length], ["too-long", "", undefined, 0])
    a.ai.ask = ask
    await a.send(ana, chat, "say Go on")
    await a.answered(ana, chat)
    assert.deepEqual(short(a.ai.asked[2]!.messages)[1], "model: Let me")
  })

  test("a tool that fails tells the model, and the log says only what kind of thing went wrong", async (t) => {
    const logs = t.mock.method(console, "error", () => {}), { a, ana, chat } = await setup(t, async () => { throw new TypeError("the secret milk") })
    await a.send(ana, chat, "use note 1 the milk")
    assert.equal((await a.answered(ana, chat)).text, "Something went wrong on the server. It isn't known whether this took effect.")
    await a.send(ana, chat, "use other 1 the milk")
    assert.equal((await a.answered(ana, chat)).text, "There is no tool called other.")
    assert.deepEqual(logs.mock.calls.map((c) => c.arguments), [["A tool failed: TypeError"]])
    assert.deepEqual(parts(a, ana).filter((p) => p.call).map((p) => p.failed), [1, 1])
  })

  test("what a tool did is saved by its ID, and shown as it is now", async (t) => {
    const { a, ana, chat } = await setup(t, async () => ({ text: "ok", did: { kind: "remembered", id: "m1" } })), f = a.follow(ana)
    await f.has("start")
    await a.send(ana, chat, "use note 2 the milk // hang")
    await until("both", () => (f.state.messages[chat]?.at(-1) as Answer | undefined)?.state === "writing" && a.db(ana).prepare("SELECT did FROM messages WHERE did IS NOT NULL").get()?.did === '[{"kind":"remembered","id":"m1"},{"kind":"remembered","id":"m1"}]')
    assert.deepEqual((await last(a, ana, chat)).did, Array(2).fill({ kind: "remembered", memory: "m1", text: null, undone: false }), "there is no such memory")
    let text: string | null = "Milk"
    const chats = openChats(a.server), at = a.server.access(ana.person, ana.space), dids = () => (chats.messages(at, chat).messages.at(-1) as Answer).did
    chats.showsDid("remembered", (_, id): Did => ({ kind: "remembered", memory: id, text, undone: false }))
    assert.deepEqual(dids(), Array(2).fill({ kind: "remembered", memory: "m1", text: "Milk", undone: false }))
    text = null
    assert.equal((dids()![0] as { text: unknown }).text, null)
  })
})

describe("an answer that ends while it uses tools", { tags: ["chat.recover"] }, () => {
  test("a stop during a tool: it ran once, what it still gives is dropped, and the model hears that nobody knows", async (t) => {
    const go = Promise.withResolvers<void>(), { a, ana, calls, chat } = await setup(t, async () => { await go.promise; return { text: "too late", did: { kind: "searched" } } })
    await a.send(ana, chat, "use note 1 this / One moment.")
    await until("the tool", () => calls.length)
    const { message } = await act(a, ana, chat, "stop", (await last(a, ana, chat)).id)
    assert.deepEqual([message.state, message.text, message.count], ["stopped", "One moment.", { kind: "final", tokens: { input: 20, output: 5, cached: 0 } }])
    go.resolve()
    await a.send(ana, chat, "say Fine")
    assert.equal((await a.answered(ana, chat)).text, "Fine")
    assert.deepEqual(short(a.ai.asked[1]!.messages), ["person: use note 1 this / One moment.", "kept: One moment.", `note: ${unfinished}`, "person: say Fine"])
    assert.deepEqual([calls.length, parts(a, ana).at(-1)!.result, (await a.messages(ana, chat))[1]], [1, null, message])
  })

  test("asked again after a stop, the model goes on from what the tools gave", async (t) => {
    const { a, ana, calls, chat } = await setup(t)
    await a.send(ana, chat, "use note 1 this // slow one two three four five")
    await until("some words", async () => (await last(a, ana, chat)).text)
    const { message } = await act(a, ana, chat, "stop", (await last(a, ana, chat)).id)
    await act(a, ana, chat, "again", message.id)
    assert.equal((await a.answered(ana, chat)).text, "one two three four five")
    await a.send(ana, chat, "say Thanks")
    await a.answered(ana, chat)
    const { asked } = a.ai
    assert.deepEqual([calls.length, asked.length], [1, 4])
    assert.deepEqual(short(asked[3]!.messages).slice(1), ["kept: ", "note: noted this", "kept: one two three four five", "person: say Thanks"])
    growing(asked)
  })

  test("the server stops in a tool, between two rounds and in the second request: each ends as interrupted, and nothing runs again", async (t) => {
    const never = new Promise<never>(() => {}), { a, ana, calls, chat: tool } = await setup(t, (_, __, { text }) => (text === "forever" ? never : Promise.resolve({ text: "found" })))
    const between = await a.chat(ana), second = await a.chat(ana)
    await a.send(ana, tool, "use note 1 forever")
    for (const c of [between, second]) await a.send(ana, c, "use note 1 this / A moment. // hang")
    await until("all of them", () => calls.length === 3 && a.ai.asked.length === 5)
    await a.stop()
    // As if it had stopped just before it asked again.
    const { openServer } = await import("../src/storage.ts"), server = openServer(a.dir)
    server.space(server.access(ana.person, ana.space)).prepare("DELETE FROM requests WHERE chat = ? AND state = 'sent'").run(between)
    server.close()
    await a.start()
    const ended = async (chat: string) => { const { state, text, count } = await last(a, ana, chat); return [state, text, count?.kind] }
    assert.deepEqual([await ended(tool), await ended(between), await ended(second)], [["interrupted", "", "final"], ["interrupted", "A moment.", "final"], ["interrupted", "A moment.", "unknown"]])
    assert.ok(requests(a, ana).every((r) => !r.startsWith("sent")))
    await new Promise((r) => setTimeout(r, 200))
    assert.deepEqual([calls.length, a.ai.asked.length], [3, 5])
    for (const [chat, gave] of [[tool, unfinished], [between, "found"], [second, "found"]] as const) {
      await a.send(ana, chat, "say Go on")
      assert.equal((await a.answered(ana, chat)).state, "done")
      assert.equal(short(a.ai.asked.at(-1)!.messages)[2], `note: ${gave}`)
    }
    assert.equal(calls.length, 3)
  })

  test("a request that belongs to no message is closed after a restart, and touches none", async (t) => {
    const { a, ana, chat } = await setup(t)
    await a.send(ana, chat, "say Hello")
    const before = await a.answered(ana, chat)
    a.db(ana).prepare("INSERT INTO requests (id, chat, message, account, model, purpose, estimate, started) VALUES ('r1', ?, NULL, 'stand-in', 'stand-in', 'summary', 9, 1), ('r2', NULL, NULL, 'stand-in', 'stand-in', 'notice', 9, 1)").run(chat)
    await a.stop()
    await a.start()
    assert.deepEqual(await last(a, ana, chat), before)
    assert.deepEqual(requests(a, ana), ["done final", "lost unknown", "lost unknown"])
    const { requests: listed } = await a.ok(ana, "GET", `/v1/chats/${chat}/requests`)
    assert.deepEqual(listed.map((r: { message: string | null }) => r.message), [before.id, null])
  })
})

test("a tool that a model gives another person's chat reaches nothing", { tags: ["household.isolation"] }, async (t) => {
  let a!: App
  const { tool } = note(async (at, _, { text }) => ({ text: openChats(a.server).messages(at, String(text)).messages.map((m) => m.text).join() }))
  a = await app(t, { tools: [tool] })
  const ana = a.person("Ana", "owner"), ben = a.person("Ben"), hers = await a.chat(ana), his = await a.chat(ben)
  await a.send(ana, hers, "say The secret milk")
  await a.answered(ana, hers)
  await a.send(ben, his, `use note 1 ${hers}`)
  assert.equal((await a.answered(ben, his)).text, "not found")
  // It does reach the person's own.
  await a.send(ben, his, `use note 1 ${his}`)
  assert.match((await a.answered(ben, his)).text, /^use note 1 /)
  assert.ok(!JSON.stringify(a.ai.asked.slice(1)).includes("secret milk"))
})

describe("tools and other models", { tags: ["chat.switch-model"] }, () => {
  test("a chat that used tools goes on with each kind of model, with a Claude plan, and back", async (t) => {
    const p = await provider({ key: "a-key" }), { tool, calls } = note(), log = path.join(folder(t), "log"), program = [process.execPath, path.join(import.meta.dirname, "claude-stand-in.ts"), log]
    t.after(() => p.close())
    p.models = [{ id: "gpt-5.4" }, { id: "claude-sonnet-4-6", max_input_tokens: 200_000 }, { name: "models/gemini-2.5-flash", inputTokenLimit: 100_000 }]
    const a = await app(t, { tools: [tool], claude: program, providers: p.providers }), ana = a.person("Ana", "owner"), chat = await a.chat(ana), at = a.server.access(ana.person, ana.space)
    const claude = openClaude(a.server, program)
    claude.allow(at, true)
    try { assert.ok(await claude.signIn(at)) } finally { claude.close() }
    const use = (ref: ModelRef) => a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: ref }), says = async (text: string) => { await a.send(ana, chat, text); const m = await a.answered(ana, chat); assert.equal(m.state, "done", m.problem); return m.text }
    const home = randomUUID(), refs: [string, ModelRef][] = [["openai", { account: home, model: "gpt-5.4" }]]
    await a.ok(ana, "POST", "/v1/accounts", { id: home, kind: "address", provider: "openai", name: "Home", address: p.address, key: "a-key" })
    for (const [provider, style, id] of [["openai", "responses", "gpt-5.4"], ["anthropic", "anthropic", "claude-sonnet-4-6"], ["google", "google", "gemini-2.5-flash"]] as const) {
      const account = randomUUID()
      p.models = [provider === "google" ? { name: `models/${id}`, inputTokenLimit: 100_000 } : { id }]
      await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "key", provider, key: "a-key" })
      refs.push([style, { account, model: id }])
    }
    for (const [style, ref] of refs) {
      await use(ref)
      assert.equal(await says(`use note ${style}`), `It gave: noted ${style}`)
      assert.deepEqual(p.asked.slice(-2).map((x) => [x.style, JSON.stringify(x.body).includes("Writes something down.")]), [[style, true], [style, true]])
    }
    assert.equal(calls.length, 4)
    let models: { ref: ModelRef; tools: boolean }[] = []
    await until("Claude's list", async () => { ({ models } = await a.ok(ana, "GET", "/v1/models")); return models.some((m) => m.ref.account === "claude") })
    assert.ok(models.every((m) => m.tools))
    await use({ account: "claude", model: "sonnet" })
    assert.equal(await says("say Hello"), "Hello")
    const given = JSON.stringify(readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)).findLast((l) => l.asked).asked)
    for (const [style] of refs) assert.ok(given.includes(`>\\nnoted ${style}\\n</result>`), style)
    assert.equal(await says("call note plan"), "Let me see.\n\nIt gave: noted plan")
    assert.equal(calls.length, 5)
    await use(refs[2]![1])
    await says("say Back again")
    const back = JSON.stringify(p.asked.at(-1)!.body.messages)
    for (const style of [...refs.map(([style]) => style), "plan"]) assert.ok(back.includes(`"noted ${style}"`), style)
    // Every provider refuses a result whose call isn't there.
    const ids = (type: string, id: string) => (p.asked.at(-1)!.body.messages as { content: unknown }[]).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === type).map((b) => b[id])
    assert.deepEqual([ids("tool_use", "id"), ids("tool_use", "id").length], [ids("tool_result", "tool_use_id"), 5])
    assert.ok(back.includes("Hello"))
  })

  test("two people with a Claude plan each: a tool runs for whoever asked, and a stop and a sign-out during one leave nothing running", { tags: ["claude.sign-in"] }, async (t) => {
    const hold = Promise.withResolvers<void>(), { tool, calls } = note(async (_, __, { text }) => { if (text === "hold") await hold.promise; return { text: `noted ${text} ${calls.filter((c) => (c.input as { text: string }).text === text).length}` } })
    const log = path.join(folder(t), "log"), program = [process.execPath, path.join(import.meta.dirname, "claude-stand-in.ts"), log], a = await app(t, { tools: [tool], claude: program }), ana = a.person("Ana", "owner"), ben = a.person("Ben")
    const claude = openClaude(a.server, program), at = (d: Device) => a.server.access(d.person, d.space), chat = new Map<Device, string>()
    t.after(() => claude.close())
    claude.allow(at(ana), true)
    for (const d of [ana, ben]) {
      assert.ok(await claude.signIn(at(d)))
      chat.set(d, await a.chat(d))
      await a.ok(d, "PATCH", `/v1/chats/${chat.get(d)}`, { model: { account: "claude", model: "sonnet" } })
    }
    await Promise.all([a.send(ana, chat.get(ana)!, "calls note Ana's"), a.send(ben, chat.get(ben)!, "calls note Ben's")])
    assert.deepEqual([(await a.answered(ana, chat.get(ana)!)).text, (await a.answered(ben, chat.get(ben)!)).text], ["Let me see.\n\nIt gave: noted Ana's 1, noted Ana's 2", "Let me see.\n\nIt gave: noted Ben's 1, noted Ben's 2"])
    for (const c of calls) assert.deepEqual([c.person, c.chat], (c.input as { text: string }).text === "Ana's" ? [ana.person, chat.get(ana)] : [ben.person, chat.get(ben)])
    const lines = () => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) as { pid: number; config: string; asked?: string[]; again?: true }[]
    for (const l of lines().filter((l) => l.asked)) assert.ok(!JSON.stringify(l.asked).includes(l.config.includes(ana.space) ? "Ben's" : "Ana's"))

    for (const d of [ana, ben]) { await a.send(d, chat.get(d)!, "call note hold"); await until("the tool", () => calls.at(-1)!.person === d.person && (calls.at(-1)!.input as { text: string }).text === "hold") }
    await act(a, ana, chat.get(ana)!, "stop", (await last(a, ana, chat.get(ana)!)).id)
    await a.ok(ben, "DELETE", "/v1/claude")
    hold.resolve()
    const [his, hers] = [await a.answered(ben, chat.get(ben)!), await last(a, ana, chat.get(ana)!)]
    assert.deepEqual([his.state, hers.state], ["interrupted", "stopped"])
    assert.match(his.problem!, /Not signed in to Claude/)
    await until("no program", () => lines().every(({ pid }) => { try { process.kill(pid, 0); return false } catch { return true } }))
    assert.ok(!lines().some((l) => l.again))
  })

  test("a model that refuses tools says so once, isn't asked again by itself, and then answers without them", async (t) => {
    const p = await provider(), { a, ana, chat } = await setup(t), account = randomUUID()
    t.after(() => p.close())
    await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Tools", address: p.address })
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account, model: "small" } })
    // A refusal for another reason says nothing about the model, whatever words are in it.
    for (const text of ["odd tools", "many tools", "busy"]) { await a.send(ana, chat, text); assert.ok(!(await a.troubled(ana, chat)).problem!.includes("without them"), text) }
    p.asked.length = 0
    const told: Update[] = [], f = a.follow(ana, { seen: (u) => told.push(u) })
    await f.has("start")
    told.length = 0
    await a.send(ana, chat, "no tools Hello")
    const m = await a.answered(ana, chat)
    await until("the new list", async () => told.some((u) => u.kind === "changed" && u.what === "models"))
    assert.deepEqual([m.state, m.problem, m.count, p.asked.length], ["failed", "This model can't use Fenir's tools, so it didn't answer. Ask again, and it answers without them.", undefined, 1])
    const able = async () => (await a.ok(ana, "GET", "/v1/models")).models.filter((x: { ref: ModelRef }) => x.ref.account === account).map((x: { tools: boolean }) => x.tools)
    assert.deepEqual(await able(), [false, true])
    await act(a, ana, chat, "again", m.id)
    assert.equal((await a.answered(ana, chat)).text, "Hello")
    assert.deepEqual([p.asked.length, p.asked[1]!.body.tools], [2, undefined])
  })

  test("a shared model that refuses tools for one person gets none for anyone who has it, and nothing else of theirs is told", async (t) => {
    const p = await provider(), { a, ana } = await setup(t), ben = a.person("Ben"), account = randomUUID(), told: Update[] = []
    t.after(() => p.close())
    await a.ok(ana, "POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Family", address: p.address })
    await a.ok(ana, "PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
    const tools = async (d: Device) => (await a.ok(d, "GET", "/v1/models")).models.find((m: { ref: ModelRef }) => m.ref.account === account && m.ref.model === "small")?.tools
    await until("the models", async () => await tools(ana) && await tools(ben))
    const mine = async (d: Device) => { const chat = await a.chat(d); await a.ok(d, "PATCH", `/v1/chats/${chat}`, { model: { account, model: "small" } }); return chat }
    const his = await mine(ben), hers = await mine(ana), f = a.follow(ana, { seen: (u) => told.push(u) })
    await f.has("start")
    told.length = 0
    await a.send(ben, his, "no tools Hello")
    assert.match((await a.answered(ben, his)).problem!, /can't use Fenir's tools/)
    await until("her new list", async () => told.length > 0)
    assert.deepEqual([told, await tools(ana), await tools(ben)], [[{ kind: "changed", what: "models" }], false, false])
    await a.send(ana, hers, "no tools Hi")
    assert.equal((await a.answered(ana, hers)).text, "Hi")
  })
})

describe("what an answer with tools took", { tags: ["tokens.every-request"] }, () => {
  const final = (input: number, output: number, cached: number | null = 0): Count => ({ kind: "final", tokens: { input, output, cached } })

  test("the requests add up, and what comes next goes by the last of them alone", async (t) => {
    const { a, ana, chat } = await setup(t)
    await a.send(ana, chat, "use note 2 this")
    assert.deepEqual((await a.answered(ana, chat)).count, final(90, 15, 30))
    assert.deepEqual((await a.ok(ana, "GET", "/v1/tokens?since=0")).days[0].totals.final, { input: 90, output: 15, cached: 30 })
    // The last one had read 40 tokens and said 5, and the message is 2, with 25 for when it was sent.
    await a.send(ana, chat, "say Next")
    await a.answered(ana, chat)
    const { estimate } = a.db(ana).prepare("SELECT estimate FROM requests ORDER BY rowid DESC LIMIT 1").get() as { estimate: number }
    assert.equal(estimate, 40 + 5 + 2 + 25)
  })

  test("one that nobody knows makes the sum unknown, and not smaller", async (t) => {
    const { a, ana, chat } = await setup(t)
    await a.send(ana, chat, "use note 1 this // hang")
    await until("the second request", () => a.ai.asked.length === 2)
    const { message } = await act(a, ana, chat, "stop", (await last(a, ana, chat)).id)
    assert.equal(message.count.kind, "unknown")
    assert.ok(message.count.input > 20)
    assert.deepEqual(requests(a, ana), ["done final", "stopped unknown"])
  })

  for (const order of [["r1", "r2"], ["r2", "r1"]])
    test(`counts that are looked up later give the same sum, ${order[0]} first`, async (t) => {
      const known: Record<string, { input: number; output: number; cached: number | null }> = {}, clock = { ahead: 0 }
      const { a, ana, chat } = await setup(t, undefined, { now: () => Date.now() + clock.ahead, lookUpEveryMs: 10, lookUp: async (id) => known[id] })
      await a.send(ana, chat, "use note 2 this")
      const { id } = await a.answered(ana, chat), db = a.db(ana)
      // As if the first two had come without a count.
      for (const [i, r] of (db.prepare("SELECT id FROM requests ORDER BY rowid LIMIT 2").all() as { id: string }[]).entries()) db.prepare("UPDATE requests SET counted = 'estimated', provider_id = ?, look_at = 1 WHERE id = ?").run(`r${i + 1}`, r.id)
      const numbers = { r1: { input: 100, output: 7, cached: null }, r2: { input: 200, output: 8, cached: 50 } }, count = async () => (await last(a, ana, chat)).count
      for (const [i, r] of order.entries()) {
        known[r] = numbers[r as "r1"]
        clock.ahead = (i + 1) * 30 * 3600_000
        db.prepare("UPDATE requests SET look_at = 1, looks = 0 WHERE provider_id = ? AND counted = 'estimated'").run(r)
        await until("the count", async () => (await count())!.kind === (i ? "final" : "estimated") && db.prepare("SELECT counted FROM requests WHERE provider_id = ?").get(r)!.counted === "final")
      }
      assert.deepEqual(await count(), final(100 + 200 + 40, 7 + 8 + 5, null))
      assert.equal((await last(a, ana, chat)).id, id)
    })

  test("a Bot Chat that gets too long goes on in the middle of an answer, and says from where", async (t) => {
    const { a, ana, chat: _ } = await setup(t, async () => ({ text: "word ".repeat(264).trim() }), { small: 1500 }), [bot] = await a.bots(ana), chat = bot!.chat, { ask } = a.ai
    a.ai.ask = async (r) => ({ ...await ask({ ...r, heard() {} }) as Answered, tokens: null })
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: { ...model, model: "stand-in-small" } })
    await a.send(ana, chat, `no count ${"early ".repeat(60)}`)
    await a.answered(ana, chat)
    await a.send(ana, chat, "use note 1 this")
    const m = await a.answered(ana, chat), all = await a.messages(ana, chat)
    assert.deepEqual([m.state, m.since, a.ai.asked[1]!.messages.length, a.ai.asked[2]!.messages.length], ["done", all[2]!.id, 3, 3])
    assert.equal(contextOf(a.db(ana), chat, { bot: { name: "Fenir" }, ref: { ...model, model: "stand-in-small" }, context: 1300, tools: a.ai.asked[0]!.tools }).since, all[2]!.id)
  })
})
