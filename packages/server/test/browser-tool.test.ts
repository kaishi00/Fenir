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
