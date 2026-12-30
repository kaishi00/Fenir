// Tells people's devices what they haven't read. How something gets to a device is a transport's business.
// Nobody waits for any of this, and a try whose end isn't known is made again: the notice keeps its ID, and a
// device shows an ID once.
import { randomUUID } from "node:crypto"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { TooSoon, type People } from "../people.ts"
import { NotFound, type Access, type Db, type Server } from "../storage.ts"
import * as policy from "./policy.ts"
import { clean, deliveries, later, notice, openTargets, over, share, waiting, type Delivery, type Target } from "./store.ts"

/** What one device is told. `id`: the same however often it is sent. `preview`: null if the device hides it. A test has no chat. */
export type Told = { id: string; chat: string | null; bot: string; why: policy.Why | "test"; preview: string | null }
/** "handed-over": the service has it, which says nothing about the device. "gone": the address is no more. "again": in so many milliseconds. */
export type Result = "handed-over" | "gone" | "refused" | "unknown" | { again: number }
export interface Transport {
  kind: string
  /** The address as it is saved. Throws a Refused that says why, if it isn't one that this may send to. */
  check(address: unknown): string
  /** `until`: when it is no news any more. */
  send(device: { id: string; address: string }, told: Told, until: number, signal: AbortSignal): Promise<Result>
}

const atOnce = 4, longestMs = 10_000

export function openNotices(server: Server, people: People, chats: Chats, o: { transports?: Transport[]; settleMs?: number; againMs?: number; now?: () => number } = {}) {
  const { transports = [], settleMs = policy.settleMs, now = Date.now } = o
  const targets = openTargets(server, now), stop = new AbortController()
  /** For each person, what is on its way, and when to look again. */
  const busy = new Map<string, Set<string>>(), timers = new Map<string, NodeJS.Timeout>()
  /** Who is trying a device just now. One at a time is enough, and comes on top of what is on its way. */
  const trying = new Set<string>()
  const key = (d: Delivery) => `${d.notice} ${d.device}`
  const failed = (e: unknown) => { if (!stop.signal.aborted) console.error(`Notifications failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }

  /** Sessions run out without anyone saying so. */
  const signedIn = (person: string, t: Target) => people.sessions(person).some((s) => s.id === t.session)
  async function send(t: Target, told: Told, until: number): Promise<Result> {
    const transport = transports.find((x) => x.kind === t.transport)
    if (!transport) return "refused" // an older server had it
    const late = new AbortController(), signal = AbortSignal.any([stop.signal, late.signal])
    const end = Promise.withResolvers<Result>(), timer = setTimeout(() => { late.abort(); end.resolve("unknown") }, longestMs)
    signal.addEventListener("abort", () => end.resolve("unknown"), { once: true })
    try { return await Promise.race([transport.send({ id: t.id, address: t.address }, told, until, signal), end.promise]) } catch (e) { failed(e); return "unknown" } finally { clearTimeout(timer) }
  }

  async function deliver(a: Access, db: Db, d: Delivery): Promise<void> {
    const n = notice(db, d.notice), t = targets.find(a.person, d.device)
    if (!n) return
    if (!t || !signedIn(a.person, t)) return over(db, d)
    const words = n.why === "answered" ? n.text : n.problem ?? ""
    const result = await send(t, { id: n.id, chat: n.chat, bot: n.bot, why: n.why, preview: t.preview ? policy.preview(words) : null }, n.created + policy.lastsMs)
    if (stop.signal.aborted) return // the next start does it
    if (result === "gone") targets.gone(a.person, t)
    if (result === "unknown" || typeof result === "object") later(db, d, now() + Math.max(policy.againMs(d.tries, o.againMs), typeof result === "object" ? result.again : 0))
    else over(db, d)
  }

  /** Sends what is due for a person, and comes back when there is more. */
  function look(person: string): void {
    if (stop.signal.aborted) return
    clearTimeout(timers.get(person))
    timers.delete(person)
    try {
      const a = server.access(person, server.personalSpace(person)), db = chats.open(a), going = busy.get(person) ?? new Set<string>()
      busy.set(person, going)
      clean(db, now())
      share(db, now() - settleMs, () => targets.all(person))
      const rest = deliveries(db).filter((d) => !going.has(key(d)))
      while (going.size < atOnce && rest[0] && rest[0].again <= now()) {
        const d = rest.shift()!
        going.add(key(d))
        void deliver(a, db, d).catch((e) => { failed(e); if (!stop.signal.aborted) later(db, d, now() + 3600_000) }).catch(failed).finally(() => { going.delete(key(d)); look(person) })
      }
      const first = waiting(db), times = [...(first === undefined ? [] : [first + settleMs]), ...(rest[0] && going.size < atOnce ? [rest[0].again] : [])]
      if (times.length) timers.set(person, setTimeout(() => look(person), Math.min(3600_000, Math.max(10, Math.min(...times) - now()))).unref())
    } catch (e) {
      failed(e)
      if (!stop.signal.aborted) timers.set(person, setTimeout(() => look(person), policy.againMs(0, o.againMs)).unref())
    }
  }
  const owner = server.db.prepare("SELECT id FROM people WHERE space = ?")
  chats.onChange((space) => { const p = owner.get(space); if (p) queueMicrotask(() => look(p.id as string)) }) // after whatever asked for the change

  return {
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
      if (trying.has(person)) throw new TooSoon(longestMs, "One is on its way already.")
      trying.add(person)
      const result = await send(t, { id: randomUUID(), chat: null, bot: "Fenir", why: "test", preview: null }, now() + 60_000).finally(() => trying.delete(person))
      if (result === "gone") targets.gone(person, t)
      return typeof result === "object" ? "again" : result
    },
    close(): void { stop.abort(); for (const t of timers.values()) clearTimeout(t) },
  }
}
export type Notices = ReturnType<typeof openNotices>
