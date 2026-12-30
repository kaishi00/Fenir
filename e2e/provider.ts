// A model service of its own, in the formats of OpenAI (both of them), Anthropic
// and Google, and with OpenRouter's list of what a key can use. It does
// what the last message says, so that a test decides how an answer goes:
// Any other text comes back as it is, with `paced` as slowly as after "slow".
//   say <text>       in pieces of 5 characters
//   slow <text>      the same, with 50 ms between them
//   hang             it takes the request and never answers
//   end early <text> closes the socket halfway
//   stop early <text> ends the connection halfway, as if all was well
//   no count <text>  an answer without token counts
//   fail, busy, refuse   answers 500, 429 or 401, and says the key back
//   go away          closes the socket before it answers
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { setTimeout as pause } from "node:timers/promises"

export type Asked = { style: "openai" | "responses" | "anthropic" | "google"; key: string | undefined; text: string; body: any }

export async function provider(o: { key?: string; slowMs?: number; paced?: boolean } = {}) {
  const p = {
    /** Every request for an answer, and how often it was asked which models it has. */
    asked: [] as Asked[], looks: 0,
    models: [{ id: "small", display_name: "Small", max_input_tokens: 32_000 }, { id: "large", display_name: "Large", max_input_tokens: 200_000 }] as object[],
    /** How long it takes to say which. */
    listMs: 0,
    /** Answers every request with an error 503. */
    down: false,
    /** Until this is over, nobody hears which models it has. */
    held: undefined as Promise<void> | undefined,
    /** The key it takes. Without one it takes any, and none. */
    key: o.key,
    /** How many answers it is writing. */
    writing: 0,
    /** For OpenAI's format. Anthropic's is the same without /v1. */
    address: "",
    /** Where each provider is, for a server that thinks it is the real one. */
    providers: {} as Record<"openai" | "anthropic" | "google" | "openrouter", string>,
    close: async () => {},
  }

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url!, "http://provider")
    const style = "anthropic-version" in req.headers ? "anthropic" : pathname.startsWith("/v1beta/") ? "google" : pathname === "/v1/responses" ? "responses" : "openai"
    const key = style === "anthropic" || style === "google" ? req.headers[style === "google" ? "x-goog-api-key" : "x-api-key"] as string | undefined : /^Bearer (.*)$/.exec(req.headers.authorization ?? "")?.[1]
    const json = (status: number, body: object) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)) }
    const no = (status: number, message: string) => json(status, { type: "error", error: { type: "error", message } })
    let raw = ""
    for await (const part of req) raw += part
    const wrongKey = p.key !== undefined && key !== p.key
    if (["/v1/models", "/v1/models/user", "/v1beta/models"].includes(pathname)) {
      p.looks++
      await p.held
      if (p.listMs) await pause(p.listMs)
      return p.down ? no(503, "Down for repairs") : wrongKey ? no(401, `Incorrect API key provided: ${key}`) : json(200, style === "google" ? { models: p.models.map((m: any) => ({ name: `models/${m.id}`, displayName: m.display_name, inputTokenLimit: m.context_length })) } : { data: p.models })
    }
    if (pathname === "/v1/generation") return wrongKey ? no(401, "No") : json(200, { data: { native_tokens_prompt: 20, native_tokens_completion: 7, native_tokens_cached: 5 } })
    const model = /^\/v1beta\/models\/([^/]+):streamGenerateContent$/.exec(pathname)?.[1]
    if (req.method !== "POST" || !(model || pathname === { openai: "/v1/chat/completions", responses: "/v1/responses", anthropic: "/v1/messages", google: "" }[style])) return no(404, "There is nothing here")

    const body = JSON.parse(raw), turn = (body.messages ?? body.input ?? body.contents).findLast((m: any) => m.role === "user"), last = turn.content ?? turn.parts
    const text: string = typeof last === "string" ? last : last.map((c: any) => c.text).join("")
    p.asked.push({ style, key, text, body })
    if (p.down) return no(503, "Down for repairs")
    if (wrongKey) return no(401, `Incorrect API key provided: ${key}`)
    const [, how = "say", given] = /^(?:(say|slow|hang|end early|stop early|no count|fail|busy|refuse|go away)\b ?)?([^]*)$/.exec(text)!
    if (how === "fail") return no(500, `Something broke for ${key}`)
    if (how === "busy") return no(429, "Too many requests")
    if (how === "refuse") return no(401, `Incorrect API key provided: ${key}`)
    if (how === "go away") return void res.destroy()
    if (how === "hang") return

    const early = how.endsWith("early"), letters = [...(given || "This breaks off")], id = `answer-${p.asked.length}`
    const input = 20, output = Math.ceil(letters.length / 4), counts = how !== "no count"
    const send = (event: any) => res.write(`${style === "anthropic" ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`)
    const chunk = (delta: object, finish: string | null = null) => ({ id, object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, finish_reason: finish }] })
    p.writing++
    res.on("close", () => { p.writing-- })
    res.writeHead(200, { "content-type": "text/event-stream" })
    const part = { type: "output_text", text: letters.join(""), annotations: [] }, item = { type: "message", id: "said", role: "assistant", status: "completed", content: [part] }
    if (style === "openai") send(chunk({ role: "assistant", content: "" }))
    else if (style === "responses") {
      send({ type: "response.created", response: { id, status: "in_progress" } })
      send({ type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } })
    } else if (style === "anthropic") {
      send({ type: "message_start", message: { id, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: counts ? { input_tokens: input - 5, cache_read_input_tokens: 5, output_tokens: 1 } : { input_tokens: 0, output_tokens: 0 } } })
      send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })
    }
    for (let i = 0; i < letters.length; i += 5) {
      if ((how === "slow" || o.paced) && i) await pause(o.slowMs ?? 50)
      if (res.destroyed) return
      const piece = letters.slice(i, i + 5).join("")
      send(style === "openai" ? chunk({ content: piece })
        : style === "responses" ? { type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "said", delta: piece }
        : style === "google" ? { responseId: id, candidates: [{ index: 0, content: { role: "model", parts: [{ text: piece }] } }] } : { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: piece } })
    }
    if (how === "stop early") return void res.end()
    if (early) return void setTimeout(() => res.destroy(), 20) // what was written gets there first
    if (style === "openai") {
      send(chunk({}, "stop"))
      if (counts && body.stream_options?.include_usage) send({ id, object: "chat.completion.chunk", model: body.model, choices: [], usage: { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, prompt_tokens_details: { cached_tokens: 5 } } })
      return void res.end("data: [DONE]\n\n")
    }
    if (style === "responses") {
      send({ type: "response.output_item.done", output_index: 0, item })
      send({ type: "response.completed", response: { id, status: "completed", output: [item], ...(counts ? { usage: { input_tokens: input, output_tokens: output, total_tokens: input + output, input_tokens_details: { cached_tokens: 5 } } } : {}) } })
      return void res.end()
    }
    if (style === "google") {
      send({ responseId: id, candidates: [{ index: 0, content: { role: "model", parts: [{ text: "" }] }, finishReason: "STOP" }], ...(counts ? { usageMetadata: { promptTokenCount: input, candidatesTokenCount: output, totalTokenCount: input + output, cachedContentTokenCount: 5 } } : {}) })
      return void res.end()
    }
    send({ type: "content_block_stop", index: 0 })
    send({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: counts ? output : 0 } })
    send({ type: "message_stop" })
    res.end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  p.address = `${root}/v1`
  p.providers = { openai: p.address, anthropic: root, google: `${root}/v1beta`, openrouter: p.address }
  p.close = async () => { if (!server.listening) return; const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed }
  return p
}
export type Provider = Awaited<ReturnType<typeof provider>>
