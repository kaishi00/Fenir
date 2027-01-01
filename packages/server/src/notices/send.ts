// Tells people's devices what they haven't read. How something gets to a device is a transport's business.
// Nobody waits for any of this, and a try whose end isn't known is made again: the notice keeps its ID, and a
// device shows an ID once.
import { nameDrawings } from "@fenir/protocol"
import { randomUUID } from "node:crypto"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { TooSoon, type People } from "../people.ts"
import { NotFound, type Access, type Db, type Server } from "../storage.ts"
import * as policy from "./policy.ts"
import { deliveries, later, notice, only, openTargets, outdated, over, share, standing, stands, takenBack, waiting, type Asks, type Delivery, type Target } from "./store.ts"

/** What one device is told. `id`: the same however often it is sent. `preview`: null if the device hides it. A test has no chat. */
/** `at`: when the answer was made, so that a device can tell which of two is newer, and whether it was read. */
/** `why`: what happened, which a device says in its person's language. "question": the answer waits for theirs. `preview` can be the server's English. */
/** `slot`: whose place it takes on a device, if not that of its chat. */
export type Told = { id: string; chat: string | null; slot: string | null; at: number | null; bot: string; why: policy.Why | "question" | "test"; preview: string | null }
/** What only some devices can use. `asks`: a question they can answer there. `gone`: notices that are no news any more. A transport that has no room for them empties it. */
export type More = { asks: Asks | null; gone: string[] }
/** "handed-over": the service has it, which says nothing about the device. "gone": the address is no more. "again": in so many milliseconds. */
export type Result = "handed-over" | "gone" | "refused" | "unknown" | { again: number }
export interface Transport {
  kind: string
  /** The address as it is saved. Throws a Refused that says why, if it isn't one that this may send to. */
  check(address: unknown): string
  /** Whether an address that was saved can still be told. Without it, each can. */
  reaches?(address: string): boolean
  /** `until`: when it is no news any more. */
  /** `more`: only for one that has `takeBack`. */
  send(device: { id: string; address: string }, told: Told, until: number, signal: AbortSignal, more?: More): Promise<Result>
  /** Takes notices away again, for devices where that is possible without the person. */
  takeBack?(device: { id: string; address: string }, gone: string[], until: number, signal: AbortSignal): Promise<Result>
}

/** Apple lets a phone be told without the person noticing two or three times an hour. */
const atOnce = 4, longestMs = 10_000, hour = 3600_000, quietly = 2, mostGone = 10

export function openNotices(server: Server, people: People, chats: Chats, o: { transports?: Transport[]; settleMs?: number; againMs?: number; now?: () => number } = {}) {
  const { transports = [], settleMs = policy.settleMs, now = Date.now } = o
  const targets = openTargets(server, now), stop = new AbortController()
  /** For each person, what is on its way, and when to look again. */
  const busy = new Map<string, Set<string>>(), timers = new Map<string, { at: number; timer: NodeJS.Timeout }>()
  function lookIn(person: string, ms: number): void {
    clearTimeout(timers.get(person)?.timer)
    timers.set(person, { at: performance.now() + ms, timer: setTimeout(() => look(person), ms).unref() })
  }
  /** Who is trying a device just now. One at a time is enough, and comes on top of what is on its way. */
  const trying = new Set<string>()
  /** One of a chat, or of a reminder, at a time for a device, or an older one could arrive last and cover a newer one. */
  const key = (d: Delivery) => `${d.slot ?? d.chat} ${d.device}`
  /** What is no news any more, without what is only on its way there. A word to take that away could arrive before it. */
  const stale = (db: Db, going: Set<string>) => outdated(db).filter((x) => !going.has(`${x.place} ${x.device}`))
  const failed = (e: unknown) => { if (!stop.signal.aborted) console.error(`Notifications failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }

  /** Sessions run out without anyone saying so. */
  const signedIn = (person: string, t: Target) => people.sessions(person).some((s) => s.id === t.session)
  const transportOf = (t: Target) => transports.find((x) => x.kind === t.transport)
  async function send(t: Target, f: (transport: Transport, signal: AbortSignal) => Promise<Result> | undefined): Promise<Result> {
    const transport = transportOf(t)
    if (!transport) return "refused" // an older server had it
    const late = new AbortController(), signal = AbortSignal.any([stop.signal, late.signal])
    const end = Promise.withResolvers<Result>(), timer = setTimeout(() => late.abort(), longestMs)
    signal.addEventListener("abort", () => end.resolve("unknown"), { once: true })
    try { return await Promise.race([f(transport, signal) ?? ("refused" as const), end.promise]) } catch (e) { failed(e); return "unknown" } finally {
      clearTimeout(timer)
      late.abort() // or `stop` would hold on to it as long as the server runs
    }
  }

  async function deliver(a: Access, db: Db, d: Delivery, going: Set<string>): Promise<void> {
    const n = notice(db, d.notice), t = targets.find(a.person, d.device)
    if (!n) return
    if (!t || !signedIn(a.person, t)) return over(db, d)
    const words = n.why !== "needs-you" ? n.text : n.asks?.title ?? n.problem ?? n.text // what came of a task has no problem
    const takesBack = transportOf(t)?.takeBack !== undefined, gone = takesBack ? stale(db, going).filter((x) => x.device === t.id).slice(0, mostGone).map((x) => x.notice) : []
    const told: Told = { id: n.id, chat: n.chat, slot: n.slot, at: n.at, bot: n.bot, why: n.asks ? "question" : n.why, preview: t.preview ? policy.preview(nameDrawings(words)) : null }
    // Before it goes, so that it can still be taken away if the server stops before it hears how that went.
    const before = standing(db, t.id, n.id)
    if (takesBack) stands(db, t.id, n, false)
    const result = await send(t, (x, signal) => x.send(t, told, n.created + policy.lastsMs, signal, takesBack ? { asks: t.preview ? n.asks : null, gone } : undefined))
    if (stop.signal.aborted) return // the next start does it
    if (result === "gone") targets.gone(a.person, t)
    if (takesBack && result === "handed-over") { stands(db, t.id, n, true); takenBack(db, t.id, gone) }
    else if (!before && result !== "unknown") takenBack(db, t.id, [n.id]) // nobody got it, now or before
    if (result === "unknown" || typeof result === "object") later(db, d, now() + Math.max(policy.againMs(d.tries, o.againMs), typeof result === "object" ? result.again : 0))
    else over(db, d)
  }

  /** For each device, when it was told without its person noticing, within the last hour, and when that may be tried next, after so many that failed. */
  const quiet = new Map<string, { times: number[]; next: number; fails: number }>()
  /** Has devices take away what is no news any more. Gives when to look again, if there is more. */
  function tidy(a: Access, db: Db, going: Set<string>): number | undefined {
    let next: number | undefined
    only(db, targets.all(a.person))
    for (const [device, all] of Map.groupBy(stale(db, going), (x) => x.device)) {
      const t = targets.find(a.person, device), key = `back ${device}`, id = `${a.person} ${device}`
      if (going.has(key)) continue
      if (!t || !signedIn(a.person, t) || !transportOf(t)?.takeBack) { takenBack(db, device); continue }
      const q = quiet.get(id) ?? { times: [], next: 0, fails: 0 }
      quiet.set(id, q)
      q.times = q.times.filter((x) => x > now() - hour)
      const at = Math.max(q.next, q.times.length < quietly ? 0 : q.times[0]! + hour)
      if (at > now()) { next = Math.min(next ?? at, at); continue }
      const gone = all.slice(0, mostGone).map((x) => x.notice), time = now()
      q.times.push(time)
      going.add(key)
      void send(t, (x, signal) => x.takeBack?.(t, gone, now() + policy.lastsMs, signal)).then((result) => {
        if (stop.signal.aborted) return
        if (result === "gone") targets.gone(a.person, t)
        if (typeof result === "object") q.times.splice(q.times.indexOf(time), 1) // Apple never had it
        if (result === "unknown" || typeof result === "object") q.next = now() + Math.max(policy.againMs(q.fails++, o.againMs), typeof result === "object" ? result.again : 0)
        else { q.fails = 0; takenBack(db, device, gone) }
      }).catch(failed).finally(() => { going.delete(key); look(a.person) })
    }
    return next
  }

  /** Sends what is due for a person, and comes back when there is more. */
  function look(person: string): void {
    if (stop.signal.aborted) return
    clearTimeout(timers.get(person)?.timer)
    timers.delete(person)
    try {
      const a = server.access(person, server.personalSpace(person)), db = chats.open(a), going = busy.get(person) ?? new Set<string>()
      busy.set(person, going)
      share(db, now(), settleMs, () => targets.all(person))
      const again = tidy(a, db, going), rest = deliveries(db).filter((d) => !going.has(key(d)))
      const full = () => [...going].filter((x) => !x.startsWith("back ")).length >= atOnce
      while (!full() && rest[0] && rest[0].again <= now()) {
        const d = rest.shift()!
        going.add(key(d))
        void deliver(a, db, d, going).catch((e) => { failed(e); if (!stop.signal.aborted) later(db, d, now() + 3600_000) }).catch(failed).finally(() => { going.delete(key(d)); look(person) })
      }
      const first = waiting(db), times = [...(first === undefined ? [] : [first + settleMs]), ...(rest[0] && !full() ? [rest[0].again] : []), ...(again === undefined ? [] : [again])]
      if (times.length) lookIn(person, Math.min(3600_000, Math.max(10, Math.min(...times) - now())))
    } catch (e) {
      failed(e)
      if (!stop.signal.aborted) lookIn(person, policy.againMs(0, o.againMs))
    }
  }
  const owner = server.db.prepare("SELECT id FROM people WHERE space = ?")
  // Nothing is due sooner than that, so whoever asked for the change waits for none of this.
  chats.onChange((space) => {
    const person = owner.get(space)?.id as string | undefined, next = person && timers.get(person)
    if (person && !stop.signal.aborted && !(next && next.at <= performance.now() + settleMs)) lookIn(person, settleMs)
  })

  return {
    /** Sends what waits for nothing. */
    now: (person: string): void => { if (!stop.signal.aborted) lookIn(person, 0) },
    /** Whether they have a device that can be told. */
    reaches: (person: string): boolean => targets.all(person).some((id) => { const t = targets.find(person, id); return t !== undefined && signedIn(person, t) && (transportOf(t)?.reaches?.(t.address) ?? true) }),
    /** Opens each person's space, one after the other. That finds the answers that broke off when the server stopped, and what wasn't sent yet. */
    async start(): Promise<void> {
      for (const { id } of people.all()) {
        await new Promise((go) => setImmediate(go))
        look(id)
      }
    },
    put(person: string, t: { id: string; session: string; transport: string; address: unknown; preview: boolean }): void {
      const transport = transports.find((x) => x.kind === t.transport)
      if (!transport) throw new Refused("This server can't reach that kind of device.")
      targets.put(person, { ...t, address: transport.check(t.address) })
    },
    remove: (person: string, id: string): void => targets.remove(person, id),
    /** Sends one to this device now, and says how that went. */
    async test(person: string, id: string): Promise<Exclude<Result, object> | "again"> {
      const t = targets.find(person, id)
      if (!t || !signedIn(person, t)) throw new NotFound()
      if (trying.has(person)) throw new TooSoon(longestMs, "One is on its way already. Try again in {seconds, plural, one {# second} other {# seconds}}.")
      trying.add(person)
      const result = await send(t, (x, signal) => x.send(t, { id: randomUUID(), chat: null, slot: null, at: null, bot: "Fenir", why: "test", preview: null }, now() + 60_000, signal)).finally(() => trying.delete(person))
      if (result === "gone") targets.gone(person, t)
      return typeof result === "object" ? "again" : result
    },
    close(): void { stop.abort(); for (const { timer } of timers.values()) clearTimeout(timer) },
  }
}
export type Notices = ReturnType<typeof openNotices>
