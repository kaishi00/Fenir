// The browser as a bot gets it: who has the tool, what is refused, and what the model hears.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import type { Act, Done } from "@fenir/browser"
import { actOf, browserTool } from "../src/browser-tool.ts"
import type { Tool } from "../src/answers.ts"
import type { Chats } from "../src/chats.ts"
import { Refused } from "../src/commands.ts"
import { openPairing } from "../src/pairing.ts"
import { OutcomeUnknown } from "../src/runner-asks.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { parseBrowserView, type BrowserView } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app } from "./app.ts"

const page = { number: 3, text: "Page 3\n1 Shop" }

/** Ana's Fenir with its real tool, over a browser that answers as it is told. */
async function setup(t: TestContext, does: (act: Act) => Promise<Done> | Done = () => ({ done: "yes", page })) {
  const acts: Act[] = [], here: { platform: string | undefined } = { platform: "linux" }
  let tool!: Tool
  const a = await app(t, { tools: () => {
    // The server isn't there yet when its tools are asked for.
    const late = { open: (x) => a.server.space(x) } as Pick<Chats, "open"> as Chats
    return [tool = browserTool(late, { act: async (_, __, act) => { acts.push(act); return does(act) } }, { platform: () => here.platform }, { ask: async () => "withdrawn", allowed: () => undefined })]
  } })
  const ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  const use = async (input: object) => {
    await a.send(ana, chat, `use browser 1 ${JSON.stringify(input)}`)
    return a.answered(ana, chat)
  }
  const last = () => ({ ...a.db(ana).prepare("SELECT result, failed FROM parts WHERE call IS NOT NULL ORDER BY rowid DESC LIMIT 1").get() }) as { result: string; failed: number }
  return { a, ana, bot, chat, tool, acts, here, use, last, allow: (browser: boolean) => a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { browser }) }
}

test("what a model asks for is one action, or it hears how to ask", { tags: ["browser.use"] }, () => {
  assert.deepEqual(actOf({ do: "open", address: "https://a.test/", new_tab: true }), { do: "open", address: "https://a.test/", tab: "new" })
  assert.deepEqual(actOf({ do: "click", ref: "e1", page: "4", text: "", tab: null }), { do: "click", ref: "e1", page: 4 })
  assert.deepEqual(actOf({ do: "type", ref: "e1", text: "", page: 4 }), { do: "type", ref: "e1", text: "", page: 4 })
  assert.deepEqual(actOf({ do: "choose", ref: "e1", text: "Blue", page: 4 }), { do: "choose", ref: "e1", option: "Blue", page: 4 })
  for (const bad of [{}, { do: "run" }, { do: "open" }, { do: "click", page: 4 }, { do: "click", ref: ["e1"], page: 4 }, { do: "click", ref: "e1", page: 1.5 }, { do: "tab", tab: -1 }, { do: "type", ref: "e1", text: "x".repeat(10_001) }]) assert.throws(() => actOf(bad), Refused, JSON.stringify(bad).slice(0, 80))
})

describe("a bot with a browser", () => {
  test("nobody has it until it is turned on, and never where there is none", { tags: ["browser.box"] }, async (t) => {
    const { a, ana, bot, chat, here, acts, use, allow } = await setup(t), names = () => a.ai.asked.at(-1)!.tools.map((x) => x.name)
    assert.equal(bot.browser, false)
    await a.send(ana, chat, "say hello")
    await a.answered(ana, chat)
    assert.deepEqual(names(), [])
    assert.equal((await allow(true)).bot.browser, true)
    here.platform = undefined
    await use({ do: "read" })
    assert.deepEqual([names(), acts], [[], []])
    here.platform = "linux"
    await use({ do: "read" })
    assert.deepEqual([names(), acts], [["browser"], [{ do: "read", may: [] }]])
    await allow(false)
    await use({ do: "read" })
    assert.deepEqual([names(), acts.length], [[], 1])
  })

  test("it is refused when it is turned off while it answers", { tags: ["browser.box"] }, async (t) => {
    const s = await setup(t, async () => { await s.allow(false); return { done: "yes", page } })
    await s.allow(true)
    await s.a.send(s.ana, s.chat, `use browser 3 ${JSON.stringify({ do: "read" })}`)
    await s.a.answered(s.ana, s.chat)
    assert.equal(s.acts.length, 1)
    // One that the model asked for before that doesn't run either.
    await assert.rejects(async () => s.tool.run(s.a.server.access(s.ana.person, s.ana.space), s.chat, { do: "read" }, new AbortController().signal), Refused)
    assert.equal(s.acts.length, 1)
  })

  test("the model hears what came of it, and an unknown outcome as that", { tags: ["browser.use"] }, async (t) => {
    let next: Done | Error = { done: "yes", page }
    const { a, ana, chat, use, last, allow } = await setup(t, () => { if (next instanceof Error) throw next; return next })
    await allow(true)
    const did = (await use({ do: "open", address: "https://a.test/" })).did
    assert.deepEqual([did, last()], [[{ kind: "browsed" }], { result: page.text, failed: 0 }])
    next = { done: "no", why: "The page changed.", page }
    await use({ do: "click", ref: "e1", page: 2 })
    assert.deepEqual(last(), { result: `The page changed.\n\n${page.text}`, failed: 1 })
    next = new OutcomeUnknown()
    await use({ do: "click", ref: "e1", page: 3 })
    assert.match(last().result, /^It isn't known whether this happened/)
    // What a page says is from outside, so what the bot does next with memory asks first.
    assert.ok(a.db(ana).prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0").get(chat))
  })

  test("it can go on for longer than other tools", { tags: ["browser.use"] }, async (t) => {
    const { a, ana, chat, acts, allow } = await setup(t)
    await allow(true)
    await a.send(ana, chat, `use browser 40 ${JSON.stringify({ do: "read" })}`)
    assert.equal((await a.answered(ana, chat)).did?.length, 1)
    assert.equal(acts.length, 30)
  })
})

test("Fenir's own computer has a browser for the owner alone, until everyone else is contained", { tags: ["browser.box"] }, async (t) => {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), ben = a.person("Ben", "member"), cleo = a.person("Cleo", "guest")
  const tools = async (d: typeof ana) => {
    await a.ok(d, "PATCH", `/v1/bots/${(await a.bots(d))[0]!.id}`, { browser: true })
    const chat = await a.chat(d)
    await a.send(d, chat, "say hello")
    await a.answered(d, chat)
    return a.ai.asked.at(-1)!.tools.some((x) => x.name === "browser")
  }
  assert.equal(await tools(ana), false, "there is no runner yet")
  openPairing(a.server).local(ana.person, "here", "linux")
  assert.deepEqual([await tools(ana), await tools(ben), await tools(cleo)], [true, false, false])
})

/** Ana's Fenir as it is, with a runner whose browser is signed in to the bank. */
async function signedIn(t: TestContext) {
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), acts: Act[] = []
  a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
  const asks = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what: any) => {
    if (what.do === "kept") return []
    acts.push(what.act)
    return what.act.do === "click" && !what.act.may.includes("bank.test") ? { done: "no", why: "Signed in.", site: "bank.test" } : { done: "yes", page }
  } } })
  t.after(() => asks.close())
  const bot = (await a.bots(ana))[0]!, chat = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { browser: true })
  const card = async (of = chat) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).findLast((d) => d.kind === "approval")
  const click = async (of = chat) => { await a.send(ana, of, `use browser 1 ${JSON.stringify({ do: "click", ref: "e1", page: 3 })}`) }
  const asked = async (of = chat) => { await click(of); await until("the question", async () => (await card(of))?.answer === "open"); return (await card(of))! }
  const say = (id: string, answer: string) => a.ok(ana, "POST", `/v1/approvals/${id}`, { answer })
  const result = () => a.db(ana).prepare("SELECT result FROM parts WHERE name = 'browser' ORDER BY rowid DESC LIMIT 1").get()!.result as string
  const waits = () => a.db(ana).prepare("SELECT why FROM notices").all().length
  return { a, ana, bot, chat, acts, card, click, asked, say, result, waits }
}

describe("a bot on a site where its browser is signed in", { tags: ["browser.ask"] }, () => {
  test("it waits for a yes, which counts for this chat, and no model is asked again meanwhile", async (t) => {
    const { a, ana, bot, chat, acts, card, click, asked, say, result, waits } = await signedIn(t), q = await asked()
    assert.deepEqual({ ...q, id: "" }, { kind: "approval", id: "", of: "site", value: "bank.test", title: `${bot.name} wants to click and type on bank.test, where its browser is signed in.`, may: ["chat", "always"], answer: "open" })
    assert.deepEqual([a.ai.asked.length, acts.length, waits()], [1, 1, 1])
    assert.equal((await say(q.id, "once")).approval.answer, "open", "that kind of yes wasn't offered")
    const n = async () => (await a.bots(ana)).find((b) => b.id === bot.id)!.n, before = await n()
    assert.equal((await say(q.id, "chat")).approval.answer, "chat")
    assert.ok(await n() > before, "every app hears that there is something new about the bot")
    assert.deepEqual((await a.ok(ana, "GET", `/v1/bots/${bot.id}/allowed`)).allowed.map((x: { value: string; chat: boolean }) => [x.value, x.chat]), [["bank.test", true]])
    await a.answered(ana, chat)
    assert.deepEqual([result(), acts.map((x) => x.may), (await say(q.id, "declined")).approval.answer], [page.text, [[], ["bank.test"]], "chat"])
    await click()
    await a.answered(ana, chat)
    assert.equal(acts.length, 4, "not asked again here")
    const other = await a.chat(ana, bot.id)
    await say((await asked(other)).id, "declined")
    await a.answered(ana, other)
    assert.match(result(), /said no/)
    assert.equal((await card(other))!.answer, "declined")
  })

  test("the message that it came from, sent again, leaves the question open", async (t) => {
    const { a, ana, chat, card, asked, say } = await signedIn(t), q = await asked(), m = (await a.messages(ana, chat)).findLast((x) => x.from === "person")!
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: m.id, text: m.text })
    assert.equal((await card())!.answer, "open")
    await say(q.id, "declined")
    await a.answered(ana, chat)
  })

  test("a yes doesn't outlast the switch", async (t) => {
    const { a, ana, bot, chat, acts, asked, say, result } = await signedIn(t), q = await asked()
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { browser: false })
    await say(q.id, "chat")
    await a.answered(ana, chat)
    assert.equal(acts.length, 1)
    assert.match(result(), /may not use a browser/)
  })

  test("what was allowed for one page is asked again if it is taken back while the next question waits", async (t) => {
    const { a, ana } = await setup(t), allowed = new Set<string>(), sent: (string[] | undefined)[] = [], questions: string[] = []
    const asks = async (_: unknown, __: unknown, ___: unknown, q: { value: string }) => { questions.push(q.value); if (questions.length === 2) allowed.delete("a.test"); allowed.add(q.value); return "chat" as const }
    const chats = { open: () => ({ prepare: () => ({ get: () => ({ browser: 1, id: "m" }) }) }), bot: () => ({ name: "Nova" }), get: () => ({ bot: "b" }) } as never
    const tool = browserTool(chats, { act: async (_, __, act) => { sent.push(act.may); const site = ["a.test", "b.test"].find((s) => !act.may!.includes(s)); return site ? { done: "no", site } : { done: "yes", page } } }, { platform: () => "linux" }, { ask: asks as never, allowed: (_, __, ___, value) => allowed.has(value) ? "chat" : undefined })
    await tool.run(a.server.access(ana.person, ana.space), "c", { do: "click", ref: "e1", page: 3 }, new AbortController().signal)
    assert.deepEqual([questions, sent], [["a.test", "b.test", "a.test"], [[], ["a.test"], ["b.test"], ["a.test", "b.test"]]])
  })

  test("always counts everywhere, until it is taken back", async (t) => {
    const { a, ana, bot, chat, card, click, asked, say, result } = await signedIn(t), at = `/v1/bots/${bot.id}/allowed`, other = await a.chat(ana, bot.id)
    await asked(other)
    await say((await asked()).id, "always")
    await a.answered(ana, chat)
    await a.answered(ana, other)
    assert.equal((await card(other))!.answer, "always", "the same question in another chat has its answer too")
    await click(other)
    await a.answered(ana, other)
    assert.equal(result(), page.text)
    assert.deepEqual((await a.ok(ana, "GET", at)).allowed.map((x: { value: string }) => x.value), ["bank.test"])
    await a.ok(ana, "DELETE", at, { of: "site", value: "bank.test" })
    assert.deepEqual((await a.ok(ana, "GET", at)).allowed, [])
    await say((await asked(other)).id, "declined")
    await a.answered(ana, other)
  })

  test("a message, a stop and a restart take the question back, and nothing is done", async (t) => {
    const { a, ana, chat, acts, card, asked, say, result, waits } = await signedIn(t), q = await asked()
    await a.send(ana, chat, "say yes, do it")
    await until("the end of the question", async () => (await card())!.answer === "withdrawn")
    await a.answered(ana, chat)
    assert.match(result(), /didn't answer/)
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
    assert.ok(!acts.some((x) => x.may?.length), "nothing was allowed")
    assert.ok(waits() <= 1)
  })
})

test("a person watches, two pictures ahead at most, takes over and does things in order", { tags: ["browser.takeover"] }, async (t) => {
  const a = await app(t, { lookEveryMs: 50 }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), heard: any[] = [], chat = await a.chat(ana), at = `/v1/chats/${chat}/browser`
  a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
  let sent = 0
  const asks = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what: any, { signal, part }) => {
    if (what.do === "kept") return []
    if (what.do !== "watch") { heard.push(what.do === "input" ? what.input : what.do); return what.do !== "input" || what.input.do !== "back" }
    for (; !signal.aborted; sent++) await part({ jpeg: Buffer.from([0xff, 0xd8, sent]).toString("base64"), width: 1280, height: 800, address: "http://shop.test/", title: "Shop", tab: 1, tabs: 1, turn: "bot" })
  } } })
  t.after(() => asks.close())
  const cut = new AbortController(), got: BrowserView[] = [], res = await fetch(a.base + at, { headers: { authorization: `Bearer ${ana.secret}` }, signal: cut.signal })
  const reading = (async () => { let rest = ""; for await (const x of res.body!.pipeThrough(new TextDecoderStream())) { const all = (rest + x).split("\n\n"); rest = all.pop()!; for (const e of all) if (e.startsWith("data: ")) got.push(parseBrowserView(JSON.parse(e.slice(6)))) } })().catch(() => {})
  await until("two pictures", () => got.length === 3)
  await new Promise((r) => setTimeout(r, 200))
  assert.deepEqual([got.length, sent], [3, 1], "nothing more until one was drawn")
  const { view } = got[0] as { view: string }
  await a.ok(ana, "POST", `${at}/seen`, { view, n: 2 })
  await until("two more", () => got.length === 5)
  assert.equal((await a.call(ben, "POST", `/v1/chats/${await a.chat(ben)}/browser/seen`, { view, n: 99 })).status, 404)
  await a.ok(ana, "PUT", `${at}/turn`, { turn: "person" })
  assert.deepEqual(await a.ok(ana, "POST", `${at}/input`, { inputs: [{ do: "down", x: 1, y: 2 }, { do: "text", text: "hi" }, { do: "back" }, { do: "key", key: "Enter" }] }), { done: false })
  assert.deepEqual(heard, ["takeOver", { do: "down", x: 1, y: 2 }, { do: "text", text: "hi" }, { do: "back" }])
  for (const bad of [{ do: "down", x: -1, y: 0 }, { do: "run" }, { do: "text", text: "x".repeat(10_001) }]) assert.equal((await a.call(ana, "POST", `${at}/input`, { inputs: [bad] })).status, 400)
  // Signing out ends it.
  a.people.end(ana.person, ana.session)
  await reading
  const now = sent
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(sent, now)
})
