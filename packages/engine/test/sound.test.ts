// What each provider gets of a recording, in its own form. The library knows only pictures.
import assert from "node:assert/strict"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import { EngineError, openEndpoint, type Message, type Provider } from "../src/pi.ts"

const data = Buffer.from("a sound").toString("base64"), sound = { read: async () => data, about: "You also hear it." }, gone = { read: async () => undefined, about: "Nobody hears this." }, picture = { type: "image/jpeg", read: async () => "AAAA" }
async function asked(t: TestContext, provider: Provider, model: string, messages: Message[]): Promise<any> {
  let body: any
  const server = http.createServer(async (req, res) => { let s = ""; for await (const c of req) s += c; body = JSON.parse(s); res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: 400, message: "Audio input is not supported by this model." } })) }).listen(0, "127.0.0.1")
  await new Promise((r) => server.once("listening", r))
  t.after(() => server.close())
  const e = openEndpoint({ id: provider, name: provider, style: "openai", provider, key: "k", address: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } as Parameters<typeof openEndpoint>[0])
  await assert.rejects(e.ask({ model, system: "", messages, tools: [{ name: "listen", description: "", input: { type: "object", properties: {} } }], signal: AbortSignal.timeout(10_000), write() {}, heard() {} }), (x: EngineError) => x.reason === "refused" && /Audio input/.test(x.message))
  return body
}
const kept = JSON.stringify({ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "listen", arguments: {} }], api: "openai-responses", provider: "x", model: "x", stopReason: "toolUse", timestamp: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } })
const all: Message[] = [{ from: "person", text: "Listen", pictures: [picture], sounds: [sound, gone] }, { from: "model", kept }, { from: "tool", call: "c1", name: "listen", text: "Here", sounds: [{ read: sound.read }] }]
const bare = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (["cache_control", "detail", "prompt_cache_breakpoint"].includes(k) ? undefined : v)))

test("OpenAI", async (t) => {
  const { input } = await asked(t, "openai", "gpt-6.3-astra", all), heard = { type: "input_audio", audio_url: `data:audio/mpeg;base64,${data}` }
  assert.deepEqual(bare(input.find((m: any) => m.role === "user").content), [{ type: "input_image", image_url: "data:image/jpeg;base64,AAAA" }, heard, { type: "input_text", text: "Listen\n\nYou also hear it." }])
  assert.deepEqual(bare(input.find((m: any) => m.type === "function_call_output").output), [{ type: "input_text", text: "Here" }, heard])
})
test("Google", async (t) => {
  const { contents } = await asked(t, "google", "gemini-3-flash-preview", all), heard = { inlineData: { mimeType: "audio/mpeg", data } }
  assert.deepEqual(contents[0].parts, [{ inlineData: { mimeType: "image/jpeg", data: "AAAA" } }, heard, { text: "Listen\n\nYou also hear it." }])
  const at = contents.findIndex((c: any) => c.parts.some((p: any) => p.functionResponse))
  assert.equal(contents[at].parts[0].functionResponse.parts, undefined)
  assert.deepEqual(contents[at + 1], { role: "user", parts: [{ text: "From the tool result:" }, heard] })
})
test("OpenRouter", async (t) => {
  const { messages } = await asked(t, "openrouter", "google/gemini-3-flash-preview", all), heard = { type: "input_audio", input_audio: { data, format: "mp3" } }
  const users = messages.filter((m: any) => m.role === "user").map((m: any) => bare(m.content))
  assert.deepEqual(users, [[{ type: "image_url", image_url: { url: "data:image/jpeg;base64,AAAA" } }, heard, { type: "text", text: "Listen\n\nYou also hear it." }], [{ type: "text", text: "From the tool result:" }, heard]])
})
