// Stands between Fenir and api.openai.com. It changes only how a task's request is laid out and which model gets it, and writes down
// what each request took. Everything else is Fenir's own request, as its adapter made it.
import fs from "node:fs"
const url = "https://api.openai.com/v1/responses"
const text = (item) => typeof item?.content === "string" ? item.content : (item?.content ?? []).map((c) => c.text ?? "").join("")
export const size = (x) => Math.ceil(Buffer.byteLength(JSON.stringify(x)) / 3.6)
const goalAt = "\n\n# The task\n\n", askedAt = "\n\n# What the person had asked for, in their own words\n\n"
const developer = (t) => ({ role: "developer", content: t }), user = (t) => ({ role: "user", content: [{ type: "input_text", text: t }] })
/** Whether it is a task's, and what it is told. */
export function taskOf(body) {
  const d = body.input.find((i) => i.role === "developer" && text(i).includes(goalAt))
  if (!d) return undefined
  const t = text(d), a = t.indexOf(goalAt), b = t.lastIndexOf(askedAt)
  return { item: d, core: t.slice(0, a), goal: t.slice(a + goalAt.length, b < 0 ? undefined : b), asked: b < 0 ? "" : t.slice(b) }
}
/** `layout`: today, group or fork. `parent`: the request that started the tasks. `brief`: what all tasks of the group are told. */
export function laidOut(body, { layout, model, parent, brief, key }) {
  const t = taskOf(body)
  if (!t) return body
  const b = { ...body, ...(model ? { model } : {}) }
  if (layout === "today") return b
  const at = body.input.indexOf(t.item), before = body.input.slice(0, at), after = body.input.slice(at + 1)
  if (layout === "group" || layout === "docs") return { ...b, prompt_cache_key: key, input: [...before, developer(`${t.core}\n\n# What all tasks of this group need to know\n\n${brief}${t.asked}`), user(`<from-fenir>\n# Your task\n\n${t.goal}\n</from-fenir>`), ...after] }
  const { tools, tool_choice, ...rest } = b
  return { ...rest, prompt_cache_key: parent.prompt_cache_key, ...(parent.tools ? { tools: parent.tools } : {}), input: [...parent.input, ...before, developer(`From here on you are no longer in that chat with the person. ${t.core.slice(t.core.indexOf("You are"))}\n\n- Above is the chat that this task came from, to look things up in. Work only on the task below, with the tools that were given last. Don't start tasks and don't use the chat's other tools.\n\n# The task\n\n${t.goal}`), ...after] }
}
const events = (raw) => raw.split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)))
export const endOf = (raw) => events(raw).findLast((e) => /^response\.(completed|incomplete|failed)$/.test(e.type))?.response
export function openWire({ log, most, real = globalThis.fetch, spent = 0 }) {
  const w = { spent, held: 0, plan: () => ({}), replay: () => undefined, onRaw() {}, before: async () => {}, asks: new Map(), stopped: false }
  globalThis.fetch = async (input, init) => {
    const at = input instanceof Request ? input.url : String(input)
    if (new URL(at).hostname === "127.0.0.1") return real(input, init)
    if (at !== url) { if (at.startsWith("https://api.openai.com/v1/models")) return w.models ? w.models() : real(input, init); throw new Error("The lab reaches only the model.") }
    const request = new Request(input, init), given = JSON.parse(await request.text()), own = w.asks.get(request.headers.get("x-lab")), t = own ? undefined : taskOf(given), plan = own ?? w.plan(given, t), who = plan.who ?? (t ? "task" : "chat")
    const canned = own ? undefined : w.replay(given, t)
    if (canned instanceof Response) return canned
    if (canned) { w.onRaw(given, given, canned, t); return new Response(canned, { headers: { "content-type": "text/event-stream" } }) }
    const body = t ? laidOut(given, plan) : given
    const could = size(body) + 6000
    if (w.stopped || w.spent + w.held + could > most) { w.stopped = true; fs.appendFileSync(log, `${JSON.stringify({ ...plan.note, who, stopped: true, spent: w.spent })}\n`); return new Response(JSON.stringify({ error: { message: "The lab's limit is reached.", code: "lab_limit" } }), { status: 400, headers: { "content-type": "application/json" } }) }
    w.held += could
    let begun = 0, first, wrote, res, raw = ""
    const done = () => {
      w.held -= could
      const r = endOf(raw), u = r?.usage, d = u?.input_tokens_details ?? {}
      const took = u ? u.input_tokens + u.output_tokens : res?.ok ? could : 0
      w.spent += took
      fs.appendFileSync(log, `${JSON.stringify({ ...plan.note, who, goal: t?.goal.slice(0, 60), model: body.model, key: body.prompt_cache_key?.slice(0, 6), at: Math.round(performance.timeOrigin + begun), status: res?.status, first: first && Math.round(first - begun), wrote: wrote && Math.round(wrote - begun), ms: Math.round(performance.now() - begun), items: body.input.length, input: u?.input_tokens, cached: d.cached_tokens, written: d.cache_write_tokens, output: u?.output_tokens, reasoning: u?.output_tokens_details?.reasoning_tokens, calls: r?.output?.filter((o) => o.type === "function_call").map((o) => o.name), ...(u || !raw ? {} : { said: raw.slice(0, 300) }), spent: w.spent })}\n`)
      if (!own) w.onRaw(given, body, raw, t); plan.done?.()
    }
    try {
      if (!own) await w.before(given, t, plan)
      begun = performance.now()
      const headers = new Headers(request.headers); headers.delete("content-length"); headers.delete("x-lab")
      if (t && plan.layout !== "today") { headers.set("session-id", body.prompt_cache_key); headers.set("x-client-request-id", body.prompt_cache_key) }
      res = await (w.model ? w.model(body, t) : real(url, { method: "POST", headers, body: JSON.stringify(body), signal: request.signal, redirect: "error" }))
      if (!w.heads) { w.heads = [...res.headers].filter(([k]) => /limit|usage|quota|codex|plan|remaining|credit/i.test(k)).map(([k, x]) => (/state|token|key|id$/i.test(k) ? [k] : [k, x])); fs.appendFileSync(log, `${JSON.stringify({ headers: w.heads })}\n`) }
      const read = new TextDecoder()
      return new Response(res.body.pipeThrough(new TransformStream({
        transform(part, c) { first ??= performance.now(); raw += read.decode(part, { stream: true }); if (!wrote && /response\.(output_text|function_call_arguments)\.delta/.test(raw)) wrote = performance.now(); c.enqueue(part) },
        flush: done,
      })), { status: res.status, headers: res.headers })
    } catch (e) { fs.appendFileSync(log, `${JSON.stringify({ ...plan.note, who, failed: String(e.message).slice(0, 200) })}\n`); w.held -= could; plan.done?.(); throw e }
  }
  return w
}
