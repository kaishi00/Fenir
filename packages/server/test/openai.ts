// OpenAI's sign-in and model service, played by the test. Every token it gives
// out holds the word "secret", so a test can look for one anywhere.
import assert from "node:assert/strict"
import type { TestContext } from "node:test"

export type Sent = { url: string; body: any; token?: string; session?: string }
type Reply = Response | Promise<Response>

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

/** One whole answer of the model, in the pieces it is streamed in. */
export function says(output: any[], usage = { input_tokens: 30, output_tokens: 5, total_tokens: 35, input_tokens_details: { cached_tokens: 20 } }): Response {
  const events: any[] = [{ type: "response.created", response: { id: "r1", status: "in_progress" } }]
  for (const [output_index, item] of output.entries()) events.push({ type: "response.output_item.added", output_index, item }, { type: "response.output_item.done", output_index, item })
  events.push({ type: "response.completed", response: { id: "r1", status: "completed", output, usage } })
  return new Response(events.map((e, sequence_number) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number })}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })
}
/** An answer that arrives in these pieces. With `breaks`, the connection ends after them, as an error or as if nothing was wrong, or nothing more ever comes. */
export function streams(pieces: string[], breaks?: "error" | "quietly" | "never"): Response {
  const item = words(pieces.join(""))
  const events: any[] = [
    { type: "response.created", response: { id: "r1", status: "in_progress" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "m1", part: { type: "output_text", text: "", annotations: [] } },
    ...pieces.map((delta) => ({ type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "m1", delta })),
  ]
  if (!breaks) events.push({ type: "response.output_item.done", output_index: 0, item }, { type: "response.completed", response: { id: "r1", status: "completed", output: [item], usage: { input_tokens: 30, output_tokens: 5, total_tokens: 35, input_tokens_details: { cached_tokens: 20 } } } })
  const lines = events.map((e, sequence_number) => `event: ${e.type}\ndata: ${JSON.stringify({ ...e, sequence_number })}\n\n`)
  const body = new ReadableStream({ pull(c) {
    const next = lines.shift()
    if (next) c.enqueue(new TextEncoder().encode(next))
    else if (breaks === "error") c.error(new TypeError("terminated"))
    else if (breaks !== "never") c.close()
  } })
  return new Response(body, { headers: { "content-type": "text/event-stream" } })
}
export const words = (text: string) => ({ type: "message", id: "m1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] })
export const thought = { type: "reasoning", id: "rs1", summary: [], encrypted_content: "sealed-thought" }
export const call = (name: string, input: object) => ({ type: "function_call", id: "fc1", call_id: "call1", name, arguments: JSON.stringify(input), status: "completed" })

/** What the plan offers. One is hidden, and one is too new for Pi. */
export const offered = [["gpt-6.3-astra", "list"], ["gpt-5.5", "hide"], ["gpt-99", "list"], ["gpt-6.2-sol", "list"]].map(([slug, visibility]) => ({ slug, visibility, display_name: slug!.toUpperCase() }))

export function openai(t: TestContext, change: { token?: (body: URLSearchParams, n: number) => Reply; model?: (body: any, n: number) => Reply; models?: () => Reply; revoke?: () => Reply; endpoint?: string } = {}) {
  const sent: Sent[] = []
  const renewals: string[] = []
  /** Held as the real fetch does. Nothing else keeps a request, and once it is cleaned up, its signal never says that it was given up on. */
  const waiting = new Set<Request>()
  let made = 0, asked = 0
  const real = globalThis.fetch
  t.mock.method(globalThis, "fetch", async (input: any, init: any) => {
    const url = input instanceof Request ? input.url : String(input)
    if (new URL(url).hostname === "127.0.0.1") return real(input, init)
    const request = new Request(input, init)
    const raw = await request.text()
    const token = request.headers.get("authorization")?.replace("Bearer ", "")
    const body = url.includes("/oauth/") ? Object.fromEntries(new URLSearchParams(raw)) : raw ? JSON.parse(raw) : undefined
    sent.push({ url, body, ...(token ? { token } : {}), ...(request.headers.has("session-id") ? { session: request.headers.get("session-id")! } : {}) })
    if (url.endsWith("/openid-configuration")) return json({ revocation_endpoint: change.endpoint ?? "https://auth.openai.com/api/accounts/oauth/revoke" })
    if (url.endsWith("/oauth/revoke")) return change.revoke?.() ?? json({})
    if (url.endsWith("/oauth/token")) {
      if (body.grant_type === "refresh_token") renewals.push(body.refresh_token)
      const n = ++made
      return change.token?.(new URLSearchParams(raw), n) ?? json({
        access_token: `access-secret-${n}`, refresh_token: `refresh-secret-${n}`, id_token: `id-secret-${n}`,
        expires_in: 3600, scope: "openid chatgpt.tokens.use.direct",
      })
    }
    const { signal } = request, given = Promise.withResolvers<never>()
    signal.addEventListener("abort", () => given.reject(signal.reason), { once: true })
    const answered = (r: Reply) => { waiting.add(request); return Promise.race([r, given.promise]).finally(() => waiting.delete(request)) }
    if (url === "https://api.openai.com/v1/responses") return answered(change.model?.(body, ++asked) ?? says([words("Hello")]))
    if (url === "https://api.openai.com/v1/models") return answered(change.models?.() ?? json({ models: offered }))
    assert.fail(`The test has no answer for ${url}`)
  })
  return { sent, renewals, asks: () => sent.filter((s) => s.url.endsWith("/responses")) }
}

/** Where the browser ends up after the person agreed. */
export function agreed(url: string, change: Record<string, string> = {}): string {
  const at = new URL(url).searchParams
  return `${at.get("redirect_uri")}?${new URLSearchParams({ code: "code-secret", state: at.get("state")!, client_id: "client-1", ...change })}`
}
