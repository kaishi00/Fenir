// Asks a search service. Each has the same shape, and gets the bot's words and
// nothing else: no name, address or ID of a person, a chat or this household.
import { Refused } from "../commands.ts"
import { tidy } from "./open.ts"

/** `goal`: what the bot wants to find out, in a sentence. `words`: searches of a few words, the best one first. */
export type Search = { goal: string; words: string[] }
/** `date`: when the page says it is from. */
export type Hit = { title: string; address: string; text: string; date?: string }
/** `session`: Parallel's own ID for searches that belong together, for the next one in the same chat. */
export type Found = { hits: Hit[]; session?: string }
export type Service = {
  /** Exactly the words that are sent. */
  sent(s: Search): string
  search(s: Search, signal: AbortSignal, session?: string): Promise<Found>
}

const longestMs = 10_000, mostBytes = 2 * 2 ** 20
export const parallelAt = "https://mcp.parallel.ai/mcp?tools=web_search"

const text = (x: unknown): string => (typeof x === "string" ? x : "")
const fields = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? x as Record<string, unknown> : {})
const parsed = (x: string): unknown => { try { return JSON.parse(x) } catch { return undefined } }
/** What a service says of itself, for the bot or the owner to read. */
const said = (x: unknown): string => { const it = text(x).replace(/[\p{Cc}\s]+/gu, " ").replaceAll("<", "(").trim(); return it && `: “${it.length > 300 ? `${it.slice(0, 300).toWellFormed()}…` : it}”` }

/** All that comes, or as much as `enough` wants: it is given what there is so far, and whether that is all. */
async function body<T>(res: Response, enough: (all: string, over: boolean) => T | undefined): Promise<T | undefined> {
  const decoder = new TextDecoder()
  let all = "", size = 0
  for await (const part of res.body ?? []) {
    if ((size += part.length) > mostBytes) throw new Refused("The search service sent far more than an answer.")
    all += decoder.decode(part, { stream: true })
    const got = enough(all, false)
    if (got !== undefined) return got
  }
  return enough(all + decoder.decode(), true)
}
const whole = async (res: Response): Promise<string> => (await body(res, (all, over) => (over ? all : undefined)))!

/** The message with this ID in a stream of events, where others can come first and one can be over several lines. The stream can stay open after it. */
function inEvents(id: number) {
  let from = 0
  return (all: string, over: boolean): Record<string, unknown> | undefined => {
    for (;;) {
      const end = /\r?\n\r?\n|\r\r/g
      end.lastIndex = from
      const at = end.exec(all)
      if (!at && !over) return undefined
      const data = all.slice(from, at?.index).split(/\r\n|\n|\r/).flatMap((l) => /^data: ?(.*)$/.exec(l)?.[1] ?? []).join("\n"), m = fields(parsed(data))
      if (m.id === id && (m.result || m.error)) return m
      if (!at) return undefined
      from = end.lastIndex
    }
  }
}

/** One request to a service. What goes wrong on the way is told in its name. A redirect is refused, since a key could go along. */
export async function asked<T>(name: string, address: string, init: RequestInit, signal: AbortSignal, ms: number, read: (res: Response) => Promise<T>): Promise<T> {
  const late = AbortSignal.timeout(ms)
  try {
    return await read(await fetch(address, { ...init, headers: { "user-agent": "Fenir", ...init.headers }, redirect: "error", signal: AbortSignal.any([signal, late]) }))
  } catch (e) {
    if (signal.aborted) throw signal.reason
    if (e instanceof Refused) throw e
    throw new Refused(late.aborted ? `${name} didn't answer within ${ms / 1000} seconds. This may have counted all the same.` : `${name} couldn't be reached.`)
  }
}
const hit = (address: unknown, title: unknown, about: string, date: unknown): Hit[] => {
  const at = tidy(text(address))
  return at === undefined ? [] : [{ address: at, title: text(title).replace(/\s+/g, " ").trim() || new URL(at).host, text: about.trim(), ...(/^\d{4}-\d\d-\d\d/.test(text(date)) ? { date: text(date).slice(0, 10) } : {}) }]
}

/** https://docs.parallel.ai/integrations/mcp/quickstart. One message of MCP, which needs none before it there. */
export function parallel(key: string | undefined, o: { at?: string | undefined; ms?: number | undefined } = {}): Service {
  const name = "Parallel", id = 1
  return {
    sent: ({ goal, words }) => [goal, ...words].join("\n"),
    search: ({ goal, words }, signal, session) => asked(name, o.at ?? parallelAt, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(key === undefined ? {} : { authorization: `Bearer ${key}` }) },
      // With a key the tool has no `session_id`, and refuses what it doesn't know.
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "web_search", arguments: { objective: goal, search_queries: words, ...(key === undefined && session !== undefined ? { session_id: session } : {}) } } }),
    }, signal, o.ms ?? longestMs, async (res) => {
      if (!res.ok) {
        const all = fields(parsed(await whole(res))), why = said(fields(all.error).message ?? all.message ?? all.error)
        if (res.status === 429) throw new Refused(`${name} doesn't take more searches for now${why}.${key === undefined ? " A key of their own for Parallel, which the owner can add in Fenir's settings, has more." : ""}`)
        if (res.status === 401 || res.status === 403) throw new Refused(`${name} refused ${key === undefined ? "this" : "the key"}${why}.`)
        throw new Refused(`${name} answered with the error ${res.status}${why}.`)
      }
      const m = /^text\/event-stream\b/i.test(res.headers.get("content-type") ?? "") ? await body(res, inEvents(id)) : fields(parsed(await whole(res)))
      if (m?.error) throw new Refused(`${name} refused this${said(fields(m.error).message)}.`)
      const result = fields(m?.result), first = Array.isArray(result.content) ? text(fields(result.content[0]).text) : ""
      if (result.isError) throw new Refused(`${name} refused this${said(first)}.`)
      const got = fields(result.structuredContent ?? parsed(first))
      if (!Array.isArray(got.results)) throw new Refused(`${name} gave an answer that can't be read.`)
      const next = key === undefined ? text(got.session_id) : ""
      return { hits: got.results.map(fields).flatMap((r) => hit(r.url, r.title, Array.isArray(r.excerpts) ? r.excerpts.map(text).filter(Boolean).join("\n\n") : "", r.publish_date)), ...(next ? { session: next } : {}) }
    }),
  }
}

/** https://docs.searxng.org/dev/search_api.html. `address`: the owner's, which may be inside the home. */
export function searxng(address: string, o: { ms?: number | undefined } = {}): Service {
  const name = "SearXNG", sent = ({ words }: Search) => words[0]!
  return {
    sent,
    search: (s, signal) => asked(name, `${address}/search?${new URLSearchParams({ q: sent(s), format: "json" })}`, { headers: { accept: "application/json" } }, signal, o.ms ?? longestMs, async (res) => {
      if (res.status === 403) throw new Refused(`${name} doesn't give its results as JSON. Add "json" to "formats" under "search" in its settings.yml, and restart it.`)
      if (!res.ok) throw new Refused(`${name} answered with the error ${res.status}.`)
      const got = fields(parsed(await whole(res)))
      if (!Array.isArray(got.results)) throw new Refused(`${name} gave an answer that can't be read. Check that the address is right.`)
      const silent = Array.isArray(got.unresponsive_engines) ? got.unresponsive_engines.flatMap((e) => (Array.isArray(e) ? text(e[0]) || [] : [])) : []
      if (!got.results.length && silent.length) throw new Refused(`None of ${name}'s engines answered${said(silent.join(", "))}.`)
      return { hits: got.results.map(fields).flatMap((r) => hit(r.url, r.title, text(r.content), r.publishedDate)) }
    }),
  }
}
