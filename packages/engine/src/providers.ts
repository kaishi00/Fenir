// Where a request goes, and what is let through on the way there and back. An
// address that someone typed in can be anything, so nothing it does may hold
// Fenir up, lead a request elsewhere or put the key into an error.
import { EngineError, efforts, type Effort, type Model, type Tokens } from "./types.ts"

export const styles = ["openai", "anthropic"] as const
export type Style = (typeof styles)[number]
/** The ones that sell models by key, and how each is asked which it has. OpenRouter's plain list answers to any key, so this is the one that belongs to the key. */
export const providers = {
  openai: { name: "OpenAI", address: "https://api.openai.com/v1", list: "/models" },
  anthropic: { name: "Anthropic", address: "https://api.anthropic.com", list: "/v1/models?limit=1000" },
  google: { name: "Google", address: "https://generativelanguage.googleapis.com/v1beta", list: "/models?pageSize=1000" },
  openrouter: { name: "OpenRouter", address: "https://openrouter.ai/api/v1", list: "/models/user" },
} as const
export type Provider = keyof typeof providers
export const providerIds = Object.keys(providers) as [Provider, ...Provider[]]

export type Endpoint = {
  id: string
  /** What the person calls it. Errors start with it. */
  name: string
  /** The format, for an address of someone's own. */
  style?: Style
  /** Set for one that sells models by key. */
  provider?: Provider
  /** As `tidyAddress` gives it, or the provider's. */
  address: string
  key?: string
  /** Throws if this isn't a place to send anything. */
  check?(url: URL): Promise<void>
}

/** What people copy from a page or another program, as the start of every request. Nothing if it isn't an address. */
export function tidyAddress(typed: string, style: Style): string | undefined {
  let given = typed.trim()
  // At home there is rarely HTTPS, and anywhere else there is no reason to go without.
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(given)) {
    const host = URL.parse(`http://${given}`)?.hostname ?? ""
    given = `${/^[\d.]+$|^\[|^[^.]*$|\.(local|lan|home|internal|home\.arpa)$/.test(host) ? "http" : "https"}://${given}`
  }
  const url = URL.parse(given)
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) return undefined
  let at = url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|messages|models)$/, "")
  if (style === "anthropic") at = at.replace(/\/v1$/, "") // the library adds it
  else if (!at) at = "/v1"
  return url.origin + at
}

/** Nothing was sent, because no connection came about. */
const unreached = /\b(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|EHOSTDOWN|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|ERR_TLS_\w+|ERR_SSL_\w+|CERT_\w+|\w+_CERT(_\w+)?|\w+_SIGNATURE)\b/
/** Of those: it answered, and its certificate isn't one to trust. That stays so until someone changes something there. */
const distrusted = /\b(ERR_TLS_CERT_\w+|CERT_\w+|\w+_CERT(_\w+)?|\w+_SIGNATURE)\b/
/** Answers that say "not now": too busy, too much at once, or something broke there. */
export const passing = (status: number) => status >= 500 || [408, 425, 429].includes(status)
/** From a Retry-After header, which is a number of seconds or a date. */
export function retryAt(said: string | undefined): number | undefined {
  const at = said === undefined ? NaN : /^\d+$/.test(said) ? Date.now() + Number(said) * 1000 : Date.parse(said)
  return at > Date.now() && Number.isSafeInteger(at) ? at : undefined
}
/** For errors of which only the words are left. */
export const unreachedIn = (problem: string) => unreached.test(problem)
export const distrustedIn = (problem: string) => distrusted.test(problem)
function codeOf(e: unknown): string {
  let code = ""
  for (let at = e as { code?: unknown; cause?: unknown; errors?: unknown[] } | undefined, i = 0; at && i < 6; at = (at.cause ?? at.errors?.[0]) as typeof at, i++) if (typeof at.code === "string") code = at.code
  return code
}

/** The words in what a provider said about an error, which is usually JSON. */
export function whyIn(problem: string): string | undefined {
  try {
    const start = problem.search(/[[{]/), all = JSON.parse(problem.slice(start)), given = Array.isArray(all) ? all[0] : all, why = given.message ?? given.error?.message ?? given.error ?? given.detail
    if (typeof why === "string") return why
  } catch {}
  return undefined
}
/** What an endpoint said about an error, for people to read. */
export function said(to: Endpoint, status: number | undefined, body: string): string {
  let why = whyIn(body) ?? (status === undefined ? body : "")
  // Blanked out, a very short one would leave the rest unreadable, so then nothing is quoted.
  for (const k of to.key ? [to.key, encodeURIComponent(to.key)] : []) why = to.key!.length > 3 ? why.replaceAll(k, "[key]") : why.includes(k) ? "" : why
  why = why.replace(/\s+/g, " ").trim()
  return `${to.name} answered with an error${status === undefined ? "" : ` (${status})`}${why ? `: ${why.length > 300 ? `${why.slice(0, 300)}…` : why}` : "."}`
}

const length = (ms: number) => (ms < 120_000 ? `${Math.max(1, Math.round(ms / 1000))} seconds` : `${Math.round(ms / 60_000)} minutes`)
const mostBytes = 64 << 20

/** Google leaves the count out when it is none, so nothing is looked for there: what a tool is asked for could look like one. Whether what is read says how much of the input was cached, also when that is none. The library makes no difference between none and not a word. */
export function cacheWord(): { read(part: Uint8Array): void; said(): boolean } {
  const decoder = new TextDecoder()
  let last = "", said = false
  return {
    read(part) {
      if (said) return
      const text = last + decoder.decode(part, { stream: true })
      said = /"(?:cached_tokens|cache_read_input_tokens|prompt_cache_hit_tokens)"\s*:\s*\d/.test(text)
      last = text.slice(-60)
    },
    said: () => said,
  }
}

/** A `fetch` for one request. `found`: what was wrong with it, which the library's own errors don't say. */
export function guarded(to: Endpoint, quietMs = 4 * 60_000, most = mostBytes): { fetch: typeof fetch; found(): EngineError | undefined; saidCached(): boolean } {
  const cached = cacheWord()
  let found: EngineError | undefined
  const wrong = (e: EngineError) => (found ??= e)
  async function guardedFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const stop = new AbortController(), given = init?.signal
    let quiet: NodeJS.Timeout | undefined
    const over = () => clearTimeout(quiet)
    const heard = () => {
      over()
      quiet = setTimeout(() => stop.abort(wrong(new EngineError("failed", `${to.name} said nothing for ${length(quietMs)}.`, undefined, { passes: true }))), quietMs)
    }
    const broke = (e: unknown) => (given?.aborted ? e : wrong(unreached.test(codeOf(e))
      ? new EngineError("refused", `${to.name} can't be reached (${codeOf(e)}).`, undefined, { passes: !distrustedIn(codeOf(e)) })
      : new EngineError("failed", `The connection to ${to.name} broke.`, undefined, { passes: true })))
    // "manual" gives back the redirect itself.
    const request = new Request(input, { ...init, redirect: "manual", signal: given ? AbortSignal.any([given, stop.signal]) : stop.signal })
    // The libraries fill these in from the server's environment.
    for (const h of ["openai-organization", "openai-project", ...(to.key === undefined ? ["authorization", "x-api-key"] : [])]) request.headers.delete(h)
    try { await to.check?.(new URL(request.url)) } catch (e) { throw e instanceof EngineError ? wrong(e) : e }
    heard()
    let res: Response
    try { res = await globalThis.fetch(request) } catch (e) { over(); throw broke(e) }
    const refuse = (why: string) => { over(); void res.body?.cancel().catch(() => {}); throw wrong(new EngineError("refused", why)) }
    if (res.status >= 300 && res.status < 400) refuse(`${to.name} sends every request on to another address, and Fenir doesn't follow. Use the address where it ends.`)
    if (res.ok && res.headers.get("content-type")?.startsWith("text/html")) refuse(`${to.name} answered with a web page, not a model. Check the address.`)
    const reader = res.body?.getReader()
    let size = 0
    const body = reader && new ReadableStream<Uint8Array>({
      async pull(c) {
        try {
          const { done, value } = await reader.read()
          if (done) { over(); return c.close() }
          heard()
          if ((size += value.length) > most) throw wrong(new EngineError("failed", `${to.name} sent more than an answer can hold.`))
          cached.read(value)
          c.enqueue(value)
        } catch (e) {
          over()
          void reader.cancel().catch(() => {})
          c.error(broke(e))
        }
      },
      cancel(why) { over(); return reader.cancel(why) },
    })
    if (res.ok) return new Response(body ?? null, res)
    const why = await new Response(body ?? null).text().catch(() => "")
    // A clear no, also when its reason breaks off. After an error of its own, nobody knows how far it got.
    throw (found = new EngineError(res.status < 500 ? "refused" : "failed", said(to, res.status, why), res.status, { passes: passing(res.status), until: retryAt(res.headers.get("retry-after") ?? undefined) }))
  }
  return { fetch: guardedFetch as typeof fetch, found: () => found, saidCached: () => to.provider !== "google" && cached.said() }
}

/** Whether a provider can say later what a request took. OpenAI only does for answers it stores, and Fenir has it store none. */
export const looksUp = (to: Endpoint) => to.provider === "openrouter" || to.style === "openai" && URL.parse(to.address)?.origin === "https://openrouter.ai"
/** Asks OpenRouter for the counts of one request. */
export async function lookedUp(to: Endpoint, id: string, signal: AbortSignal): Promise<Tokens | undefined> {
  const { fetch } = guarded(to, 15_000, 1 << 20)
  let given: Record<string, unknown> | undefined
  try {
    const res = await fetch(`${to.address}/generation?id=${encodeURIComponent(id)}`, { headers: { "user-agent": "fenir", ...(to.key === undefined ? {} : { authorization: `Bearer ${to.key}` }) }, signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) })
    given = (await res.json() as { data?: Record<string, unknown> } | null)?.data
  } catch (e) {
    if (e instanceof EngineError && e.status === 404) return undefined // it takes a moment until it is there
    throw e
  }
  const count = (name: string) => (Number.isSafeInteger(given?.[name]) && (given![name] as number) >= 0 ? given![name] as number : null)
  // Its own counts are the provider's. The others are made with one tokenizer for all models. A zero is one that nobody counted.
  const input = count("native_tokens_prompt"), output = count("native_tokens_completion")
  return input && output ? { input, output, cached: count("native_tokens_cached") } : undefined
}

/** A provider's word for how much a model thinks. */
export const effortOf = (x: unknown): Effort | undefined => (x === "none" ? "off" : efforts.find((e) => e === x))
export const effortsOf = (all: unknown[]): Effort[] => all.flatMap((x) => effortOf(x) ?? [])

/** What a provider's list says about how much a model thinks. OpenAI's and Google's say nothing of it. */
function thinks(provider: Provider, m: Record<string, any>): Pick<Model, "efforts" | "effort"> {
  if (provider === "openrouter" && m.reasoning) {
    // `default_effort` is for once it thinks. Whether it does by itself isn't always said. Null takes every effort, and one that says nothing of them takes none.
    const { supported_efforts: some, default_effort, default_enabled, mandatory } = m.reasoning, effort = default_enabled === false ? "off" : mandatory || default_enabled ? effortOf(default_effort) : undefined
    return { efforts: Array.isArray(some) ? effortsOf(some) : some === null ? efforts.filter((e) => e !== "off" || !mandatory) : [], ...(effort ? { effort } : {}) }
  }
  if (provider === "anthropic" && m.capabilities?.effort)
    return { efforts: efforts.filter((e) => (e === "off" ? m.capabilities.thinking?.types?.disabled : m.capabilities.effort[e])?.supported) }
  return {}
}

/** Asks which models there are. It costs nothing anywhere. */
export async function listed(to: Endpoint, signal: AbortSignal, withinMs = 15_000): Promise<Model[]> {
  const { fetch } = guarded(to, withinMs, 8 << 20), late = AbortSignal.timeout(withinMs), key = to.key
  const headers: Record<string, string> = { "user-agent": "fenir", accept: "application/json" }, format = to.provider ?? to.style
  if (format === "anthropic") headers["anthropic-version"] = "2023-06-01"
  if (key !== undefined) Object.assign(headers, format === "anthropic" ? { "x-api-key": key } : format === "google" ? { "x-goog-api-key": key } : { authorization: `Bearer ${key}` })
  const none = () => new EngineError("no-list", `${to.name} doesn't say which models it has. Type in their names.`)
  let text: string
  try {
    const res = await fetch(`${to.address}${providers[format!].list}`, { headers, signal: AbortSignal.any([signal, late]) })
    text = await res.text()
  } catch (e) {
    signal.throwIfAborted()
    if (late.aborted) throw new EngineError("refused", `${to.name} didn't answer within ${length(withinMs)}.`)
    if (e instanceof EngineError && !to.provider && [404, 405, 501].includes(e.status!)) throw none()
    throw e
  }
  let all: unknown
  try { const given = JSON.parse(text); all = given.data ?? (format === "google" ? given.models : undefined) } catch {}
  if (!Array.isArray(all)) throw to.provider ? new EngineError("failed", `${to.name} gave a list of models that Fenir can't read.`) : none()
  const models = new Map<string, Model>()
  for (const given of all as Record<string, unknown>[]) {
    if (!given) continue
    const m = format === "google" ? { id: String(given.name).replace(/^models\//, ""), name: given.displayName } as Record<string, unknown> : given
    if (typeof m.id !== "string" || !m.id) continue
    const name = [m.display_name, m.name].find((n) => typeof n === "string" && n) as string | undefined
    // Each kind of server has a word of its own for it.
    const size = (n: unknown) => (Number.isSafeInteger(n) && (n as number) > 0 ? (n as number) : undefined), route = size((m.top_provider as Record<string, unknown> | null | undefined)?.context_length)
    const most = [m.max_input_tokens, given.inputTokenLimit, m.context_length, m.max_model_len, m.max_context_length].map(size).find((n) => n !== undefined), context = most && route ? Math.min(most, route) : most
    models.set(m.id, { id: m.id, name: name ?? m.id, ...(context ? { context } : {}), ...(((m.architecture as Record<string, unknown> | undefined)?.input_modalities as unknown[] | undefined)?.includes?.("audio") ? { hears: true as const } : {}), ...(to.provider ? thinks(to.provider, given) : {}) })
  }
  return [...models.values()]
}
