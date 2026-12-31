import assert from "node:assert/strict"
import { test } from "node:test"
import { provider } from "../../../e2e/provider.ts"
import { openEndpoint, type Endpoint, type Message } from "../src/pi.ts"
import { cacheWord } from "../src/providers.ts"

const heard = (...parts: string[]) => { const w = cacheWord(); for (const p of parts) w.read(new TextEncoder().encode(p)); return w.said() }

test("no cached tokens is told from no word about them, also when the word comes in two parts", () => {
  assert.equal(heard(`{"usage":{"prompt_tokens":20,"prompt_tokens_details":{"cached_tokens":0}}}`), true)
  assert.equal(heard(`{"usage":{"input_tokens":20,"cache_read_inp`, `ut_tokens": 0}}`), true)
  assert.equal(heard(`{"usage":{"prompt_tokens":20,"prompt_tokens_details":{"cached_tokens":null}}}`), false)
  assert.equal(heard(`{"usage":{"prompt_tokens":20}}`, `{"text":"cached_tokens"}`), false)
})

test("a provider's models say how long it keeps what it read, and those at an address of one's own don't", async (t) => {
  const p = await provider()
  t.after(() => p.close())
  p.models = [{ id: "claude-sonnet-4-6", display_name: "Claude Sonnet 4.6" }]
  const [known] = await openEndpoint({ id: "a", style: "anthropic", name: "Anthropic", address: p.providers.anthropic, provider: "anthropic", key: "k" }).models(AbortSignal.timeout(5000))
  assert.ok(known!.cache!.seconds >= 60 && known!.cache!.cost > 0 && known!.cache!.cost < 1, JSON.stringify(known))
  p.models = [{ id: "gpt-6.3-astra" }, { id: "gpt-5.5" }, { id: "gpt-5.4" }, { id: "gpt-5.4-pro" }]
  const sold = await openEndpoint({ id: "a", name: "OpenAI", address: p.providers.openai, provider: "openai", key: "k" }).models(AbortSignal.timeout(5000))
  assert.deepEqual(sold.map((m) => [m.id, m.cache?.seconds]), [["gpt-6.3-astra", 1800], ["gpt-5.5", 1800], ["gpt-5.4", 300], ["gpt-5.4-pro", undefined]], "the last has no price for it")
  p.models = [{ id: "small" }]
  const [own] = await openEndpoint({ id: "a", style: "openai", name: "Home", address: p.address }).models(AbortSignal.timeout(5000))
  assert.equal(own!.cache, undefined)
})

test("what a model asks a tool for isn't taken for a word about the cache", async (t) => {
  const p = await provider(), used: unknown[] = []
  t.after(() => p.close())
  const m = await openEndpoint({ id: "a", name: "Google", address: p.providers.google, provider: "google", key: "k" }).ask({
    model: "gemini-2.5-flash", system: "", messages: [{ from: "person", text: 'use remember {"cached_tokens":0}' }], tools: [{ name: "remember", description: "", input: { type: "object", properties: {} } }],
    signal: AbortSignal.timeout(5000), write() {}, heard(h) { used.push(h.tokens?.cached) },
  })
  assert.ok(!("wait" in m) && m.calls.length === 1 && m.tokens, JSON.stringify(m))
  assert.equal(m.tokens.cached, null)
})

const tools = ["look", "wait"].map((name) => ({ name, description: `To ${name}`, input: { type: "object", properties: { text: { type: "string" } } } }))
/** Without the marks for the cache, which move on with each request, and a text alone as the one block that it is sent as when it has one. */
const bare = (x: unknown) => JSON.stringify(x, (k, v) => (k === "cache_control" ? undefined : k === "content" && typeof v === "string" ? [{ type: "text", text: v }] : v))

for (const [to, model, effort, tells] of [
  ["openai", "gpt-6.3-astra", undefined, "both"], ["openai", "gpt-6.3-astra", "low", "both"], ["openai", "gpt-5.4", "low", "both"],
  ["anthropic", "claude-sonnet-5-6", undefined, "marks"], ["anthropic", "claude-sonnet-4-6", undefined, "marks"], ["google", "gemini-2.5-flash", undefined, "nothing"],
  ["openrouter", "openai/gpt-6.3-astra", undefined, "session"], ["openrouter", "anthropic/claude-sonnet-5.6", undefined, "marks and session"],
  ["own openai", "small", undefined, "nothing"], ["own anthropic", "small", undefined, "marks"],
] as const) test(`each request to ${to} starts with all of the one before, and says what the provider needs to find it: ${model}${effort ? `, ${effort}` : ""}`, async (t) => {
  const p = await provider(), all: Message[] = []
  t.after(() => p.close())
  const at: Endpoint = to === "own openai" ? { id: "a", name: "Own", style: "openai", address: p.address } : to === "own anthropic" ? { id: "a", name: "Own", style: "anthropic", address: p.providers.anthropic } : { id: "a", name: to, provider: to, address: p.providers[to], key: "k" }
  const e = openEndpoint(at)
  async function ask() {
    const got = await e.ask({ model, system: "You are Fenir.", messages: all, tools, session: "chat-1", ...(effort ? { effort } : {}), signal: AbortSignal.timeout(5000), write() {}, heard() {} })
    assert.ok(!("wait" in got))
    all.push({ from: "model", kept: got.kept })
    return got.calls
  }
  for (const text of ["say One", "use look x", "say Two"]) {
    all.push({ from: "person", text })
    const calls = await ask()
    for (const c of calls) all.push({ from: "tool", call: c.id, name: c.name, text: "Found" })
    if (calls.length) await ask()
  }
  assert.equal(p.asked.length, 4)
  const sent = p.asked.map(({ body: { messages, input, contents, ...rest } }) => ({ turns: (messages ?? input ?? contents) as unknown[], rest }))
  for (const [i, { turns, rest }] of sent.entries()) {
    if (!i) continue
    assert.equal(bare(rest), bare(sent[i - 1]!.rest))
    assert.equal(bare(turns.slice(0, sent[i - 1]!.turns.length)), bare(sent[i - 1]!.turns))
  }
  const { body, session } = p.asked.at(-1)!, last = (sent.at(-1)!.turns as { role?: string; type?: string }[]).findLast((m) => m.role === "user" && !m.type)
  assert.equal(session, /both|session/.test(tells) ? "chat-1" : undefined)
  assert.equal(body.prompt_cache_key, tells === "both" ? "chat-1" : undefined)
  assert.equal((JSON.stringify(last) ?? "").includes("cache_control"), tells.includes("marks"))
  assert.equal(JSON.stringify(sent.at(-1)!.rest).includes("cache_control") || JSON.stringify(sent.at(-1)!.turns[0]).includes("cache_control"), tells.includes("marks"))
})

test("a provider that the library knows is told where it has read a chat also at an address of one's own", async (t) => {
  const heads: Headers[] = []
  t.mock.method(globalThis, "fetch", async (to: string | Request, o?: RequestInit) => { heads.push(new Request(to, o).headers); return Response.json({ error: { message: "No" } }, { status: 400 }) })
  for (const [address, style, model] of [["https://api.fireworks.ai/inference/v1", "openai", "accounts/fireworks/models/glm-5p4"], ["https://models.example/v1", "openai", "accounts/fireworks/models/glm-5p4"]] as const)
    await assert.rejects(openEndpoint({ id: "a", name: "Own", style, address, key: "k" }).ask({ model, system: "", messages: [{ from: "person", text: "Hi" }], tools: [], session: "chat-1", signal: AbortSignal.timeout(5000), write() {}, heard() {} }))
  assert.deepEqual(heads.map((h) => h.get("x-session-affinity")), ["chat-1", null])
})
