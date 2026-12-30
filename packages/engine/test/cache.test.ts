import assert from "node:assert/strict"
import { test } from "node:test"
import { provider } from "../../../e2e/provider.ts"
import { openEndpoint } from "../src/pi.ts"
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
