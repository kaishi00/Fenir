import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import { openEndpoint, openPlanEngine, type Asker, type AskRequest, type Effort, type Endpoint, type Model, type Provider, type SignIns } from "@fenir/engine"
import { parseBots, parseChat, parseModels, type Choice } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { app, follow, model, type App, type Device } from "./app.ts"
import { json, openai } from "./openai.ts"

const key = "sk-secret-0123456789-aaaa", soon = () => AbortSignal.timeout(20_000)
const request = (model: string, more: Partial<AskRequest>): AskRequest => ({ model, system: "Be kind.", messages: [{ from: "person", text: "say Hello" }], tools: [], signal: soon(), write() {}, heard() {}, ...more })
/** Undefined if nobody says which it has, and empty if it is known to have none. */
const chosen = ({ efforts, effort, fast }: Model) => [efforts?.join(" "), effort, fast]

async function at(t: TestContext, id: Provider, models: object[]) {
  const p = await provider({ key })
  t.after(() => p.close())
  p.models = models
  const engine = openEndpoint({ id: "a1", name: "Mine", provider: id, address: p.providers[id], key })
  return {
    engine, models: async () => Object.fromEntries((await engine.models(soon())).map((m) => [m.id, chosen(m)])),
    async sent(model: string, more: Partial<AskRequest> = {}) { assert.ok("text" in await engine.ask(request(model, more))); return p.asked.at(-1)!.body },
  }
}
const costs = (times: number) => ({ costs: "price", times }), twice = costs(2)
/** What a request in Anthropic's format says of the effort. */
const told = (body: any) => body.messages.findLast((m: any) => m.output_config)?.output_config.effort ?? body.output_config?.effort

describe("effort and fast mode", { tags: ["models.effort"] }, () => {
  test("OpenAI: what the library knows, and nothing is asked for until someone chooses", async (t) => {
    const { models, sent } = await at(t, "openai", ["gpt-6.3-astra", "gpt-5.5", "gpt-5.4-nano", "gpt-5.3-codex", "gpt-5.5-pro", "gpt-4.1", "gpt-4o-mini"].map((id) => ({ id })))
    assert.deepEqual(await models(), {
      "gpt-6.3-astra": ["low medium high xhigh max", undefined, twice], "gpt-5.5": ["off low medium high xhigh", undefined, costs(2.5)],
      "gpt-5.4-nano": ["off low medium high xhigh", undefined, undefined], "gpt-5.3-codex": ["off low medium high xhigh", undefined, twice], "gpt-5.5-pro": ["medium high xhigh", undefined, undefined],
      "gpt-4.1": ["", undefined, costs(1.75)], "gpt-4o-mini": ["", undefined, costs(1.7)],
    })
    const plain = await sent("gpt-5.5")
    assert.deepEqual([plain.reasoning, plain.service_tier, plain.include], [undefined, "default", ["reasoning.encrypted_content"]])
    for (const [effort, word] of [["off", "none"], ["low", "low"], ["xhigh", "xhigh"]] as [Effort, string][]) assert.deepEqual((await sent("gpt-5.5", { effort })).reasoning, { effort: word })
    const fast = await sent("gpt-5.5", { fast: true })
    assert.deepEqual([fast.reasoning, fast.service_tier], [undefined, "priority"])
  })

  test("Anthropic: only what its list allows, and by itself each does what Anthropic says", async (t) => {
    const can = (...words: string[]) => ({
      effort: Object.fromEntries(["low", "medium", "high", "xhigh", "max"].map((w) => [w, { supported: words.includes(w) }])), thinking: { types: { disabled: { supported: words.includes("off") }, enabled: { supported: true } } },
    })
    const { models, sent } = await at(t, "anthropic", [
      { id: "claude-opus-5-5", capabilities: can("low", "medium", "high") }, { id: "claude-opus-5-6", capabilities: can("low", "high") }, { id: "claude-sonnet-5-6", capabilities: can("low") }, { id: "claude-fable-5-2" }, { id: "claude-sonnet-5", capabilities: can("off", "low", "high") }, { id: "claude-opus-4-8" }, { id: "claude-haiku-4-5", capabilities: can("off") },
    ])
    assert.deepEqual(await models(), {
      "claude-opus-5-5": ["low medium high", "medium", twice], "claude-opus-5-6": ["low high", "high", undefined], "claude-sonnet-5-6": ["", "low", undefined], // medium by themselves, if they had it
      "claude-fable-5-2": ["low medium high xhigh max", "high", twice], "claude-sonnet-5": ["off low high", "high", undefined],
      "claude-opus-4-8": ["off low medium high xhigh max", "off", undefined], "claude-haiku-4-5": ["off low medium high", "off", undefined], // an older one thinks by a budget, which the list doesn't call an effort
    })
    for (const [model, effort, thinking, sentEffort] of [
      ["claude-opus-5-5", undefined, "adaptive", "medium"], ["claude-opus-5-5", "high", "adaptive", "high"], ["claude-fable-5-2", undefined, "adaptive", "high"],
      ["claude-sonnet-5", undefined, "adaptive", "high"], ["claude-sonnet-5", "off", "disabled", undefined], ["claude-opus-4-8", undefined, "disabled", undefined], ["claude-haiku-4-5", "low", "enabled", undefined],
    ] as [string, Effort | undefined, string, string | undefined][]) {
      const body = await sent(model, effort ? { effort } : {})
      assert.deepEqual([body.thinking?.type, told(body), body.speed], [thinking, sentEffort, undefined], `${model} ${effort}`)
    }
    assert.equal((await sent("claude-opus-5-5", { fast: true })).speed, "fast")
  })

  test("Google: nothing is asked for until someone chooses, and there is no fast mode", async (t) => {
    const { models, sent } = await at(t, "google", ["gemini-pro-latest", "gemini-2.5-flash"].map((id) => ({ id })))
    assert.deepEqual(await models(), { "gemini-pro-latest": ["low medium high", undefined, undefined], "gemini-2.5-flash": ["off low medium high", undefined, undefined] })
    const thinks = async (model: string, effort?: Effort) => (await sent(model, effort ? { effort } : {})).generationConfig?.thinkingConfig
    assert.equal(await thinks("gemini-pro-latest"), undefined)
    assert.equal((await thinks("gemini-pro-latest", "low")).thinkingLevel, "LOW")
    assert.equal(await thinks("gemini-2.5-flash"), undefined)
    assert.equal((await thinks("gemini-2.5-flash", "off")).thinkingBudget, 0)
  })

  test("OpenRouter: what its list says of each model, whoever made it", async (t) => {
    const { models, sent } = await at(t, "openrouter", [
      { id: "openai/gpt-6.3-astra", reasoning: { mandatory: true, default_enabled: true, supported_efforts: ["max", "high", "low"], default_effort: "low" } },
      { id: "openai/gpt-6.2-sol-pro" }, { id: "deepseek/deepseek-v3.2", reasoning: { mandatory: false, default_enabled: false, supported_efforts: null } }, { id: "deepseek/deepseek-v3.2-exp", reasoning: { mandatory: false } },
      { id: "z-ai/glm-5.2", reasoning: { mandatory: true, supported_efforts: ["xhigh", "high", "none", "endless"], default_effort: "endless" } }, { id: "anthropic/claude-opus-5.5", reasoning: { mandatory: true, supported_efforts: ["high", "medium", "low"], default_effort: "high" } },
      { id: "anthropic/claude-opus-5" }, { id: "anthropic/claude-sonnet-4.6", reasoning: { mandatory: false, supported_efforts: ["high", "medium", "low", "none"], default_effort: "medium" } }, { id: "amazon/nova-lite-v1" },
    ])
    assert.deepEqual(await models(), {
      "openai/gpt-6.3-astra": ["low high max", "low", twice], "openai/gpt-6.2-sol-pro": ["low medium high xhigh max", undefined, twice], "deepseek/deepseek-v3.2": ["off low medium high", "off", undefined], "deepseek/deepseek-v3.2-exp": ["", undefined, undefined],
      "z-ai/glm-5.2": ["off high xhigh", undefined, undefined], "anthropic/claude-opus-5.5": ["low medium high", "high", twice], "anthropic/claude-opus-5": ["off low medium high xhigh max", "high", twice],
      "anthropic/claude-sonnet-4.6": ["off low medium high", "off", undefined], "amazon/nova-lite-v1": ["", undefined, undefined], // it doesn't say whether Sonnet thinks by itself, and Anthropic says not
    })
    const plain = await sent("deepseek/deepseek-v3.2")
    assert.deepEqual([plain.reasoning, plain.service_tier], [undefined, undefined])
    assert.deepEqual((await sent("deepseek/deepseek-v3.2", { effort: "off" })).reasoning, { effort: "none" })
    const both = await sent("openai/gpt-6.3-astra", { effort: "max", fast: true })
    assert.deepEqual([both.reasoning, both.service_tier], [{ effort: "max" }, "priority"])
    assert.equal((await sent("anthropic/claude-opus-5.5", { fast: true })).speed, "fast")
    for (const [more, effort] of [[{ usual: "high" }, "high"], [{ usual: "high", effort: "low" }, "low"], [{}, "medium"]] as const) assert.equal(told(await sent("anthropic/claude-opus-5.5", more)), effort)
  })

  test("an address of one's own: nobody says what its models have, and each effort goes out as it is", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    p.models = [{ id: "small", reasoning: { supported_efforts: ["high", "low"] }, capabilities: { effort: { low: { supported: true } } } }]
    const all: Record<"openai" | "anthropic", [Effort | undefined, object][]> = {
      openai: [[undefined, {}], ["off", { reasoning_effort: "none" }], ...(["minimal", "low", "medium", "high", "xhigh", "max"] as const).map((e): [Effort, object] => [e, { reasoning_effort: e }])],
      anthropic: [[undefined, { max_tokens: 8192 }], ["off", { thinking: { type: "disabled" }, max_tokens: 8192 }],
        ...(["minimal", "low", "medium", "high", "xhigh", "max"] as const).map((e): [Effort, object] => [e, { thinking: { type: "adaptive", display: "summarized" }, output_config: { effort: e }, max_tokens: 32_000 }])],
    }
    for (const style of ["openai", "anthropic"] as const) {
      const engine = openEndpoint({ id: "a1", name: "Home", style, address: style === "openai" ? p.address : p.address.replace("/v1", "") })
      assert.deepEqual(await engine.models(soon()), [{ id: "small", name: "small" }])
      for (const [effort, says] of all[style]) {
        await engine.ask(request("small", effort ? { effort } : {}))
        const { model: _, messages: __, system: ___, stream: ____, stream_options: _____, ...rest } = p.asked.at(-1)!.body
        assert.deepEqual(rest, says, `${style} ${effort}`)
      }
    }
  })

  test("an address that the library knows: what it says of each model there, in the words of that place", async (t) => {
    const p = await provider(), real = globalThis.fetch
    t.after(() => p.close())
    t.mock.method(globalThis, "fetch", async (r: Request) => {
      const what = /(chat\/completions|messages|models)$/.exec(new URL(r.url).pathname)![1]
      return real(`${p.address}/${what}`, { method: r.method, headers: r.headers, ...(r.method === "POST" ? { body: await r.text() } : {}) })
    })
    const at = async (style: "openai" | "anthropic", address: string, ...ids: string[]) => {
      p.models = ids.map((id) => ({ id }))
      const engine = openEndpoint({ id: "a1", name: "Mine", style, address })
      return {
        models: Object.fromEntries((await engine.models(soon())).map((m) => [m.id, chosen(m)[0]])),
        async sent(model: string, effort?: Effort) {
          await engine.ask(request(model, effort ? { effort } : {}))
          const { reasoning, reasoning_effort, thinking, output_config } = p.asked.at(-1)!.body
          return [reasoning, reasoning_effort, thinking, output_config]
        },
      }
    }
    // Also at the other of its two addresses. What it doesn't know of what is sold there, nobody says.
    const zai = await at("openai", "https://api.z.ai/api/paas/v4", "glm-5.4", "glm-4.6")
    assert.deepEqual(zai.models, { "glm-5.4": "low high max", "glm-4.6": undefined })
    assert.deepEqual(await zai.sent("glm-5.4"), [undefined, undefined, undefined, undefined])
    assert.deepEqual(await zai.sent("glm-5.4", "low"), [undefined, "low", { type: "enabled", clear_thinking: false }, undefined])
    assert.deepEqual(await zai.sent("glm-4.6", "medium"), [undefined, "medium", { type: "enabled", clear_thinking: false }, undefined])
    assert.deepEqual(await zai.sent("glm-4.6", "off"), [undefined, undefined, { type: "disabled" }, undefined])
    // In Anthropic's format it is the same model.
    const other = await at("anthropic", "https://api.z.ai/api/anthropic", "glm-5.4")
    assert.deepEqual(other.models, { "glm-5.4": "low high max" })
    assert.deepEqual((await other.sent("glm-5.4", "max")).at(-1), { effort: "max" })
    // How long an answer can get has to be said there, and it isn't cut short because someone chose not to think.
    const hy = "accounts/fireworks/models/hy4p1-flash", fireworks = await at("anthropic", "https://api.fireworks.ai/inference", hy)
    assert.deepEqual(fireworks.models, { [hy]: "off high" })
    assert.deepEqual((await fireworks.sent(hy, "off"))[2], { type: "disabled" })
    assert.equal(p.asked.at(-1)!.body.max_tokens, 65_536)
    // Some only think or don't, and some only answer.
    const together = await at("openai", "https://api.together.ai/v1", "deepseek-ai/DeepSeek-V4.1-Flash")
    assert.deepEqual(together.models, { "deepseek-ai/DeepSeek-V4.1-Flash": "off high" })
    assert.deepEqual(await together.sent("deepseek-ai/DeepSeek-V4.1-Flash", "high"), [{ enabled: true }, undefined, undefined, undefined])
    assert.deepEqual(await together.sent("deepseek-ai/DeepSeek-V4.1-Flash", "off"), [{ enabled: false }, undefined, undefined, undefined])
    // What the library knows of it is for another format, so the words are the usual ones.
    const google = await at("openai", "https://generativelanguage.googleapis.com/v1beta/openai", "gemma-4-31b-it", "gemini-2.5-flash")
    assert.deepEqual(google.models, { "gemma-4-31b-it": "minimal high", "gemini-2.5-flash": "off low medium high" })
    assert.deepEqual([(await google.sent("gemma-4-31b-it", "high"))[1], (await google.sent("gemini-2.5-flash", "off"))[1]], ["high", "none"])
    assert.deepEqual((await at("openai", "https://router.huggingface.co/v1", "CohereLabs/c4ai-command-r-08-2024")).models, { "CohereLabs/c4ai-command-r-08-2024": "" })
  })

  test("a ChatGPT plan: what the plan says, and a fast answer uses it up sooner", async (t) => {
    const levels = (...all: string[]) => all.map((effort) => ({ effort, description: "" })), all = { visibility: "list" }
    const o = openai(t, { models: () => json({ models: [
      { ...all, slug: "gpt-6.3-astra", supported_reasoning_levels: levels("low", "high", "max", "ultra"), default_reasoning_level: "high", service_tiers: [{ id: "priority", name: "Fast", description: "" }] },
      { ...all, slug: "gpt-6.2-sol", supported_reasoning_levels: levels("low", "medium"), default_reasoning_level: "medium", additional_speed_tiers: [] }, { ...all, slug: "gpt-5.5" },
    ] }) })
    const saved = JSON.stringify({ type: "oauth", access: "access-secret", refresh: "refresh-secret", expires: Date.now() + 1e9, clientId: "c" })
    const signIns: SignIns = { read: async () => saved, change: async () => saved, remove: async () => saved, saved: async () => ["openai"] }, engine = openPlanEngine("chatgpt", signIns)
    assert.deepEqual(Object.fromEntries((await engine.models(soon())).map((m) => [m.id, chosen(m)])), {
      "gpt-6.3-astra": ["low high max", "high", { costs: "plan" }], "gpt-6.2-sol": ["low medium", "medium", undefined], "gpt-5.5": ["off low medium high xhigh", undefined, undefined],
    })
    for (const more of [{}, { effort: "max", fast: true }, { effort: "off" }] as const) await engine.ask(request("gpt-5.5", more))
    assert.deepEqual(o.asks().map(({ body }) => [body.reasoning, body.service_tier]), [[undefined, undefined], [{ effort: "xhigh" }, "priority"], [{ effort: "none" }, undefined]])
  })
})

/** What the last request asked for. */
const last = (a: App) => { const { model, effort, fast } = a.ai.asked.at(-1)!; return [model, effort, fast] }
const say = async (a: App, d: Device, chat: string) => { await a.send(d, chat, "say Hello"); await a.answered(d, chat); return last(a) }
const another = { account: "stand-in", model: "stand-in-2" }, small = { account: "stand-in", model: "stand-in-small" }

describe("a chosen effort", { tags: ["models.effort"] }, () => {
  test("belongs to the bot, or to one chat with its model, and counts from the next message", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana), apps = follow(a.base, ana)
    await apps.has("start")
    const give = async (choice: Choice | null) => parseChat((await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: choice })).chat).model
    await a.ok(ana, "PATCH", `/v1/bots/${bot!.id}`, { model: { ...model, effort: "low", fast: true } })
    assert.deepEqual((await a.bots(ana))[0]!.model, { ...model, effort: "low", fast: true })
    // The session was made with a model of its own, and so without an effort.
    assert.deepEqual(await say(a, ana, chat), ["stand-in", undefined, undefined])
    assert.equal(await give(null), null)
    assert.deepEqual(await say(a, ana, chat), ["stand-in", "low", true])
    assert.deepEqual(await give({ ...model, effort: "high" }), { ...model, effort: "high" })
    assert.deepEqual(await say(a, ana, chat), ["stand-in", "high", undefined])
    assert.deepEqual(await say(a, ana, bot!.chat), ["stand-in", "low", true])
    // Another model starts from what it does by itself.
    assert.deepEqual(await give(another), another)
    assert.deepEqual(await say(a, ana, chat), ["stand-in-2", undefined, undefined])
    await a.stop()
    await a.start()
    assert.deepEqual((await a.bots(ana))[0]!.model, { ...model, effort: "low", fast: true })
    const make = { id: randomUUID(), bot: bot!.id, model: { ...another, effort: "max" } }, { id } = parseChat((await a.ok(ana, "POST", "/v1/chats", make)).chat)
    // Asked once more, by an app that heard no answer, after the model lost that effort.
    assert.equal(parseChat((await a.ok(ana, "POST", "/v1/chats", { ...make, model: { ...another, effort: "minimal" } })).chat).model!.effort, "max")
    assert.deepEqual(await say(a, ana, id), ["stand-in-2", "max", undefined])
    assert.ok(apps.got.some((u) => u.kind === "chat" && u.chat.model?.effort === "high") && apps.got.some((u) => u.kind === "bot" && u.bot.model?.fast))
  })

  test("names that were typed in: what the library knows of them, also if it didn't when they were saved, and the address isn't asked", async (t) => {
    const real = globalThis.fetch, id = randomUUID(), asked: string[] = []
    t.mock.method(globalThis, "fetch", async (r: Request | string, o?: RequestInit) => {
      const url = typeof r === "string" ? r : r.url
      if (!url.startsWith("https://api.z.ai/")) return real(r, o)
      asked.push(url)
      return new Response("{}", { status: 404 })
    })
    const a = await app(t, { lookAgainMs: 0 }), ana = a.person("Ana", "owner")
    const listed = async () => parseModels(await a.ok(ana, "GET", "/v1/models")).models.filter((m) => m.ref.account === id), all = async () => (await listed()).map((m) => [m.name, m.efforts.join(" "), m.guessed]), every = "off minimal low medium high xhigh max"
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", address: "https://api.z.ai/api/paas/v4", models: ["glm-5.4", "glm-4.6"] })
    assert.deepEqual([await all(), asked.length], [[["glm-5.4", "low high max", false], ["glm-4.6", every, true]], 1])
    // How much fits into one counts too, or its chats would be summarized as those of a small model.
    assert.ok((await listed())[0]!.context! > 100_000)
    const apps = follow(a.base, ana)
    await apps.has("start")
    a.db(ana).prepare("UPDATE lists SET models = ? WHERE account = ?").run(JSON.stringify([{ id: "glm-5.4", name: "glm-5.4" }]), id)
    assert.deepEqual(await all(), [["glm-5.4", every, true]])
    await apps.has("changed")
    assert.deepEqual([await all(), asked.length], [[["glm-5.4", "low high max", false]], 1])
  })

  test("that the model doesn't have is refused, and nothing changes", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana), before = await a.ok(ana, "GET", "/v1/chats")
    for (const [choice, status, error] of [
      [{ ...model, effort: "max" }, 409, "Stand-in doesn't have this effort. Choose another one."], [{ ...small, effort: "low" }, 409, "Small stand-in doesn't have this effort. Choose another one."],
      [{ ...another, fast: true }, 409, "Another stand-in can't be used in fast mode."], [{ account: "nowhere", model: "x", effort: "low" }, 409, "This model doesn't have this effort. Choose another one."],
      [{ ...model, effort: "endless" }, 400], [{ ...model, fast: false }, 400],
    ] as const) for (const [method, where, body] of [["PATCH", `/v1/bots/${bot!.id}`, {}], ["PATCH", `/v1/chats/${chat}`, {}], ["POST", "/v1/chats", { id: randomUUID(), bot: bot!.id }]] as const) {
      const said = await a.call(ana, method, where, { ...body, model: choice })
      assert.equal(said.status, status, JSON.stringify(choice))
      if (error) assert.equal(said.body.error, error)
    }
    assert.deepEqual([await a.ok(ana, "GET", "/v1/chats"), parseBots(await a.ok(ana, "GET", "/v1/bots"))], [before, [bot]])
  })

  test("that the model no longer has is left out, and it answers as it does by itself", async (t) => {
    const p = await provider({ key })
    t.after(() => p.close())
    const reasoning = { mandatory: true, supported_efforts: ["max", "high", "low"], default_effort: "high" }, id = randomUUID(), astra = "openai/gpt-6.3-astra"
    p.models = [{ id: astra, reasoning }]
    const a = await app(t, { providers: p.providers, lookAgainMs: 0 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "key", provider: "openrouter", key })
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account: id, model: astra, effort: "max" } })
    const asked = async () => { await a.send(ana, chat, "say Hello"); assert.equal((await a.answered(ana, chat)).state, "done"); return p.asked.at(-1)!.body.reasoning }
    assert.deepEqual(await asked(), { effort: "max" })
    p.models = [{ id: astra, reasoning: { ...reasoning, supported_efforts: ["high", "low"] } }]
    const apps = follow(a.base, ana)
    await apps.has("start")
    await a.ok(ana, "GET", "/v1/models")
    await apps.has("changed")
    const [found] = parseModels(await a.ok(ana, "GET", "/v1/models")).models.filter((m) => m.ref.account === id)
    assert.deepEqual([found!.efforts, found!.effort], [["low", "high"], "high"])
    assert.equal(await asked(), undefined)
  })

  test("that is refused has its list looked at again, so the next message goes without it", async (t) => {
    const p = await provider({ key })
    t.after(() => p.close())
    const id = randomUUID(), opus = "anthropic/claude-opus-5.5", can = (...supported_efforts: string[]) => [{ id: opus, reasoning: { mandatory: true, supported_efforts, default_effort: "high" } }]
    p.models = can("max", "high", "low")
    const a = await app(t, { providers: p.providers }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "key", provider: "openrouter", key })
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account: id, model: opus, effort: "max" } })
    const say = async (text: string) => { await a.send(ana, chat, text); return [(await a.answered(ana, chat)).state, told(p.asked.at(-1)!.body)] }
    assert.deepEqual(await say("say Hello"), ["done", "max"])
    p.models = can("high", "low")
    const apps = follow(a.base, ana)
    await apps.has("start")
    assert.deepEqual(await say("refuse"), ["failed", "max"])
    await apps.has("changed")
    assert.deepEqual(await say("say Hello"), ["done", "high"]) // what OpenRouter's list says it does by itself, though Anthropic says medium
    // It can lose that too.
    p.models = can("low")
    apps.got.length = 0
    assert.deepEqual(await say("refuse"), ["failed", "high"])
    await apps.has("changed")
    assert.deepEqual(await say("say Hello"), ["done", "low"])
  })
})

describe("a model of which nobody says what efforts it has", { tags: ["models.effort"] }, () => {
  test("offers all of them, and one that is refused is named as what may be wrong", async (t) => {
    const p = await provider()
    t.after(() => p.close())
    const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben"), id = randomUUID(), small = { account: id, model: "small" }
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", name: "Home server", address: p.address })
    await a.ok(ana, "PUT", `/v1/accounts/${id}/share`, { on: true })
    const said = { ana: "Home server answered with an error (400): Invalid API parameter.", ben: "This shared model didn't answer." }
    for (const [name, d] of [["ana", ana], ["ben", ben]] as const) {
      const chat = await a.chat(d), offered = parseModels(await a.ok(d, "GET", "/v1/models")).models.find((m) => m.ref.account === id)!
      assert.deepEqual([offered.efforts, offered.guessed, offered.effort], [["off", "minimal", "low", "medium", "high", "xhigh", "max"], true, null])
      const say = async (text: string) => { await a.send(d, chat, text); const { state, text: told, problem } = await a.answered(d, chat); return [state, told, problem, p.asked.at(-1)!.body.reasoning_effort] }
      await a.ok(d, "PATCH", `/v1/chats/${chat}`, { model: { ...small, effort: "xhigh" } })
      assert.deepEqual(await say("say Hello"), ["done", "Hello", undefined, "xhigh"])
      assert.deepEqual(await say("no effort Hello"), ["failed", "", `${said[name]} Perhaps Small doesn't have the effort that was chosen. Choose another one, or use its default.`, "xhigh"])
      await a.ok(d, "PATCH", `/v1/chats/${chat}`, { model: small })
      assert.deepEqual(await say("no effort Hello"), ["done", "Hello", undefined, undefined])
    }
  })
})

describe("fast mode on a shared model", { tags: ["models.effort", "models.shared"] }, () => {
  test("is for others only while the owner allows it", async (t) => {
    const p = await provider({ key })
    t.after(() => p.close())
    p.models = [{ id: "gpt-5.5" }]
    const a = await app(t, { providers: p.providers, lookAgainMs: 0 }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), id = randomUUID(), at = `/v1/accounts/${id}`
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "key", provider: "openai", key })
    const share = async (body: object) => (await a.ok(ana, "PUT", `${at}/share`, body)).account.share
    assert.deepEqual(await share({ on: true }), { limits: [], fast: false, kept: 20 })
    const chats = { ana: await a.chat(ana), ben: await a.chat(ben) }, fast = { account: id, model: "gpt-5.5", fast: true }
    const offers = async (d: Device) => parseModels(await a.ok(d, "GET", "/v1/models")).models.find((m) => m.ref.account === id)!.fast
    const asked = async (d: Device, chat: string) => { await a.send(d, chat, "say Hello"); assert.equal((await a.answered(d, chat)).state, "done"); return p.asked.at(-1)!.body.service_tier }
    assert.deepEqual([await offers(ana), await offers(ben)], [{ costs: "price", times: 2.5 }, null])
    await a.ok(ana, "PATCH", `/v1/chats/${chats.ana}`, { model: fast })
    assert.deepEqual(await a.call(ben, "PATCH", `/v1/chats/${chats.ben}`, { model: fast }), { status: 409, body: { error: "GPT-5.5 can't be used in fast mode." } })
    assert.equal(await asked(ana, chats.ana), "priority")

    const apps = follow(a.base, ben)
    await apps.has("start")
    assert.deepEqual(await share({ on: true, fast: true }), { limits: [], fast: true, kept: 20 })
    await apps.has("changed")
    // What isn't named stays as it is.
    assert.deepEqual(await share({ limits: [] }), { limits: [], fast: true, kept: 20 })
    assert.deepEqual(await offers(ben), { costs: "price", times: 2.5 })
    await a.ok(ben, "PATCH", `/v1/chats/${chats.ben}`, { model: fast })
    assert.equal(await asked(ben, chats.ben), "priority")
    // Taken back, his chat goes on at the normal speed.
    await share({ fast: false })
    assert.deepEqual([await offers(ben), await asked(ben, chats.ben), await asked(ana, chats.ana)], [null, "default", "priority"])
    // A page that doesn't know that it was turned off doesn't share it again.
    await share({ on: false })
    for (const body of [{ fast: true }, { limits: [] }]) assert.deepEqual(await a.call(ana, "PUT", `${at}/share`, body), { status: 409, body: { error: "It isn't shared any more." } })
    assert.equal(parseModels(await a.ok(ben, "GET", "/v1/models")).models.some((m) => m.ref.account === id), false)
  })
})

test("a model that has to answer now gets its tools as before, and is told not to use them", async (t) => {
  const p = await provider(), tools = [{ name: "note", description: "Writes something down.", input: { type: "object", properties: {} } }]
  t.after(() => p.close())
  const at = (more: object) => openEndpoint({ id: "one", name: "Home", address: p.address, key: "k", ...more } as Endpoint)
  const all: [Asker, string, (body: any) => unknown, unknown][] = [
    [at({ style: "openai" }), "small", (b) => b.tool_choice, "none"],
    [at({ style: "anthropic", address: p.providers.anthropic }), "small", (b) => b.tool_choice, { type: "none" }],
    [at({ provider: "openai", address: p.providers.openai }), "gpt-5.4", (b) => b.tool_choice, "none"],
    [at({ provider: "google", address: p.providers.google }), "gemini-2.5-flash", (b) => b.toolConfig.functionCallingConfig.mode, "NONE"],
  ]
  for (const [one, model, told, none] of all) {
    for (const answerNow of [false, true]) await one.ask(request(model, { tools, answerNow }))
    const [before, after] = p.asked.slice(-2).map((x) => x.body)
    assert.deepEqual([told(after), JSON.stringify(after.tools)], [none, JSON.stringify(before.tools)], model)
    assert.ok(JSON.stringify(before.tools).includes("Writes something down."))
  }
})
