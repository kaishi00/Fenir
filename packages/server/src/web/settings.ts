// What the owner set for the web: whether bots may search, with which service,
// and how much. All of it counts from the next search or page on. How often each
// person searched is counted by day, without words.
import type { Web } from "@fenir/protocol"
import { endOf, wrongKey } from "../accounts.ts"
import { Refused } from "../commands.ts"
import { dayIn } from "../days.ts"
import { networkOf } from "@fenir/home"
import { transaction, type Server } from "../storage.ts"
import { drawn, type Drawn } from "./firecrawl.ts"
import { parallel, searxng, type Found, type Search, type Service } from "./search.ts"

export const webNote = "Parallel gets what a bot searches for, and may train its models on it. It doesn't get who asked. Its free search needs no account and has a limit that it doesn't publish."

/** How many browsers of bots run at once on Fenir's computer: as many as fit well into its memory, a number, or as many as there is memory for. */
export type Browsers = "auto" | number | null
/** As it is saved. `key`: sealed. */
type Settings = { on: boolean; service: Web["service"]; key: string | null; searxng: string | null; firecrawl: string | null; limit: number | null; home: string[]; browsers: Browsers }
/** What is left out stays as it is. An empty `key` does too, as from a field that was left alone. `outside`: the owner says that Firecrawl can't reach the home. `were`: the networks that `home` was made from. */
export type GivenWeb = Partial<Settings> & { outside?: boolean; were?: string[] }
const atFirst: Settings = { on: false, service: "parallel", key: null, searxng: null, firecrawl: null, limit: null, home: [], browsers: "auto" }
const elsewhere = "This was changed somewhere else meanwhile. Look at it again."
const about = "web/parallel", mostNetworks = 100, mostSessions = 1000
const names = { searxng: "SearXNG", firecrawl: "Firecrawl" } as const
/** What a new setting is tried with. */
const trial: Search = { goal: "Find out what the weather is like today", words: ["weather today"] }, trialPage = "https://example.com/"

/** Such as http://homeserver:8080, as the start of each request. */
function addressOf(name: string, typed: string): string {
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed.trim()) ? typed.trim() : `http://${typed.trim()}`)
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Refused(`That isn't an address for ${name}. It looks like http://homeserver:8080.`)
  return url.href.replace(/\/+$/, "")
}

/** `parallelAt`, `searchMs`: another address and time, for tests. `changed`: something here is another now. */
export function openWeb(server: Server, o: { now?: (() => number) | undefined; parallelAt?: string | undefined; searchMs?: number | undefined; changed?: () => void } = {}) {
  const { db } = server, now = o.now ?? Date.now, set = (): Settings => ({ ...atFirst, ...JSON.parse(server.setting("web", () => "{}")) as Partial<Settings> })
  /** Ends what is being searched for when searching is turned off. */
  let off = new AbortController()
  /** The last session of each chat with Parallel, by space and chat. Only while the server runs. */
  const sessions = new Map<string, string>()
  const today = () => dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone, now())

  function serviceOf(s: Settings, which = s.service): Service {
    if (which === "searxng") return searxng(s.searxng!, { ms: o.searchMs })
    let key: string | undefined
    try { if (s.key !== null) key = server.secrets.unseal(s.key, about) } catch { throw new Refused("The key for Parallel can't be opened any more. The owner has to type it in again, in Fenir's settings.") }
    return parallel(key, { at: o.parallelAt, ms: o.searchMs })
  }
  function counts(person: string): { today: number; month: number } {
    const day = today(), first = new Date(Date.parse(day) - 29 * 86_400_000).toISOString().slice(0, 10)
    const r = db.prepare("SELECT coalesce(sum(n) FILTER (WHERE day = ?1), 0) AS today, coalesce(sum(n) FILTER (WHERE day >= ?2), 0) AS month FROM searches WHERE person = ?3").get({ 1: day, 2: first, 3: person })!
    return { today: Number(r.today), month: Number(r.month) }
  }
  const isOwner = (person: string) => db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"

  return {
    on: (): boolean => set().on,
    /** What else is home, as the owner says. */
    home: (): string[] => set().home,
    browsers: (): Browsers => set().browsers,
    /** `before`: is given what is about to be sent, once it is certain that it may be. */
    async search(who: { person: string; chat: string }, s: Search, signal: AbortSignal, before: (sent: string) => void): Promise<Found> {
      const is = set()
      if (!is.on) throw new Refused("Searching the web is turned off. The owner can turn it on in Fenir's settings.")
      const service = serviceOf(is), session = sessions.get(who.chat), all = AbortSignal.any([signal, off.signal])
      if (is.limit !== null && counts(who.person).today >= is.limit) throw new Refused(`That was all for today: the owner lets this person's bots search ${is.limit} ${is.limit === 1 ? "time" : "times"} a day.`)
      before(service.sent(s))
      db.prepare("INSERT INTO searches (person, day, n) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1").run(who.person, today()) // from here on it may have counted there too
      sessions.delete(who.chat) // so that the next one goes without, if this one is refused
      try {
        const found = await service.search(s, all, session)
        if (found.session !== undefined) sessions.set(who.chat, found.session)
        if (sessions.size > mostSessions) sessions.delete(sessions.keys().next().value!)
        return found
      } catch (e) {
        if (!signal.aborted && all.aborted) throw new Refused("Searching the web was just turned off.")
        throw e
      }
    },
    /** The page as a browser shows it, if the owner has something for that. */
    draws(): ((address: string, signal: AbortSignal) => Promise<Drawn>) | undefined {
      const { firecrawl } = set()
      return firecrawl === null ? undefined : (address, signal) => drawn(firecrawl, address, signal)
    },
    state(person: string): Web {
      const is = set()
      let key = ""
      try { if (is.key !== null) key = endOf(server.secrets.unseal(is.key, about)) } catch {}
      return {
        on: is.on, service: is.service, limit: is.limit, ...counts(person), note: webNote,
        owner: !isOwner(person) ? null : { key: is.key === null ? null : key, searxng: is.searxng, firecrawl: is.firecrawl, home: is.home, browsers: is.browsers, people: (db.prepare("SELECT id FROM people ORDER BY rowid").all() as { id: string }[]).map(({ id }) => ({ person: id, ...counts(id) })) },
      }
    },
    /** Tries what is new, and saves nothing if that doesn't work. `check`: throws if it may not be saved any more. */
    async change(person: string, { outside, were, ...given }: GivenWeb, signal: AbortSignal, check = () => {}): Promise<void> {
      if (!isOwner(person)) throw new Refused("Only the owner can change how Fenir uses the web.")
      const was = set(), next: Settings = { ...was, ...given }, tries = new Set<Web["service"]>()
      if (were && JSON.stringify(were) !== JSON.stringify(was.home)) throw new Refused(elsewhere)
      for (const at of ["searxng", "firecrawl"] as const) if (given[at] !== undefined) next[at] = given[at]?.trim() ? addressOf(names[at], given[at]) : null
      if (given.key !== undefined) {
        const key = given.key?.trim(), wrong = key && wrongKey(key)
        if (wrong) throw new Refused(wrong)
        next.key = key ? server.secrets.seal(key, about) : given.key === null ? null : was.key
        if (key) tries.add("parallel")
      }
      if (next.limit !== null && (!Number.isSafeInteger(next.limit) || next.limit < 1)) throw new Refused("A limit is a number of searches a day, from 1 on.")
      if (typeof next.browsers === "number" && (!Number.isSafeInteger(next.browsers) || next.browsers < 1)) throw new Refused("How many browsers run at once is a number from 1 on.")
      if (next.home.length > mostNetworks) throw new Refused(`That are more than ${mostNetworks} networks.`)
      next.home = [...new Set(next.home.map((n) => networkOf(n) ?? (() => { throw new Refused(`“${n.slice(0, 60)}” isn't a network. One looks like 203.0.113.0/24 or 2001:db8:1::/48.`) })()))]
      if (next.service === "searxng" && next.searxng === null) throw new Refused("Type in the address of SearXNG, or choose Parallel.")
      if (next.searxng !== null && next.searxng !== was.searxng) tries.add("searxng")
      if ((next.on && !was.on) || next.service !== was.service) tries.add(next.service)
      const draws = next.firecrawl !== null && next.firecrawl !== was.firecrawl
      if (draws && !outside) throw new Refused("Firecrawl follows wherever a page leads. Confirm first that it runs where it can't reach anything in your home.")
      await Promise.all([...[...tries].map((which) => serviceOf(next, which).search(trial, signal)), ...(draws ? [drawn(next.firecrawl!, trialPage, signal)] : [])])
      signal.throwIfAborted()
      transaction(db, () => {
        check()
        if (JSON.stringify(set()) !== JSON.stringify(was)) throw new Refused(elsewhere)
        server.changeSetting("web", JSON.stringify(next))
      })
      if (!next.on) { off.abort(); off = new AbortController() }
      o.changed?.()
    },
  }
}
export type WebSettings = ReturnType<typeof openWeb>
