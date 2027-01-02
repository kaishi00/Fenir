// How much of a chat each provider reads again at its lower price, from what a person writes to the count that the server saves.
// It is several times cheaper, and an answer looks the same without it, so only a number shows that it was lost.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import type { Provider } from "@fenir/engine"
import { planAccounts, parseAsked } from "@fenir/protocol"
import { keeps, type Finds } from "../../../e2e/keeps.ts"
import { provider } from "../../../e2e/provider.ts"
import { app, type App, type Device } from "./app.ts"
import { call, openai, says, words } from "./openai.ts"

/** The least of a request that the provider should find again with the next one. */
const least = 0.95
const long = "The tomatoes need water, and someone has to look after the fence behind the shed before the wind comes back. ".repeat(80)
const look = { words: "the fence" }

/** Two chats that take turns, with a tool and a restart in between, and how much of each request was found again with the next. */
async function check(t: TestContext, a: App, ana: Device, chats: string[]): Promise<void> {
  for (const [i, text] of [`say ${long}`, "say Two", `use search_memory ${JSON.stringify(look)}`, "say Four", "say Five"].entries()) {
    if (i === 4) { await a.stop(); await a.start() }
    for (const chat of chats) {
      await a.send(ana, chat, i ? text : `${text}${chat}`)
      const m = await a.answered(ana, chat)
      assert.equal(m.state, "done", m.problem)
    }
  }
  for (const chat of chats) {
    const all = parseAsked(await a.ok(ana, "GET", `/v1/chats/${chat}/requests`)).filter((r) => r.purpose === "chat").reverse()
    assert.equal(all.length, 6) // the tool takes two
    const took = all.map(({ count }) => { assert.ok(count?.kind === "final", JSON.stringify(count)); return { input: count.tokens.input, cached: count.tokens.cached ?? 0 } }) // Google leaves it out when it is none
    const shares = took.slice(1).map(({ cached }, i) => cached / took[i]!.input), said = shares.map((x) => `${Math.floor(x * 100)}%`).join(", ")
    t.diagnostic(`found again: ${said}`)
    assert.ok(shares.every((x) => x >= least), `A provider should find at least ${least * 100}% of the request before. It found ${said}`)
  }
}

/** Every provider, so that a new one doesn't come without a word on how it finds a chat. */
const sold: Record<Provider, { model: string; finds: Finds }[]> = {
  openai: [{ model: "gpt-5.4", finds: { chat: "key" } }],
  anthropic: [{ model: "claude-sonnet-4-6", finds: { marks: true } }],
  google: [{ model: "gemini-2.5-flash", finds: {} }],
  openrouter: [{ model: "openai/gpt-6.3-astra", finds: { chat: "session" } }, { model: "anthropic/claude-sonnet-5.6", finds: { chat: "session", marks: true } }],
}
const own = [{ style: "openai", finds: {} }, { style: "anthropic", finds: { marks: true } }] as const
const cases = [
  ...(Object.keys(sold) as Provider[]).flatMap((id) => sold[id].map(({ model, finds }) => ({ name: `${id}, ${model}`, model, finds, given: () => ({ kind: "key", provider: id, key: "sk-of-ana-0001" }) }))),
  ...own.map(({ style, finds }) => ({ name: `an address of one's own in ${style}'s format`, model: "large", finds, given: (address: string) => ({ kind: "address", provider: style, name: "Home server", address }) })),
]

for (const { name, model, finds, given } of cases) test(`as a chat goes on, its provider finds nearly all of it: ${name}`, { tags: ["tokens.reuse"] }, async (t) => {
  const p = await provider(), account = randomUUID()
  t.after(() => p.close())
  p.reads = keeps(finds)
  if (model !== "large") p.models = [{ id: model, context_length: 200_000 }]
  const a = await app(t, { memory: true, providers: p.providers }), ana = a.person("Ana", "owner")
  await a.ok(ana, "POST", "/v1/accounts", { id: account, ...given(p.address) })
  const chats = [await a.chat(ana), await a.chat(ana)]
  for (const chat of chats) await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account, model } })
  await check(t, a, ana, chats)
})

test("as a chat goes on, its provider finds nearly all of it: a ChatGPT plan", { tags: ["tokens.reuse"] }, async (t) => {
  const reads = keeps({ chat: "key" })
  openai(t, { model(body, n) {
    const { input, cached } = reads({ body }), last = body.input.at(-1), uses = last.role === "user" && JSON.stringify(last).includes("use search_memory")
    return says([uses ? call("search_memory", look) : { ...words(`Answer ${n}`), id: `m${n}` }], { input_tokens: input, output_tokens: 5, total_tokens: input + 5, input_tokens_details: { cached_tokens: cached } })
  } })
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), one = await a.planChat(ana), two = await a.chat(ana)
  await a.ok(ana, "PATCH", `/v1/chats/${two}`, { model: { account: "chatgpt", model: "gpt-5.4" } })
  await check(t, a, ana, [one, two])
})

test("as a chat goes on, its provider finds nearly all of it: a Grok plan", { tags: ["tokens.reuse"] }, async (t) => {
  const reads = keeps({ chat: "key" })
  openai(t, { model(body, n) {
    const { input, cached } = reads({ body }), last = body.input.at(-1), uses = last.role === "user" && JSON.stringify(last).includes("use search_memory")
    return says([uses ? call("search_memory", look) : { ...words(`Answer ${n}`), id: `m${n}` }], { input_tokens: input, output_tokens: 5, total_tokens: input + 5, input_tokens_details: { cached_tokens: cached } })
  } })
  const a = await app(t, { memory: true }), ana = a.person("Ana", "owner"), chats = [await a.chat(ana), await a.chat(ana)]
  a.server.space(a.server.access(ana.person, ana.space)).prepare("INSERT INTO sign_ins (provider, sealed) VALUES ('xai', ?)").run(a.server.secrets.seal(JSON.stringify({ type: "oauth", access: "grok-access-secret", refresh: "grok-refresh-secret", expires: Date.now() + 1e9 }), `sign-in/${ana.space}/xai`))
  for (const chat of chats) await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { model: { account: planAccounts.grok, model: "grok-4.7" } })
  await check(t, a, ana, chats)
})

test("the stand-in finds a chat only as its provider would", () => {
  const says = (...texts: string[]) => texts.map((content) => ({ role: "user", content })), marked = { type: "text", text: long, cache_control: { type: "ephemeral" } }
  const second = (finds: Finds, one: object, two: object, sessions: (string | undefined)[] = []) => { const read = keeps(finds); read({ body: one, session: sessions[0] }); return read({ body: two, session: sessions[1] }).cached }
  const one = { model: "m", messages: says(long) }, two = { model: "m", messages: says(long, "More") }
  assert.ok(second({}, one, two) > 1024)
  assert.equal(second({}, { ...one, messages: says("Short") }, { ...two, messages: says("Short", "More") }), 0)
  assert.equal(second({}, one, { ...two, tools: [{ name: "another" }] }), 0)
  assert.equal(second({}, one, { ...two, messages: says(`Now it is 10:01. ${long}`, "More") }), 0)
  assert.ok(second({ chat: "session" }, one, two, ["a", "a"]) > 1024)
  assert.equal(second({ chat: "session" }, one, two), 0)
  assert.equal(second({ chat: "session" }, one, two, ["a", "b"]), 0)
  assert.ok(second({ chat: "key" }, { ...one, prompt_cache_key: "a" }, { ...two, prompt_cache_key: "a" }) > 1024)
  assert.equal(second({ chat: "key" }, one, two, ["a", "a"]), 0)
  assert.equal(second({ marks: true }, one, two), 0)
  assert.ok(second({ marks: true }, { ...one, messages: [{ role: "user", content: [marked] }] }, { ...two, messages: [{ role: "user", content: long }, { role: "user", content: [{ ...marked, text: "More" }] }] }) > 1024)
})
