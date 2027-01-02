import assert from "node:assert/strict"
import test from "node:test"
import type { Offered } from "@fenir/protocol"
import { namedModel } from "../src/schedules/named.ts"

const one = (account: string, accountName: string, model: string, name: string): Offered => ({ ref: { account, model }, name, accountName, from: null, context: null, efforts: [], guessed: false, effort: null, fast: null, tools: true, sees: null })
const models = [one("chatgpt", "ChatGPT plan", "gpt-5.4", "GPT-5.4"), one("chatgpt", "ChatGPT plan", "gpt-5.4-mini", "GPT-5.4 mini"), one("k1", "OpenAI", "gpt-5.4", "GPT-5.4"), one("claude", "Claude plan", "claude-sonnet-5", "Claude Sonnet 5"), one("z", "Home server", "qwen3:32b", "通义千问")]
const is = (said: string) => { const c = namedModel(models, said); return `${c.account}/${c.model}` }

test("a model is found by what people call it, with its account if that is needed", { tags: ["schedule.run"] }, () => {
  assert.deepEqual(["Sonnet", "gpt 5.4 on my ChatGPT plan", "GPT-5.4 mini", "GPT-5.4 from OpenAI", "qwen3:32b", "通义千问"].map(is), ["claude/claude-sonnet-5", "chatgpt/gpt-5.4", "chatgpt/gpt-5.4-mini", "k1/gpt-5.4", "z/qwen3:32b", "z/qwen3:32b"])
  assert.throws(() => is("GPT-5.4"), /more than one.*GPT-5\.4 \(ChatGPT plan\), GPT-5\.4 \(OpenAI\)/)
  assert.throws(() => is("the model"), /no model/)
  assert.throws(() => is("GPT-5"), /no model/)
  assert.throws(() => namedModel([], "Sonnet"), /No model is set up/)
})
