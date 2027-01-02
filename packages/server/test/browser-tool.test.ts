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
import { madeIn } from "../src/kept/rows.ts"
import { openPairing } from "../src/pairing.ts"
import { OutcomeUnknown } from "../src/runner-asks.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { parseBrowserView, parseFile, type BrowserView, type Did } from "@fenir/protocol"
import { clip as media } from "../../../e2e/clips.ts"
import { until } from "../../runner/test/helpers.ts"
import { zipped } from "../src/zip.ts"
import { app, model } from "./app.ts"
import { unreadable } from "../src/long/store.ts"
import type { Model } from "@fenir/engine"

const no = () => assert.fail("no file here")
const page = { number: 3, text: "Page 3\n1 Shop" }

/** Ana's Fenir with its real tool, over a browser that answers as it is told. */
async function setup(t: TestContext, does: (act: Act) => Promise<Done> | Done = () => ({ done: "yes", page }), more: Model[] = []) {
  const acts: Act[] = [], here: { platform: string | undefined } = { platform: "linux" }
  let tool!: Tool
  const a = await app(t, { more, tools: () => {
    // The server isn't there yet when its tools are asked for.
    const late = { open: (x) => a.server.space(x), showsDid: () => {} } as Pick<Chats, "open" | "showsDid"> as Chats
    return [tool = browserTool(late, { act: async (_, __, act) => { acts.push(act); return does(act) }, take: no, give: no, hold: no, there: () => here.platform === "linux", takeOver: no, handBack: no }, no, no, { holds: () => {}, placeFor: async () => {} })]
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
  for (const bad of [{}, { do: "run" }, { do: "open" }, { do: "click", page: 4 }, { do: "click", ref: ["e1"], page: 4 }, { do: "click", ref: "e1", page: 1.5 }, { do: "tab", tab: -1 }, { do: "type", ref: "e1", text: "x".repeat(200_001) }]) assert.throws(() => actOf(bad), Refused, JSON.stringify(bad).slice(0, 80))
})

test("what each action doesn't read says nothing about what is asked for, also of one that isn't there", { tags: ["work.loops"] }, () => {
  const { aside } = browserTool({ showsDid: () => {} } as unknown as Chats, { act: no, take: no, give: no, hold: no, there: () => true, takeOver: no, handBack: no }, no, no, { holds: () => {}, placeFor: async () => {} })
  assert.deepEqual([aside!({ do: "click", ref: "e1", page: 2, why: "x" }), aside!({ do: "look", ref: "e1" }), aside!({ do: "constructor", ref: "e1" })], [["page", "why"], ["ref"], ["ref"]])
})

describe("a bot with a browser", () => {
  test("every bot has it where there is one, unless its person turned it off", { tags: ["browser.box"] }, async (t) => {
    const { a, ana, bot, chat, here, acts, use, allow } = await setup(t), names = () => a.ai.asked.at(-1)!.tools.map((x) => x.name)
    assert.equal(bot.browser, true)
    await a.send(ana, chat, "say hello")
    await a.answered(ana, chat)
    assert.deepEqual(names(), ["browser"])
    here.platform = undefined
    await use({ do: "read" })
    assert.deepEqual([names(), acts], [[], []])
    here.platform = "linux"
    await use({ do: "read" })
    assert.deepEqual([names(), acts], [["browser"], [{ do: "read" }]])
    assert.equal((await allow(false)).bot.browser, false)
    await use({ do: "read" })
    assert.deepEqual([names(), acts.length], [[], 1])
  })

  test("nobody has one on a computer that can't keep it apart", { tags: ["browser.box"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, { secret } = openPairing(a.server).local(ana.person, "here", "linux"), asked: string[] = []
    const runner = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what) => { asked.push((what as { do: string }).do); return "bubblewrap isn't installed." } } })
    t.after(() => runner.close())
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    const here = async () => (await a.ok(ana, "GET", `/v1/bots/${bot.id}/allowed`)).browser as boolean
    await until("the answer", async () => !await here())
    assert.deepEqual(asked, ["cannot"])
  })

  test("it is refused when it is turned off while it answers", { tags: ["browser.box"] }, async (t) => {
    const s = await setup(t, async () => { await s.allow(false); return { done: "yes", page } })
    await s.allow(true)
    await s.a.send(s.ana, s.chat, `use browser 3 ${JSON.stringify({ do: "read" })}`)
    await s.a.answered(s.ana, s.chat)
    assert.equal(s.acts.length, 1)
    // One that the model asked for before that doesn't run either.
    await assert.rejects(async () => s.tool.run(s.a.server.access(s.ana.person, s.ana.space), s.chat, { do: "read" }, new AbortController().signal, undefined, true), Refused)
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

  test("an answer that waits for a browser says so, until it has one", { tags: ["browser.turns"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), free = Promise.withResolvers<void>()
    const runner = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what, { part }) => {
      if ((what as { do: string }).do === "cannot") return null
      if ((what as { do: string }).do === "kept") return []
      await part({ waits: "turn" })
      await free.promise
      return { done: "yes", page }
    } } })
    t.after(() => runner.close())
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { browser: true })
    await a.send(ana, chat, `use browser 1 ${JSON.stringify({ do: "read" })}`)
    const did = async () => (await a.ok(ana, "GET", `/v1/chats/${chat}/messages`)).messages.at(-1).did
    await until("word of it", async () => (await did())?.length)
    assert.deepEqual(await did(), [{ kind: "browsed", queued: true }])
    free.resolve()
    assert.deepEqual((await a.answered(ana, chat)).did, [{ kind: "browsed" }])
  })

  test("what waits for its turn is never done once the browser is turned off, and someone else's still is", { tags: ["browser.turns"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), ben = a.person("Ben", "member"), pairing = openPairing(a.server), free = Promise.withResolvers<void>(), did: string[] = []
    const runners = (["local", "household"] as const).map((kind) => openAsks({ address: a.base, secret: pairing.local(ana.person, "here", "linux", kind).secret!, can: { browser: async (space, what, { part, signal }) => {
      const w = what as { do: string; act: { do: string } }
      if (w.do !== "act") return w.do === "kept" ? [] : null
      await part({ waits: "turn" })
      await Promise.race([free.promise, new Promise<void>((r) => { signal.addEventListener("abort", () => r(), { once: true }) })])
      if (signal.aborted) return { done: "no", why: "This was stopped." }
      did.push(`${space} ${w.act.do}`)
      return { done: "yes", page }
    } } }))
    t.after(async () => { free.resolve(); await Promise.all(runners.map((r) => r.close())) })
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    const [hers, his] = await Promise.all([ana, ben].map(async (who) => {
      const chat = await a.chat(who)
      await a.send(who, chat, `use browser 1 ${JSON.stringify({ do: "click", ref: "e1", page: 2 })}`)
      await until("that it waits for its turn", async () => ((await a.messages(who, chat)).at(-1) as { did?: Did[] }).did?.some((d) => d.kind === "browsed" && d.queued))
      return chat
    })) as [string, string]
    await a.ok(ana, "PATCH", `/v1/bots/${(await a.bots(ana))[0]!.id}`, { browser: false })
    await a.answered(ana, hers) // it holds nothing up, although no place came free
    assert.match((a.ai.asked.at(-1)!.messages.at(-1) as { text: string }).text, /may not use a browser/)
    free.resolve()
    await a.answered(ben, his)
    assert.deepEqual(did, [`${ben.space} click`])
  })

  test("one that was asked for a moment ago, and hasn't said yet that it waits, isn't done either", { tags: ["browser.turns"] }, async (t) => {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), bot = (await a.bots(ana))[0]!, chat = await a.chat(ana), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), asked = Promise.withResolvers<void>(), free = Promise.withResolvers<void>(), did: string[] = []
    const runner = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what, { signal }) => {
      const w = what as { do: string; act: { do: string } }
      if (w.do !== "act") return w.do === "kept" ? [] : null
      asked.resolve()
      await Promise.race([free.promise, new Promise<void>((r) => { signal.addEventListener("abort", () => r(), { once: true }) })])
      if (signal.aborted) return { done: "no", why: "This was stopped." }
      did.push(w.act.do)
      return { done: "yes", page }
    } } })
    t.after(() => { free.resolve(); return runner.close() })
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    await a.send(ana, chat, `use browser 1 ${JSON.stringify({ do: "click", ref: "e1", page: 2 })}`)
    await asked.promise
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { browser: false })
    await a.answered(ana, chat) // only what ended it can have, since no place came free
    free.resolve()
    assert.deepEqual(did, [])
    assert.match((a.ai.asked.at(-1)!.messages.at(-1) as { text: string }).text, /may not use a browser/)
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
    if (what.do === "cannot") return null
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
      if (what.do === "cannot") return null
      if (what.do === "kept") return []
      if (what.do === "watch") return void await part({ width: 1280, height: 800, address: "http://shop.test/", title: "Shop", tab: 1, tabs: 1, turn })
      did.push(what.do === "act" ? `${what.act.do} ${turn}` : what.do)
      if (what.do === "takeOver" || what.do === "handBack") { turn = what.do === "handBack" ? "bot" : "person"; if (line.lost) throw new Error("Its answer is lost"); return true }
      if (what.do === "turn") return turn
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

  test("what was given back in Fenir's app is only told, which takes it from nobody who has it again by then", async (t) => {
    const { a, ana, chat, did, give, said, click } = await taken(t), told = () => a.ok(ana, "PUT", `/v1/chats/${chat}/browser/turn`, { turn: "bot", given: true })
    await a.send(ana, chat, click)
    await a.answered(ana, chat)
    await give("person")
    did.length = 0
    assert.deepEqual(await told(), { turn: "person" })
    assert.deepEqual(did, ["turn"], "the person keeps it")
    assert.ok(!(await said()).includes("fenir back"))
    await give()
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

describe("files between a page and a chat", { tags: ["browser.files"] }, () => {
  /** Ana and Ben, whose computer's browser offers `files` once. `secrets`: what the bot must not read. */
  async function shop(t: TestContext, files: Record<string, Buffer>, secrets: string[] = []) {
    const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), chat = await a.chat(ana)
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    const there = new Map(Object.entries(files).map(([name, data], i) => [`d${i}`, { name, data }]))
    const asks = openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what: any, { part }) => {
      if (what.do === "cannot") return null
      if (what.do === "kept") return []
      if (what.do === "take") {
        const { data } = there.get(what.id)!
        for (let i = 0; i < data.length; i += 1 << 20) await part(data.subarray(i, i + (1 << 20)).toString("base64"))
        there.delete(what.id)
        return secrets
      }
      if (what.act?.do === "attach" && !what.act.file) return { done: "yes", site: "shop.test" }
      return { done: "yes", page, ...(there.size ? { files: [...there].map(([id, f]) => ({ id, name: f.name, size: f.data.length })) } : {}) }
    } } })
    t.after(() => asks.close())
    await a.ok(ana, "PATCH", `/v1/bots/${(await a.bots(ana))[0]!.id}`, { browser: true })
    const use = async (tool: string, input: object, of = chat) => {
      await a.send(ana, of, `use ${tool} 1 ${JSON.stringify(input)}`)
      const m = await a.answered(ana, of)
      return { text: m.text, made: (m.did ?? []).filter((d): d is Extract<Did, { kind: "made" }> => d.kind === "made") }
    }
    const get = (d: typeof ana, file: string) => fetch(`${a.base}/v1/files/${file}/content`, { headers: { authorization: `Bearer ${d.secret}` } })
    /** What a bot hears when it gives a page this file, without the person naming it, since that gives the bot the file itself. They say yes if they are asked. */
    const attach = async (text: string, of: string) => {
      a.ai.plans.set("Attach", [{ name: "browser", input: { do: "attach", ref: "e1", page: 3, text } }, "say There"])
      await a.send(ana, of, "follow Attach")
      const db = a.db(ana), asked = () => db.prepare("SELECT p.id FROM approvals p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.answer IS NULL").get(of)?.id as string | undefined
      const done = () => db.prepare("SELECT 1 FROM messages m WHERE chat = ? AND sender = 'model' AND state = 'done' AND created > (SELECT max(created) FROM messages WHERE chat = m.chat AND sender = 'person')").get(of) !== undefined
      await until("an answer or a question", () => done() || asked() !== undefined)
      const id = asked()
      if (id) await a.ok(ana, "POST", `/v1/approvals/${id}`, { answer: "chat" })
      await until("what came of it", done)
      return { asked: id !== undefined, text: a.ai.asked.flatMap((q) => q.messages).flatMap((m) => (m.from === "tool" && m.name === "browser" ? [m.text] : [])).at(-1)! }
    }
    return { a, ana, ben, chat, use, get, attach }
  }

  test("what a page offers is the person's file below the answer, and the bot reads it by its code", async (t) => {
    const large = Buffer.from(`Total: 42 euros\n${"More words. ".repeat(200_000)}`)
    const { ana, ben, a, use, get } = await shop(t, { "Rechnung März.txt": large }), m = await use("browser", { do: "click", ref: "e1", page: 3 })
    assert.deepEqual(m.made.map((f) => [f.name, f.size, f.source]), [["Rechnung März.txt", large.length, null]])
    const code = /f-[0-9a-f]{8}/.exec(m.text)![0], { file } = m.made[0]!
    assert.ok(large.equals(Buffer.from(await (await get(ana, file)).arrayBuffer())))
    assert.equal((await get(ben, file)).status, 404)
    assert.match((await use("read", { what: code, find: "euros" })).text, /Total: 42 euros/)
    assert.equal(parseFile((await a.ok(ana, "GET", `/v1/files/${file}`)).file).chats.length, 1)
    // It is no file that the bot wrote, so it doesn't write over it.
    assert.match((await use("make_file", { name: "x.md", content: "x", replaces: code })).text, /stays as it is/)
  })

  test("what the person typed on a site isn't read out of an archive from there either", { tags: ["browser.secrets", "file.archive"] }, async (t) => {
    const bytes = zipped([{ path: "a.txt", data: Buffer.from("Your code is tulip-4711, keep it.") }]), { a, ana, use } = await shop(t, { "all.zip": bytes }, ["tulip-4711"])
    const code = /f-[0-9a-f]{8}/.exec((await use("browser", { do: "click", ref: "e1", page: 3 })).text)![0], whole = (await use("read", { what: code, piece: 2 })).text
    assert.match(whole, /Your code is /)
    a.db(ana).prepare("DELETE FROM pieces WHERE at > 1").run() // so that it has to open the archive again
    for (const text of [whole, (await use("read", { what: `${code}/a.txt` })).text]) assert.doesNotMatch(text, /tulip/)
    assert.match((await use("read", { what: `${code}/a.txt` })).text, /typed something that you can't read/)
  })

  test("sound and video from a page come too, and one too large for a page is never asked about", { tags: ["browser.attach", "file.play"] }, async (t) => {
    const { a, ana, use, get } = await shop(t, { "song.mp3": media("voice.mp3"), "broken.mp4": media("clip.mp4").subarray(0, 60) }), m = await use("browser", { do: "click", ref: "e1", page: 3 })
    assert.deepEqual(m.made.map((f) => f.name), ["song.mp3", "broken.mp4"])
    for (const name of ["song.mp3", "broken.mp4"]) assert.match(m.text, new RegExp(`Downloaded: f-[0-9a-f]{8}, "${name}"`))
    assert.equal(parseFile((await a.ok(ana, "GET", `/v1/files/${m.made[0]!.file}`)).file).type, "audio/mpeg")
    for (const [i, bytes] of [media("voice.mp3"), media("clip.mp4").subarray(0, 60)].entries()) assert.ok(bytes.equals(Buffer.from(await (await get(ana, m.made[i]!.file)).arrayBuffer())))
    a.db(ana).prepare("UPDATE files SET size = 60000000 WHERE id = ?").run(m.made[0]!.file)
    assert.match((await use("read", { what: /f-[0-9a-f]{8}/.exec(m.text)![0] })).text, /sound recording, and you can't hear or watch it/)
    const said = await use("browser", { do: "attach", ref: "e1", page: 3, text: "song.mp3" })
    assert.match(said.text, /60 MB, and a page can get one of up to 25 MB/)
  })

  test("the bot never reads in a file what it must not read on a page, and its person gets the file as it is", { tags: ["browser.secrets"] }, async (t) => {
    const text = `Name,Code\nAna,walnut-42\n${"Bea,none\n".repeat(20_000)}Card,4242-4242-4242-4242\nLink,https://shop.test/?to=ana%40home.test&x=1\n`, { ana, use, get } = await shop(t, { "codes.csv": Buffer.from(text) }, ["walnut-42", "4242424242424242", "ana@home.test"])
    const m = await use("browser", { do: "read" }), code = /f-[0-9a-f]{8}/.exec(m.text)![0]
    for (const words of ["Ana", "Card", "Link"]) {
      const got = (await use("read", { what: code, words })).text
      assert.ok(got.includes(words))
      assert.match(got, /\[hidden\]/)
      assert.doesNotMatch(got, /walnut-42|4242|home\.test/)
    }
    assert.equal(await (await get(ana, m.made[0]!.file)).text(), text)
  })

  test("kinds that Fenir can't read are kept all the same, and the bot hears that it can't", async (t) => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), { a, chat, use, get, ana } = await shop(t, { "setup.exe": Buffer.from("MZ\0\0program"), "map.png": png, "scan.pdf": Buffer.from("%PDF-1.4 broken") })
    const m = await use("browser", { do: "read" })
    assert.deepEqual(m.made.map((f) => f.name), ["setup.exe", "map.png", "scan.pdf"])
    assert.match(m.text, /"setup\.exe".*can't read/)
    assert.match(m.text, /"map\.png".*picture/)
    for (const f of m.made) assert.equal((await get(ana, f.file)).status, 200)
    const code = /(f-[0-9a-f]{8}), "setup/.exec(m.text)![1]
    assert.match((await use("read", { what: code })).text, /can't read/)
    // Each is a file of its own, also where a chat's or a task's are listed, and one that is deleted takes neither the others nor the answer along.
    const db = a.server.space(a.server.access(ana.person, ana.space)), listed = () => madeIn(db, chat).map((f) => f.name)
    assert.deepEqual(listed(), ["setup.exe", "map.png", "scan.pdf"])
    await a.ok(ana, "DELETE", `/v1/files/${m.made[0]!.file}`)
    assert.deepEqual(listed(), ["map.png", "scan.pdf"])
    const [, answer] = await a.messages(ana, chat)
    assert.equal(answer!.text, m.text)
    // It stays one that a page gave, and what the bot wrote after it in the same answer isn't taken for it.
    const did = (answer as { did: Did[] }).did.filter((d) => d.kind === "made")
    assert.deepEqual(did.map((d) => [d.name, d.source]), [[null, null], ["map.png", null], ["scan.pdf", null]])
    db.prepare("INSERT INTO parts (message, nr, text, call, name, input) VALUES (?, 99, '', 'late', 'make_file', ?)").run(answer!.id, JSON.stringify({ name: "x.md", content: "My words" }))
    await a.ok(ana, "DELETE", `/v1/files/${m.made[1]!.file}`)
    assert.match(String(db.prepare("SELECT input FROM parts WHERE nr = 99").get()!.input), /My words/)
  })

  test("what another bot got for a task comes to the chat that handed it over, also what nobody can read", { tags: ["bot.hand-over", "browser.attach"] }, async (t) => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), { a, chat, attach, ana } = await shop(t, { "map.png": png }), own = (await a.bots(ana))[0]!
    const { bot: nova } = await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { browser: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "browser" })
    a.ai.next.push({ name: "start_task", input: { title: "Map", goal: 'use browser 1 {"do":"read"} // say Here it is', bot: "Nova" } })
    await a.send(ana, chat, "Hand it over")
    await until("its end", async () => (await a.ok(ana, "GET", "/v1/tasks")).tasks[0]?.task.ended)
    assert.match((await attach("map.png", chat)).text, /Page 3/)
    assert.match((await attach("map.png", await a.chat(ana))).text, /You have no file/, "no other chat of that bot has it")
  })

  test("a picture goes with the work that names its code, and only with that", { tags: ["bot.hand-over", "browser.attach"] }, async (t) => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), { a, chat, use, attach, ana } = await shop(t, { "map.png": png }), own = (await a.bots(ana))[0]!, { file } = (await use("browser", { do: "read" })).made[0]!, code = `f-${file.slice(0, 8)}`
    const { bot: nova } = await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { browser: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "browser" })
    const hand = async (title: string, says: string) => {
      a.ai.next.push({ name: "start_task", input: { title, goal: `say Done ${says}`, bot: "Nova" } })
      await a.send(ana, chat, "Hand it over")
      let task: any
      await until("its end", async () => (task = (await a.ok(ana, "GET", "/v1/tasks")).tasks.find((c: any) => c.title === title))?.task.ended)
      return task.id as string
    }
    const named = await hand("With it", `with ${code}`), not = await hand("Without", "without it")
    assert.match((await attach(code, named)).text, /Page 3/)
    assert.match((await attach(code, not)).text, /You have no file/)
    assert.deepEqual([unreadable(a.db(ana), chat, code), unreadable(a.db(ana), not, code)], [undefined, code], "a task can name it to others")
  })

  test("a picture that the person sent goes with the work, also to those that help with it", { tags: ["bot.hand-over", "browser.attach"] }, async (t) => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), { a, chat, use, attach, ana } = await shop(t, { "map.png": png }), own = (await a.bots(ana))[0]!, { file } = (await use("browser", { do: "read" })).made[0]!, code = `f-${file.slice(0, 8)}`
    const { bot: nova } = await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { browser: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "browser" })
    a.ai.next.push({ name: "start_task", input: { title: "Map", goal: 'use start_helper 1 {"title":"Helps","goal":"say Here"} // say Done', bot: "Nova" } })
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "Hand it over", files: [file] })
    const db = a.db(ana), find = (title: string) => db.prepare("SELECT c.id FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.title = ? AND t.ended IS NOT NULL").get(title)?.id as string | undefined
    await until("both to end", () => find("Map") && find("Helps"))
    for (const title of ["Map", "Helps"]) {
      const { asked, text } = await attach(code, find(title)!)
      assert.match(text, /Page 3/, title)
      assert.equal(asked, false, "the person sent it for this work")
    }
  })

  test("what the person sends later goes along when their bot passes that on, and to those that help from then on", { tags: ["bot.hand-over", "browser.attach", "task.steer"] }, async (t) => {
    const { a, chat, use, attach, ana } = await shop(t, { "map.png": Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), "list.txt": Buffer.from("Milk and honey") }), own = (await a.bots(ana))[0]!, made = (await use("browser", { do: "read" })).made, db = a.db(ana)
    const { bot: nova } = await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model })
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { browser: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "browser" })
    a.ai.next.push({ name: "start_task", input: { title: "Map", goal: "say Done", bot: "Nova" } })
    await a.send(ana, chat, "Hand it over")
    const ended = (title: string) => db.prepare("SELECT c.id FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.title = ? AND t.ended IS NOT NULL").get(title)?.id as string | undefined
    await until("its end", () => ended("Map"))
    const task = ended("Map")!, code = `t-${task.slice(0, 8)}`
    for (const [given, says] of [[undefined, "say Mine"], ["say Theirs", "With these"]] as const) {
      a.ai.next.push({ name: "tasks", input: { code, do: "tell", ...(given ? { text: given } : {}) } })
      await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: says, files: made.map((m) => m.file) })
      await until("what came of it", async () => (await a.messages(ana, task)).some((m) => m.from === "model" && m.text === (given ? "Theirs" : "Mine")) && ended("Map"))
      const last = a.ai.notes[a.ai.asked.findLastIndex((r) => r.system.startsWith("You are Nova"))]!.join("\n")
      assert.match(last, /map\.png/)
      assert.match(last, /Milk and honey/)
    }
    // The person sent it for this work, so nobody has to ask them whether a page may have it.
    const unasked = async (of: string) => { const { asked, text } = await attach("map.png", of); assert.equal(asked, false); return text }
    assert.match(await unasked(task), /Page 3/)
    await a.send(ana, task, 'use start_helper 1 {"title":"Helps","goal":"say Here"} // say Done')
    await until("the helper's end", () => ended("Helps"))
    assert.match(await unasked(ended("Helps")!), /Page 3/)
  })

  test("a file that both bots have a text of goes by either code", { tags: ["bot.hand-over", "browser.attach"] }, async (t) => {
    const { a, chat, use, ana } = await shop(t, { "list.txt": Buffer.from("Milk") }), own = (await a.bots(ana))[0]!, db = a.db(ana), { file } = (await use("browser", { do: "read" })).made[0]!
    const { bot: nova } = await a.ok(ana, "POST", "/v1/bots", { id: randomUUID(), name: "Nova", model }), [hers, first] = [randomUUID(), randomUUID()]
    await a.ok(ana, "PATCH", `/v1/bots/${nova.id}`, { browser: true })
    await a.ok(ana, "POST", "/v1/handing", { giver: own.id, doer: nova.id, of: "browser" })
    db.prepare("DELETE FROM long WHERE file = ?").run(file)
    for (const [id, bot] of [[first, own.id], [hers, nova.id]]) db.prepare("INSERT INTO long (id, kind, bot, file, name, created, whole, tokens) VALUES (?, 'file', ?, ?, 'list.txt', 1, 1, 1)").run(id!, bot!, file)
    for (const [n, id] of [first, hers].entries()) {
      a.ai.next.push({ name: "start_task", input: { title: `List ${n}`, goal: `use browser 1 {"do":"attach","ref":"e1","page":3,"text":"f-${id.slice(0, 8)}"} // say Done with f-${first.slice(0, 8)}`, bot: "Nova" } })
      await a.send(ana, chat, "Hand list.txt over")
      await until("its end", async () => (await a.ok(ana, "GET", "/v1/tasks")).tasks.find((c: any) => c.title === `List ${n}`)?.task.ended)
    }
    assert.doesNotMatch(JSON.stringify(a.ai.asked.map((r) => r.messages)), /You have no file/)
  })

  test("a picture from a page that has no copy for models isn't said to be seen", async (t) => {
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), { a, chat, use, ana } = await shop(t, { "map.png": png }), m = await use("browser", { do: "read" })
    await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: "say What is on it?", files: [m.made[0]!.file] })
    await a.answered(ana, chat)
    assert.match(a.ai.notes.at(-1)!.join(), /"map\.png": a picture that you can't see/)
  })
})

describe("pictures of a page", { tags: ["browser.look"] }, () => {
  const picture = (n: number) => ({ jpeg: `/9j/${"A".repeat(20)}${String(n).padStart(4, "0")}`, width: 1280, height: 800 })
  async function seeing(t: TestContext) {
    let n = 0
    const s = await setup(t, (act) => ({ done: "yes", page, ...(act.do === "look" ? { picture: picture(++n) } : {}) }), [{ id: "seeing", name: "Seeing", sees: true, efforts: [] }, { id: "blind", name: "Blind", sees: false, efforts: [] }])
    await s.allow(true)
    const as = (model: string) => s.a.ok(s.ana, "PATCH", `/v1/chats/${s.chat}`, { model: { account: "stand-in", model } })
    const does = () => (s.a.ai.asked.at(-1)!.tools[0]!.input as { properties: { do: { enum: string[] } } }).properties.do.enum
    /** The numbers of those in the last request, all of them with what the tool said. */
    const sent = () => s.a.ai.pictures.at(-1)!.map((p) => { const [at, type, data] = p.split(" "); assert.deepEqual([s.a.ai.asked.at(-1)!.messages[Number(at)]!.from, type], ["tool", "image/jpeg"]); return Number(data!.slice(-4)) })
    return { ...s, as, does, sent }
  }

  test("one goes to a model that can see with what the tool says, for that answer only, and nothing of it is saved", async (t) => {
    const s = await seeing(t)
    await s.as("seeing")
    await s.use({ do: "look" })
    assert.deepEqual([s.does().includes("look"), s.sent()], [true, [1]])
    assert.match(s.last().result, /The picture shows/)
    await s.a.send(s.ana, s.chat, "say hello")
    await s.a.answered(s.ana, s.chat)
    assert.deepEqual(s.sent(), [])
    // The Tokens page counts it with the pictures, and what came with it with the tools.
    const parts = s.a.db(s.ana).prepare("SELECT raw, parts FROM requests ORDER BY rowid").all().map((r) => ({ raw: r.raw, of: JSON.parse(r.parts as string) as Record<string, number> }))
    assert.deepEqual(parts.map(({ of }) => (of.files ?? 0) > 0), [false, true, false])
    for (const { raw, of } of parts) assert.equal(Object.values(of).reduce((x, n) => x + n, 0), raw)
    assert.ok(!JSON.stringify(s.a.db(s.ana).prepare("SELECT * FROM parts").all()).includes(picture(1).jpeg))
  })

  test("a model that can't see, or of which nobody knows it, isn't offered any and gets none", async (t) => {
    const s = await seeing(t)
    for (const model of ["blind", "stand-in"]) {
      await s.as(model)
      await s.use({ do: "look" })
      assert.deepEqual([s.does().includes("look"), s.sent(), s.acts, s.last().failed], [false, [], [], 1])
      assert.match(s.last().result, /can't see pictures/)
    }
  })

  test("none stays once something was forgotten during the answer", { tags: ["browser.look"] }, async (t) => {
    let n = 0
    const s = await setup(t, () => {
      if (++n === 1) return { done: "yes", page, picture: picture(1) }
      if (n === 2) { const db = s.a.db(s.ana); db.exec("DELETE FROM parts"); db.exec("UPDATE bots SET forgot = forgot + 1") } // as forgetting does
      return { done: "yes", page }
    }, [{ id: "seeing", name: "Seeing", sees: true, efforts: [] }])
    await s.allow(true)
    await s.a.ok(s.ana, "PATCH", `/v1/chats/${s.chat}`, { model: { account: "stand-in", model: "seeing" } })
    await s.a.send(s.ana, s.chat, `use browser 3 ${JSON.stringify({ do: "look" })}`)
    await s.a.answered(s.ana, s.chat)
    assert.ok(n > 2)
    assert.deepEqual(s.a.ai.pictures.at(-1), [])
  })

  test("of many in one answer only the newest go along", async (t) => {
    const s = await seeing(t)
    await s.as("seeing")
    await s.a.send(s.ana, s.chat, `use browser 12 ${JSON.stringify({ do: "look" })}`)
    await s.a.answered(s.ana, s.chat)
    assert.deepEqual(s.sent(), [7, 8, 9, 10, 11, 12])
  })
})

describe("a bot that needs its person", { tags: ["browser.waits"] }, () => {
  /** A computer whose browser waits for the person like the real one. */
  async function waiting(t: TestContext) {
    const a = await app(t, { memory: true, tasks: true }), ana = a.person("Ana", "owner"), { secret } = openPairing(a.server).local(ana.person, "here", "linux"), chat = await a.chat(ana), did: string[] = []
    a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
    let turn = "person", back = Promise.withResolvers<void>()
    const line = { stuck: false, lost: false }
    const connect = () => openAsks({ address: a.base, secret: secret!, can: { browser: async (_, what: any, { part, signal }) => {
      if (what.do === "cannot") return null
      if (what.do === "kept") return []
      if (line.lost && what.do === "handBack") throw new Error("It is away")
      if (line.stuck && what.do === "act") await new Promise(() => {})
      did.push(what.do === "act" ? `${what.act.do} ${turn}` : what.do)
      if (what.do === "takeOver") { turn = "person"; back = Promise.withResolvers(); return true }
      if (what.do === "handBack") { turn = "bot"; back.resolve(); return true }
      if (turn === "bot") return { done: "yes", page }
      await part({ waits: "person" })
      await Promise.race([back.promise, new Promise<void>((r) => { signal.addEventListener("abort", () => r(), { once: true }) })])
      if (turn === "person") return { done: "no", waits: true, why: "This was not done. They still have it." }
      await part({ waits: null })
      return { done: "no", why: "This was not done. They have given it back.", page }
    } } })
    let asks = connect()
    t.after(() => asks.close())
    await a.ok(ana, "PATCH", `/v1/bots/${(await a.bots(ana))[0]!.id}`, { browser: true })
    const at = (of: string) => `/v1/chats/${of}/browser`, give = (of = chat) => a.ok(ana, "PUT", `${at(of)}/turn`, { turn: "bot" }), without = (of = chat) => a.ok(ana, "POST", `${at(of)}/without`, {})
    const last = async (of = chat) => (await a.messages(ana, of)).at(-1)! as { state: string; text: string; did?: Did[] }, state = async (of: string) => { const { state, why } = (await a.ok(ana, "GET", `/v1/chats/${of}`)).chat.task; return why ? `${state} ${why}` : state as string }
    const heard = () => a.ai.asked.at(-1)!.messages.at(-1) as { text: string }
    const task = async (goal: string) => (await a.ok(ana, "POST", "/v1/tasks", { id: randomUUID(), from: chat, goal })).chat.id as string
    const question = async (of = chat) => { let d: Did | undefined; await until("the question", async () => (d = (await last(of)).did?.find((x) => x.kind === "approval" && x.answer === "open"))); return d as Extract<Did, { kind: "approval" }> }
    return { a, ana, chat, did, line, give, without, last, state, heard, task, question, again: async () => { await asks.close(); return () => { asks = connect() } } }
  }
  const click = `use browser 1 ${JSON.stringify({ do: "click", ref: "e1", page: 2 })}`, asks = `use browser 1 ${JSON.stringify({ do: "ask", text: "Sign in to the shop" })}`, read = `use browser 1 ${JSON.stringify({ do: "read" })}`, goes = `use browser 1 ${JSON.stringify({ do: "open", address: "https://shop.example/out" })}`

  test("waits in the same answer, and goes on in it once the browser is given back", async (t) => {
    const { a, ana, chat, did, give, last, heard } = await waiting(t)
    await a.send(ana, chat, click)
    await until("that it waits", async () => (await last()).did?.length)
    assert.deepEqual((await last()).did, [{ kind: "browsed", yours: true }])
    const doing = async () => (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.doing
    assert.equal(await doing(), "asks", "it is with what needs the person")
    await give()
    assert.deepEqual((await a.answered(ana, chat)).did, [{ kind: "browsed" }])
    assert.match(heard().text, /given it back/)
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.equal((await a.messages(ana, chat)).length, 2, "nothing is said twice")
    assert.deepEqual(did.slice(0, 2), ["click person", "handBack"])
  })

  test("as a task it leaves its place to another, and takes one again after that", { tags: ["task.run"] }, async (t) => {
    const { a, ana, give, state, task } = await waiting(t)
    a.db(ana).prepare("INSERT INTO tasks_at_once (n, one, together) VALUES (1, 0, 0)").run()
    const first = await task(`${click} // say Bought`)
    await until("it to wait", async () => await state(first) === "waiting browser")
    const second = await task("say Two")
    await until("the other", async () => await state(second) !== "queued" && await state(second) !== "running")
    assert.equal(await state(first), "waiting browser")
    await give(first)
    await until("its end", async () => !/waiting|queued|running/.test(await state(first)))
  })

  for (const [needs, words, was] of [["whose browser they have", click, "waiting browser"], ["that asked them for something there", asks, "waiting approval"]] as const) test(`as a task ${needs} it waits on after a restart, until they give it back`, { tags: ["task.run"] }, async (t) => {
    const { a, did, give, state, task, question, again } = await waiting(t), one = await task(`${words} // say Bought`)
    await until("it to wait", async () => await state(one) === was)
    if (words === asks) await question(one)
    const back = await again()
    await a.stop()
    const asked = a.ai.asked.length
    await a.start()
    back()
    await new Promise((r) => setTimeout(r, 500))
    assert.deepEqual([await state(one), a.ai.asked.length], ["waiting person", asked], "nothing goes on while they have the browser")
    await give(one)
    await until("its end", async () => !/waiting|queued|running/.test(await state(one)))
    assert.ok(a.ai.asked.length > asked && did.includes("handBack"))
  })

  test("goes on without it when the person says so, and they keep it", async (t) => {
    const { a, ana, chat, did, without, last, heard, give } = await waiting(t)
    assert.deepEqual(await without(), { went: false })
    await a.send(ana, chat, click)
    await until("that it waits", async () => (await last()).did?.length)
    assert.deepEqual(await without(), { went: true })
    await a.answered(ana, chat)
    assert.match(heard().text, /go on without it/)
    assert.deepEqual(did, ["click person"])
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.equal((await a.messages(ana, chat)).length, 2)
  })

  test("waits on after the connection broke, and looks again", async (t) => {
    const { a, ana, chat, did, give, last, heard, again } = await waiting(t)
    await a.send(ana, chat, click)
    await until("that it waits", async () => (await last()).did?.length)
    const back = await again()
    await new Promise((r) => setTimeout(r, 300))
    assert.equal((await last()).state, "writing")
    back()
    await until("another look", () => did.at(-1) === "read person")
    await give()
    await a.answered(ana, chat)
    assert.match(heard().text, /connection to the browser broke/)
  })

  test("asks for what only they can do, and goes on once they say that it's done", async (t) => {
    const { a, ana, chat, did, give, question, heard } = await waiting(t)
    await give()
    await a.send(ana, chat, asks)
    const q = await question()
    assert.match(q.title, /needs you in its browser: Sign in to the shop$/)
    assert.deepEqual(did, ["handBack", "takeOver"])
    await a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer: "once" })
    await a.answered(ana, chat)
    assert.deepEqual(did.slice(2), ["handBack", "read bot"])
    assert.match(heard().text, /says that it's done[^]*Shop/)
  })

  test("giving the browser back says so too, and a no lets it go on without", async (t) => {
    const { a, ana, chat, give, question, heard, task, state } = await waiting(t)
    await a.send(ana, chat, asks)
    await question()
    await give()
    await a.answered(ana, chat)
    assert.match(heard().text, /says that it's done/)
    assert.equal((await a.messages(ana, chat)).length, 2)
    const one = await task(`${asks} // say Left out`), q = await question(one)
    assert.equal(await state(one), "waiting approval")
    await a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer: "declined" })
    await until("its end", async () => !/waiting|queued|running/.test(await state(one)))
    assert.ok(a.ai.asked.some((r) => r.messages.some((m) => "text" in m && /won't do this/.test(m.text))))
  })

  test("a no asks nothing of the browser, and a handback that fails waits for the next one", async (t) => {
    const { a, ana, chat, did, give, question, heard, line } = await waiting(t)
    await a.send(ana, chat, asks)
    line.stuck = true // the page, or the computer it is on, doesn't answer
    await a.ok(ana, "POST", `/v1/approvals/${(await question()).id}`, { answer: "declined" })
    await a.answered(ana, chat)
    assert.match(heard().text, /won't do this/)
    assert.ok(!did.some((x) => x.startsWith("read")))

    line.stuck = false
    await a.send(ana, chat, asks)
    line.lost = true
    await a.ok(ana, "POST", `/v1/approvals/${(await question()).id}`, { answer: "once" })
    await a.answered(ana, chat)
    line.lost = false
    await give()
    await until("it to go on", async () => (await a.messages(ana, chat)).some((m) => m.from === "fenir"))
  })

  test("a browser that is turned off holds nobody up, also not once it is on again", async (t) => {
    const { a, ana, chat, give, question, last } = await waiting(t), bot = (await a.bots(ana))[0]!.id, turns = (browser: boolean) => a.ok(ana, "PATCH", `/v1/bots/${bot}`, { browser })
    await a.send(ana, chat, click)
    await until("that it waits", async () => (await last()).did?.length)
    await turns(false)
    await a.answered(ana, chat)
    await turns(true)
    await a.send(ana, chat, asks)
    await question()
    await turns(false)
    await a.answered(ana, chat)
    await turns(true)
    await give()
    await new Promise((r) => setTimeout(r, 100))
    assert.ok(!(await a.messages(ana, chat)).some((m) => m.from === "fenir"))
  })

  describe("when the server stops meanwhile, its answer leaves the browser to the person", { tags: ["chat.recover"] }, () => {
    /** An answer that waits in `words`, after a restart. */
    const stopped = async (t: TestContext, words: string) => {
      const w = await waiting(t), { a, ana, chat, last, did } = w, yours = async () => (await last()).did?.some((d) => d.kind === "browsed" && d.yours) || (await last()).did?.some((d) => d.kind === "approval" && d.answer === "open")
      await a.send(ana, chat, words)
      await until("that it waits", yours)
      const back = await w.again(), { id } = (await a.messages(ana, chat)).at(-1)!
      await a.stop()
      await a.start()
      a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
      back()
      await until("it to be known again", async () => (await last()).did?.some((d) => d.kind === "browsed" && d.yours))
      const n = a.ai.asked.length, acts = did.length
      await new Promise((r) => setTimeout(r, 400))
      assert.deepEqual([(await last()).state, a.ai.asked.length, did.length, (await a.ok(ana, "GET", `/v1/chats/${chat}`)).chat.doing], ["writing", n, acts, "asks"], "nothing goes on while they have it")
      return { ...w, id, ended: async () => { const m = await a.answered(ana, chat); assert.deepEqual([m.id, (await a.messages(ana, chat)).length], [id, 2], "it is the same answer"); return m } }
    }
    // They can have taken it over just after a click took effect, so nobody says that it didn't.
    for (const [what, words, told, came] of [["a click", click, /^The person took the browser, and .*isn't known whether this took effect\. They have given it back\. .*don't do it again before you know/, 3], ["opening an address", goes, /^The person took the browser, and .*isn't known whether this took effect\. They have given it back\./, 3], ["reading a page", read, /^The person has had the browser, and .*this gave you nothing\. They have given it back/, 1], ["what it asked them to do", asks, /^The person has had the browser, and .*given it back/, 1]] as const) test(`${what} waits until they give it back, also through another restart`, async (t) => {
      const { a, ana, chat, give, heard, ended, last, again } = await stopped(t, words)
      const back = await again()
      await a.stop()
      await a.start()
      a.server.db.prepare("UPDATE runners SET seen = ?").run(Date.now())
      back()
      const n = a.ai.asked.length
      await new Promise((r) => setTimeout(r, 300))
      assert.deepEqual([(await last()).state, a.ai.asked.length], ["writing", n])
      await give()
      await ended()
      assert.match(heard().text, told)
      assert.equal(a.db(ana).prepare("SELECT came FROM step_counts WHERE message = ?").get((await ended()).id)!.came, came)
      assert.equal(a.db(ana).prepare("SELECT waits FROM chats WHERE id = ?").get(chat)!.waits, 0)
      await give()
      assert.equal((await a.messages(ana, chat)).length, 2, "once")
    })
    for (const [what, words] of [["click", click], ["address", goes]] as const) test(`the same ${what} right after that is refused, since it can have taken effect`, async (t) => {
      const { a, did, give, ended, heard } = await stopped(t, words), { ask } = a.ai, acts = did.length, again = JSON.parse(words.slice("use browser 1 ".length))
      let asked = false
      a.ai.ask = async (r) => {
        if (asked || !r.tools.length) return ask(r)
        asked = true
        return { text: "", calls: [{ id: "again", name: "browser", input: again }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
      }
      await give()
      await ended()
      assert.ok(asked)
      assert.match(heard().text, /^This didn't run\. You did exactly this before/)
      assert.ok(!did.slice(acts).some((d) => JSON.stringify(d).includes(`"do":"${again.do}"`)))
    })
    test("they can let it go on without the browser", async (t) => {
      const { without, heard, ended } = await stopped(t, click)
      assert.deepEqual(await without(), { went: true })
      await ended()
      assert.match(heard().text, /go on without it/)
      assert.deepEqual(await without(), { went: false })
    })
    test("they can write something, stop it, or turn the browser off", async (t) => {
      const one = await stopped(t, click)
      await one.a.send(one.ana, one.chat, "say I see")
      await until("its answer", async () => (await one.last()).text === "I see")
      assert.ok(one.a.ai.asked.at(-1)!.messages.some((m) => "text" in m && /They may still have it/.test(m.text)))
      await one.give()
      await until("it to hear of that later", async () => (await one.a.messages(one.ana, one.chat)).some((m) => m.from === "fenir"))
      const two = await stopped(t, click)
      await two.a.ok(two.ana, "POST", `/v1/chats/${two.chat}/stop`, { message: two.id })
      assert.equal((await two.ended()).state, "stopped")
      await two.give()
      const three = await stopped(t, click)
      await three.a.ok(three.ana, "PATCH", `/v1/bots/${(await three.a.bots(three.ana))[0]!.id}`, { browser: false })
      await three.ended()
      for (const w of [two, three]) assert.equal((await w.a.messages(w.ana, w.chat)).length, 2)
    })
  })

  test("a question from before the server stopped doesn't keep a handback from it", async (t) => {
    const { a, ana, chat, give } = await waiting(t), db = a.db(ana)
    await a.send(ana, chat, "say Hello")
    await a.answered(ana, chat)
    db.prepare("INSERT INTO approvals (id, message, of, value, title, may) SELECT 'old', id, 'at-browser', chat, 'Old', '[]' FROM messages WHERE chat = ? AND sender = 'model'").run(chat)
    db.prepare("UPDATE chats SET waits = 1 WHERE id = ?").run(chat)
    await give()
    await until("it to go on", async () => (await a.messages(ana, chat)).some((m) => m.from === "fenir"))
  })

  test("a message goes in while it waits", async (t) => {
    const { a, ana, state, task, heard } = await waiting(t), one = await task(`${click} // ask Give it back, please`)
    await until("it to wait", async () => await state(one) === "waiting browser")
    await a.send(ana, one, "say I do it myself")
    await until("its end", async () => !/browser|queued|running/.test(await state(one)))
    assert.ok(a.ai.asked.some((r) => r.messages.some((m) => "text" in m && /Something else needs you first/.test(m.text))), heard().text)
  })
})
