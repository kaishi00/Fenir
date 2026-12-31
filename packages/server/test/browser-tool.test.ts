// The browser as a bot gets it: who has the tool, what is refused, and what the model hears.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import type { Act, Done } from "@fenir/browser"
import { actOf, browserTool } from "../src/browser-tool.ts"
import type { Tool } from "../src/answers.ts"
import type { Chats } from "../src/chats.ts"
import { Refused } from "../src/commands.ts"
import { askedByPerson } from "../src/outside.ts"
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
    return [tool = browserTool(late, { act: async (_, __, act) => { acts.push(act); return does(act) } }, { platform: () => here.platform })]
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
    assert.deepEqual([names(), acts], [["browser"], [{ do: "read" }]])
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

  test("it goes on as long as pages change, and hears it when the same click changes nothing", { tags: ["browser.use", "work.loops"] }, async (t) => {
    const { a, ana, chat, acts, allow } = await setup(t)
    await allow(true)
    await a.send(ana, chat, `use browser 40 ${JSON.stringify({ do: "read" })}`)
    assert.equal((await a.answered(ana, chat)).did?.length, 1)
    assert.equal(acts.length, 40)
    // Each look at a page has another number, which says nothing new.
    let nr = 40
    for (let i = 0; i < 5; i++) a.ai.next.push({ name: "browser", input: { do: "click", page: ++nr, ref: "e1" } })
    acts.length = 0
    await a.send(ana, chat, "say Click it")
    await a.answered(ana, chat)
    assert.equal(acts.length, 3)
  })

  test("what nobody knows the outcome of isn't done again before it looked", { tags: ["browser.use", "work.loops"] }, async (t) => {
    const { a, acts, use, allow } = await setup(t, (act) => (act.do === "click" ? { done: "unknown", why: "It isn't known whether this took effect." } : { done: "yes", page }))
    await allow(true)
    const click = { name: "browser", input: { do: "click", page: 3, ref: "e1" } }
    a.ai.next.push(click, { name: "browser", input: { ...click.input, page: 4, text: "x", tab: 1 } }, { name: "browser", input: { do: "read" } }, click)
    await use({ do: "read" })
    assert.deepEqual(acts.map((x) => x.do).slice(-3), ["click", "read", "click"])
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

describe("a bot that stopped because the person had its browser", { tags: ["browser.takeover"] }, () => {
  /** Ana's Fenir, with a computer whose browser the person has from the start. */
  async function taken(t: TestContext) {
    const a = await app(t, { memory: true, tasks: true }), ana = a.person("Ana", "owner"), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), chat = await a.chat(ana), did: string[] = []
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    let turn = "person"
    const line = { lost: false }
    const asks = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what: any, { part }) => {
      if (what.do === "kept") return []
      if (what.do === "watch") return void await part({ width: 1280, height: 800, address: "http://shop.test/", title: "Shop", tab: 1, tabs: 1, turn })
      did.push(what.do === "act" ? `${what.act.do} ${turn}` : what.do)
      if (what.do === "takeOver" || what.do === "handBack") { turn = what.do === "handBack" ? "bot" : "person"; if (line.lost) throw new Error("Its answer is lost"); return true }
      return turn === "bot" ? { done: "yes", page } : { done: "no", why: "This was not done. They still have it.", waits: true }
    } } })
    t.after(() => asks.close())
    await a.ok(ana, "PATCH", `/v1/bots/${(await a.bots(ana))[0]!.id}`, { browser: true })
    const give = (to: "bot" | "person" = "bot", of = chat) => a.ok(ana, "PUT", `/v1/chats/${of}/browser/turn`, { turn: to })
    const said = async (of = chat) => (await a.messages(ana, of)).map((m) => (m.from === "fenir" ? `fenir ${m.card?.kind}` : m.from === "model" ? `model ${m.state}` : "person"))
    const click = `use browser 1 ${JSON.stringify({ do: "click", ref: "e1", page: 2 })}`
    return { a, ana, chat, did, line, give, said, click }
  }

  test("goes on once it is given back, from a fresh look, and what waited is never done", async (t) => {
    const { a, ana, chat, did, give, said, click } = await taken(t)
    await a.send(ana, chat, click)
    const first = await a.answered(ana, chat)
    assert.match(first.text, /go on by yourself/)
    a.ai.next.push({ name: "browser", input: { do: "read" } })
    await give()
    await until("it to go on", async () => (await said()).at(-1) === "model done" && (await said()).length === 4)
    assert.deepEqual(await said(), ["person", "model done", "fenir back", "model done"])
    assert.deepEqual(did, ["click person", "handBack", "read bot"])
    const heard = a.ai.asked.at(-2)!.messages.at(-1)! as { text: string }
    assert.match(heard.text, /^<from-fenir>\n[^]*given the browser back[^]*Read the page/)
    assert.match(heard.text, /just before that may have been[^]*check before you repeat/, "it may have been done before the person had the browser")
    // It is no word of the person's.
    assert.equal(askedByPerson(a.db(ana), chat, Number.MAX_SAFE_INTEGER), false)
    // Once.
    await give("person")
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.equal((await said()).length, 4)
  })

  test("goes on also after the person talked with it meanwhile", async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t)
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    await a.send(ana, chat, "say Take your time")
    await a.answered(ana, chat)
    await give()
    await until("it to go on", async () => (await said()).length === 6 && (await said()).at(-1) === "model done")
    assert.deepEqual((await said()).slice(-2), ["fenir back", "model done"])
  })

  test("goes on also after the person interrupted it, since they write on", { tags: ["chat.interrupt"] }, async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t)
    await a.send(ana, chat, `${click} // slow ${"word ".repeat(200)}`)
    await until("its words", async () => ((await a.messages(ana, chat)).at(-1) as { text: string }).text.includes("word"))
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say Shorter, please", zone: "UTC", how: "interrupt", answer: (await a.messages(ana, chat)).at(-1)!.id })
    await until("the new answer", async () => (await said()).at(-1) === "model done")
    await give()
    await until("it to go on", async () => (await said()).slice(-2).join() === "fenir back,model done")
  })

  test("stays stopped if the person stopped it, or turned its browser off", async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t)
    await a.send(ana, chat, `${click} // slow ${"word ".repeat(200)}`)
    await until("its words", async () => ((await a.messages(ana, chat)).at(-1) as { text: string }).text.includes("word"))
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(ana, chat)).at(-1)!.id })
    await until("the stop", async () => (await said()).at(-1) === "model stopped")
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(await said(), ["person", "model stopped"])
    await give("person")
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    await a.ok(ana, "PATCH", `/v1/bots/${(await a.bots(ana))[0]!.id}`, { browser: false })
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(await said()).includes("fenir back"))
  })

  test("what was stopped or turned off once stays so, whatever came after it", async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t), bot = (await a.bots(ana))[0]!.id
    await a.send(ana, chat, `${click} // slow ${"word ".repeat(200)}`)
    await until("its words", async () => ((await a.messages(ana, chat)).at(-1) as { text: string }).text.includes("word"))
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: (await a.messages(ana, chat)).at(-1)!.id })
    await until("the stop", async () => (await said()).at(-1) === "model stopped")
    await a.send(ana, chat, "say Something else")
    await a.answered(ana, chat)
    await give()
    await give("person")
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    for (const browser of [false, true]) await a.ok(ana, "PATCH", `/v1/bots/${bot}`, { browser })
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(await said()).includes("fenir back"))
  })

  test("goes on also when nobody heard that it was given back, once a picture says so", async (t) => {
    const { a, ana, chat, line, said, click } = await taken(t)
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    line.lost = true
    assert.notEqual((await a.call(ana, "PUT", `/v1/chats/${chat}/browser/turn`, { turn: "bot" })).status, 200)
    assert.ok(!(await said()).includes("fenir back"))
    await (await fetch(`${a.base}/v1/chats/${chat}/browser`, { headers: { authorization: `Bearer ${ana.secret}` } })).text()
    await until("it to go on", async () => (await said()).slice(-2).join() === "fenir back,model done")
  })

  test("what it did with the browser since then ends the waiting", async (t) => {
    const { a, ana, chat, line, give, said, click } = await taken(t)
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    line.lost = true
    await a.call(ana, "PUT", `/v1/chats/${chat}/browser/turn`, { turn: "bot" })
    line.lost = false
    await a.send(ana, chat, `use browser 1 ${JSON.stringify({ do: "read" })}`)
    await a.answered(ana, chat)
    await give("person")
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(await said()).includes("fenir back"))
  })

  test("a task that has ended meanwhile isn't opened again", async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t)
    const task = (await a.ok(ana, "POST", "/v1/tasks", { id: randomUUID(), from: chat, goal: `${click} // ask Give it back, please` })).chat.id as string, state = async () => (await a.ok(ana, "GET", `/v1/chats/${task}`)).chat.task.state as string
    await until("it to wait", async () => await state() === "waiting")
    await a.send(ana, task, "say I found another way")
    await until("its end", async () => await state() === "done")
    await give("bot", task)
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual([await state(), (await said(task)).includes("fenir back")], ["done", false])
  })

  test("a task goes on too, and one that was stopped doesn't", async (t) => {
    const { a, ana, chat, give, said, click } = await taken(t)
    const start = async () => (await a.ok(ana, "POST", "/v1/tasks", { id: randomUUID(), from: chat, goal: `${click} // ask Give it back, please` })).chat.id as string
    const state = async (task: string) => (await a.ok(ana, "GET", `/v1/chats/${task}`)).chat.task.state as string
    const one = await start()
    await until("it to wait", async () => await state(one) === "waiting")
    await give("bot", one)
    await until("it to go on", async () => (await said(one)).includes("fenir back") && await state(one) === "waiting")
    assert.deepEqual((await said(one)).slice(-2), ["fenir back", "model done"])
    await give("person", one)
    const two = await start()
    await until("the other to wait", async () => await state(two) === "waiting")
    await a.ok(ana, "POST", `/v1/tasks/${two}/stop`)
    await until("the stop", async () => await state(two) === "stopped")
    // Also once it goes on with something else.
    await a.send(ana, two, "ask What now?")
    await until("it to wait again", async () => await state(two) === "waiting")
    await give("bot", two)
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(await said(two)).includes("fenir back"))
  })
})
