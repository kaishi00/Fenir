// What comes from outside and who waits for it. Whatever brings an event, a service that sends it here, a mailbox or
// Fenir itself, hands it to `receive` as it was sent. There it is checked, saved once and matched, without a model.
import { randomUUID } from "node:crypto"
import { saying, type EventSource } from "@fenir/protocol"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { longestEvent } from "../context.ts"
import { whatFailed } from "../log.ts"
import type { Long } from "../long/store.ts"
import { fingerprint, newSecret, NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import type { Tasks } from "../tasks.ts"
import { isSigned, readGitHub, type Happened } from "./github.ts"
import { Later, NotThere } from "./standing.ts"
import { addWait, dropTexts, endWait, firstSince, isNew, openWaits, waitsIn, waitWith, type Wait, type Wanted } from "./waits.ts"

/** One delivery. `body`: the very bytes that were sent, which its signature is about. */
export type Delivery = { address: string; header(name: string): string | undefined; body: Buffer }
/** It doesn't come from whoever has the secret. */
export class NotSigned extends Error {}
/** How something stands. `over`: what was waited for has happened. `next`: after how long to look again in any case, and `spare`: how long to wait at least if it is asked again and again. `newest`: all until then is told with `text`, and `told`: which ones of what is newer. Of what isn't over, `text` has only words of Fenir's own. */
export type Standing = { over: boolean; text: string; next?: number; spare?: number; newest?: number; told?: string[] }
/**
 * Finds out how something stands, for what an event alone doesn't tell, and for everything from a source that Fenir asks itself.
 * It is asked when a wait begins, after an event, after a start and at the end of the time, so a lost event does no harm.
 */
export type Look = { can(kind: string): boolean; now(a: Access, w: { id: string; kind: string; about: string; newer: number; till: number; told: string[] }, signal: AbortSignal): Promise<Standing> }

const keptFor = 30 * 24 * 3600_000, minute = 60_000, longestSaid = 100_000, longestName = 60
type Source = { id: string; person: string; name: string; kind: EventSource["kind"]; signed: number; asks: number; sealed: string; address: string; created: number }
/** Of what came with an event, the part that the chat shows: a text of many megabytes has no place there. All of it is saved beside that. */
const cut = (text: string): string => (text.length > longestSaid ? `${text.slice(0, longestSaid * 0.75)}\n[… ${text.length - longestSaid} characters are left out here …]\n${text.slice(-longestSaid * 0.25)}` : text)
type Whole = { id: string; size: number }

export function openEvents(server: Server, chats: Chats, tasks: Pick<Tasks, "next">, long: Pick<Long, "save">, o: { now?: () => number; look?: Look | undefined; lookTriesMs?: number[]; changed?: (person: string) => void } = {}) {
  const { now = Date.now, look, lookTriesMs = [minute, 5 * minute, 15 * minute, 60 * minute] } = o, house = server.db
  const timers = new Map<string, NodeJS.Timeout>(), looking = new Map<string, Promise<void>>(), stop = new AbortController()
  const about = (s: Pick<Source, "id" | "person">, what: string) => `event-source/${s.person}/${s.id}/${what}`
  const sourcesOf = (a: Access) => house.prepare("SELECT * FROM event_sources WHERE person = ? ORDER BY created, id").all(a.person) as Source[]
  const shown = (s: Source, last: number | null = null): EventSource => ({ id: s.id, name: s.name, kind: s.kind, address: server.secrets.unseal(s.address, about(s, "address")), secret: server.secrets.unseal(s.sealed, about(s, "secret")), signed: s.signed === 1, asks: s.asks === 1, last, created: s.created })
  const asksAt = (a: Access, source: string): boolean => house.prepare("SELECT asks FROM event_sources WHERE person = ? AND id = ?").get(a.person, source)?.asks === 1
  /** Whether Fenir looks itself: what came of checks says nothing by itself, and the rest may never come where nothing from outside gets here. */
  const looksAt = (a: Access, w: Pick<Wait, "kind" | "about" | "source">): boolean => w.about !== null && (look?.can(w.kind) ?? false) && (w.kind === "checks" || asksAt(a, w.source))
  /** Whether only a look tells. Everything else is there as soon as it is sent, also where Fenir looks too. */
  const onlyLooks = (a: Access, w: Pick<Wait, "kind" | "about" | "source">): boolean => w.kind === "checks" && looksAt(a, w)
  /** When to look again at what isn't over. What a source is asked for, every minute. After an event once more, since GitHub can send it before it says so itself. */
  const nextLook = (a: Access, w: Pick<Wait, "source" | "looks">, s: Standing): number | null => { const ms = s.next ?? (asksAt(a, w.source) ? Math.max(minute, s.spare ?? 0) : w.looks ? minute : undefined); return ms === undefined ? null : now() + ms }
  /** Something is saved that a chat has to hear of. */
  function tell(a: Access): void { chats.saved(a.space); tasks.next(a); o.changed?.(a.person) }

  /** Saves all of a text of which a model gets only a part, before the wait for it is over. So whoever hears of it can open it. Undefined if it is short, or its chat is gone. */
  async function keep(a: Access, w: Pick<Wait, "chat" | "what">, text: string): Promise<Whole | undefined> {
    if (text.length <= longestEvent) return undefined
    for (;;) {
      try {
        const { id } = await long.save(a, { kind: "output", event: true, bot: chats.get(a, w.chat).bot, chat: w.chat, name: w.what, texts: [{ text }] }, stop.signal)
        return { id, size: text.length }
      } catch (e) {
        if (e instanceof NotFound) return undefined
        if (!(e instanceof Refused)) throw e // something was forgotten meanwhile, so it is saved anew
      }
    }
  }
  const unkept = (db: Db, whole: Whole | undefined): void => { if (whole) db.prepare("DELETE FROM long WHERE id = ?").run(whole.id) }
  /** What was waited for has happened, or not in time. False if the wait was over before. */
  async function over(a: Access, w: Wait, how: "came" | "late", s: Standing | undefined): Promise<boolean> {
    const text = s?.text, db = chats.open(a), whole = text === undefined ? undefined : await keep(a, w, text)
    if (stop.signal.aborted) return false
    const did = transaction(db, () => endWait(db, w.id, how, { now: now(), ...(text === undefined ? {} : { text: cut(text), whole }), ...(how === "came" ? { newest: s?.newest, told: s?.told } : {}) }))
    if (did) tell(a)
    else unkept(db, whole)
    return did
  }

  /** What came long ago goes, but not while something at work can still begin to wait for it. True if such a text is left. */
  function dropOld(db: Db, t: number): boolean {
    const left = dropTexts(db)
    db.prepare("DELETE FROM events WHERE at < ? AND text IS NULL").run(t - keptFor)
    db.prepare("UPDATE events SET event = 'old ' || nr WHERE at < ? AND event NOT LIKE 'old %'").run(t - keptFor) // its ID can come again
    return left
  }

  function matches(w: Wanted, source: string, e: Pick<Happened, "kind" | "about"> | undefined, text: string): boolean {
    if (w.source !== source) return false
    if (e) return w.kind === e.kind && w.about === e.about
    const all = text.toLowerCase()
    return w.kind === "message" && w.words.every((x) => all.includes(x))
  }

  /** Looks how it stands, as often as something says that it is time to. Only one look for a wait goes on at a time. */
  function lookAt(a: Access, id: string): Promise<void> {
    const there = looking.get(id)
    if (there) return there
    const one = (async () => {
      const db = chats.open(a)
      for (let w = waitWith(db, id); w && !stop.signal.aborted; w = waitWith(db, id)) {
        let came: Standing | undefined, later: number | undefined
        try { came = await look!.now(a, { ...w, about: w.about! }, AbortSignal.any([stop.signal, AbortSignal.timeout(minute)])) } catch (e) { if (e instanceof Later) later = e.at /* tried again below */ }
        if (stop.signal.aborted) return
        const late = w.until <= now()
        if (came?.over || late) {
          await over(a, w, came?.over ? "came" : "late", came)
          return
        }
        if (!came) { db.prepare("UPDATE event_waits SET tries = tries + 1, again = ? WHERE id = ?").run(later ?? now() + (lookTriesMs[w.tries] ?? lookTriesMs.at(-1)!), id); return }
        // An event that came during the look can say more than the look saw.
        db.prepare("UPDATE event_waits SET looks = looks - ?, tries = 0, again = ? WHERE id = ?").run(w.looks, nextLook(a, w, came), id)
        if (!db.prepare("SELECT looks FROM event_waits WHERE id = ?").get(id)?.looks) return
      }
    })().then(() => { looking.delete(id); wind(a) }).catch((e) => {
      looking.delete(id)
      if (stop.signal.aborted) return
      console.error(`A look at what a bot waits for failed: ${whatFailed(e)}`)
      later(a, minute)
    })
    looking.set(id, one)
    return one
  }
  /** Ends what is over its time, and looks again at the next one. */
  function wind(a: Access): void {
    clearTimeout(timers.get(a.space))
    timers.delete(a.space)
    if (stop.signal.aborted) return
    const db = chats.open(a), t = now() // one time for all of it, or what ends in between is in neither list
    const left = dropOld(db, t), due = openWaits(db).filter((w) => !looking.has(w.id)).map((w) => ({ w, at: Math.min(w.until, looksAt(a, w) ? w.again ?? Infinity : Infinity) })), past = due.filter((d) => d.at <= t)
    const late = past.filter((d) => !looksAt(a, d.w))
    if (late.length) { transaction(db, () => { for (const { w } of late) endWait(db, w.id, "late", { now: t }) }); tell(a) }
    for (const { w } of past) if (looksAt(a, w)) void lookAt(a, w.id)
    const at = Math.min(left ? t + 60 * minute : Infinity, ...due.filter((d) => d.at > t).map((d) => d.at))
    if (at < Infinity) later(a, at - t)
  }
  function later(a: Access, ms: number): void {
    clearTimeout(timers.get(a.space))
    timers.set(a.space, setTimeout(() => {
      try { wind(a) } catch (e) { if (!stop.signal.aborted) { console.error(`What bots wait for couldn't go on: ${whatFailed(e)}`); later(a, minute) } }
    }, Math.min(60 * minute, Math.max(1, ms))).unref())
  }

  return {
    sources(a: Access): EventSource[] {
      const last = chats.open(a).prepare("SELECT max(at) AS at FROM events WHERE source = ?")
      return sourcesOf(a).map((s) => shown(s, last.get(s.id)!.at as number | null))
    },
    /** The app makes its ID. Asked again, there is still one. */
    addSource(a: Access, id: string, name: string, kind: EventSource["kind"], signed: boolean, asks = false): EventSource {
      const plain = name.trim()
      if (!plain || plain.length > longestName || /\p{Cc}/u.test(plain)) throw new Refused(saying("Give it a name of at most {n} characters.", { n: longestName }))
      const s = { id, person: a.person }, address = newSecret()
      const there = transaction(house, () => {
        const has = house.prepare("SELECT * FROM event_sources WHERE person = ? AND id = ?").get(a.person, id) as Source | undefined
        if (has) return has
        if (sourcesOf(a).some((x) => x.name.toLowerCase() === plain.toLowerCase())) throw new Refused(saying("There is one called “{name}” already.", { name: plain }))
        house.prepare("INSERT INTO event_sources (id, person, name, kind, signed, asks, sealed, address, fingerprint, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, a.person, plain, kind, Number(signed || kind === "github"), Number(asks && kind === "github"), server.secrets.seal(newSecret(), about(s, "secret")), server.secrets.seal(address, about(s, "address")), fingerprint(address), now())
        return house.prepare("SELECT * FROM event_sources WHERE person = ? AND id = ?").get(a.person, id) as Source
      })
      o.changed?.(a.person)
      return shown(there)
    },
    /** Whether Fenir asks there itself while something waits. What is sent here counts either way. */
    setAsks(a: Access, id: string, asks: boolean): EventSource {
      const s = house.prepare("UPDATE event_sources SET asks = ? WHERE person = ? AND id = ? AND kind = 'github' RETURNING *").get(Number(asks), a.person, id) as Source | undefined
      if (!s) throw new NotFound()
      chats.open(a).prepare("UPDATE event_waits SET again = ?, tries = 0 WHERE source = ? AND over IS NULL").run(asks ? now() : null, id)
      o.changed?.(a.person)
      wind(a)
      return this.sources(a).find((x) => x.id === id)!
    },
    /** From here on nothing comes from there. Whoever waits for that hears so. */
    removeSource(a: Access, id: string): void {
      if (!house.prepare("DELETE FROM event_sources WHERE person = ? AND id = ?").run(a.person, id).changes) throw new NotFound()
      chats.open(a).prepare("UPDATE events SET text = NULL WHERE source = ?").run(id)
      this.withoutSource(a)
      o.changed?.(a.person)
    },
    /** Also what a crash left after a source was removed. */
    withoutSource(a: Access): void {
      const db = chats.open(a), has = new Set(sourcesOf(a).map((s) => s.id)), gone = openWaits(db).filter((w) => !has.has(w.source))
      if (!gone.length) return
      transaction(db, () => { for (const w of gone) endWait(db, w.id, "gone", { now: now() }) })
      tell(a)
    },

    /**
     * Takes what was sent, and gives whether that was new. Once it returns, it is saved, and whoever waited for it will hear of it, also after a crash.
     * It throws `NotFound` for an address that nobody has, and `NotSigned` for what someone else sent there. Nothing is saved of those.
     */
    async receive(d: Delivery): Promise<"new" | "had"> {
      const s = house.prepare("SELECT * FROM event_sources WHERE fingerprint = ?").get(fingerprint(d.address)) as Source | undefined
      if (!s) throw new NotFound()
      const signature = d.header("x-hub-signature-256"), known = s.kind === "github"
      if ((s.signed || signature !== undefined) && !isSigned(d.body, server.secrets.unseal(s.sealed, about(s, "secret")), signature)) throw new NotSigned("This isn't signed with the secret of this address")
      const a = server.access(s.person, server.personalSpace(s.person)), db = chats.open(a), text = d.body.toString("utf8")
      let happened: Happened | undefined
      if (known) try { happened = readGitHub(d.header("x-github-event") ?? "", JSON.parse(text)) } catch { /* not for us */ }
      // Without an ID nobody can tell whether the same bytes were sent again or say that it happened again. To take them as new wakes a bot once too often at worst.
      const at = now(), given = d.header("x-github-delivery") ?? d.header("webhook-id"), id = given ? `id ${given.slice(0, 200)}` : `none ${randomUUID()}`, toLook: string[] = []
      const said = happened?.text ?? text, kept = new Map<string, Whole | undefined>(), heard = () => (happened || !known ? openWaits(db).filter((w) => matches(w, s.id, happened, text) && isNew(w, happened ?? {})) : [])
      dropOld(db, at) // an ID that came long ago counts as new
      // Nothing comes between the last look here and the step that ends the waits.
      if (said.length > longestEvent && !db.prepare("SELECT 1 FROM events WHERE source = ? AND event = ?").get(s.id, id)) for (let w; (w = heard().find((w) => !onlyLooks(a, w) && !kept.has(w.id)));) kept.set(w.id, await keep(a, w, said))
      const fresh = transaction(db, () => {
        if (!db.prepare("INSERT INTO events (source, event, kind, about, at, same, made) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").run(s.id, id, happened?.kind ?? (known ? null : "message"), happened?.about ?? null, at, happened?.same ?? null, happened?.made || null).changes) return false
        const event = Number(db.prepare("SELECT nr FROM events WHERE source = ? AND event = ?").get(s.id, id)!.nr)
        let woke = 0
        for (const w of heard()) {
          if (onlyLooks(a, w)) { db.prepare("UPDATE event_waits SET looks = looks + 1 WHERE id = ?").run(w.id); toLook.push(w.id) }
          else if (endWait(db, w.id, "came", { now: at, event, same: happened?.same, text: cut(said), whole: kept.get(w.id) })) { woke++; kept.delete(w.id) }
        }
        // Whoever is at work now can begin to wait for it in a moment.
        db.prepare("UPDATE events SET woke = ?, text = ? WHERE nr = ?").run(woke, happened || !known ? said : null, event)
        dropTexts(db)
        return true
      })
      for (const whole of kept.values()) unkept(db, whole) // the same came at the same time, or the wait was over
      if (!fresh) return "had"
      for (const w of toLook) void lookAt(a, w)
      tell(a)
      wind(a)
      return "new"
    },

    /**
     * A chat waits from here on. `message`: the answer that ends with that. `since`: when its work began. Gives `at`, when it came, if it has happened already: either something
     * like it came since then and the chat hasn't heard of that, or a look says so. An answer that goes on from such a wait, the first one after it, began when that
     * was over. What the person wrote meanwhile changes nothing of that: if it was passed over, nobody would hear of it. Its bot is told when it came, and
     * can wait for a later one if the person wants that. The chat hears of it as of any other. If it hasn't happened, `so` says how it stands, as far as somebody looked. `unseen`: why nobody can look. It waits then too.
     * Throws `Refused` if there is no such thing to wait for.
     */
    async wait(a: Access, chat: string, message: string, w: Wanted, since: number, signal: AbortSignal): Promise<{ came: true; at?: number } | { came: false; so?: string; unseen?: string }> {
      const db = chats.open(a), looks = looksAt(a, w)
      const sameIn = () => waitsIn(db, chat).find((x) => x.source === w.source && x.kind === w.kind && x.about === w.about && x.words.join("\n") === w.words.join("\n"))
      const last = db.prepare("SELECT seen, over, newer, till, told FROM event_waits WHERE chat = ? AND source = ? AND kind = ? AND about IS ? AND words = ? ORDER BY nr DESC LIMIT 1").get(chat, w.source, w.kind, w.about, JSON.stringify(w.words)) as { seen: number; over: number | null; newer: number; till: number; told: string } | undefined, had = { till: last?.till ?? 0, told: last ? JSON.parse(last.told) as string[] : [] }
      const on = last?.over && firstSince(db, chat, last.over, message) ? last : undefined, from = on ? Math.min(since, on.over!) : since
      // For what is read: it goes on where that one left off, by the times of who is asked. Those are often whole seconds.
      const newer = Math.max(on ? on.newer : Math.floor(from / 1000) * 1000 - 1, had.till)
      /** The first one that came before and that the chat hasn't heard of. */
      const before = () => {
        if (onlyLooks(a, w) || sameIn()) return undefined
        for (const e of db.prepare("SELECT nr, at, text, same, made FROM events WHERE source = ? AND kind = ? AND about IS ? AND text IS NOT NULL AND nr > ? AND at >= ? ORDER BY nr").iterate(w.source, w.kind, w.about, last?.seen ?? 0, from) as Iterable<{ nr: number; at: number; text: string; same: string | null; made: number | null }>) {
          if (matches(w, w.source, w.kind === "message" ? undefined : { kind: w.kind as Happened["kind"], about: w.about! }, e.text) && isNew(had, e)) return e
        }
        return undefined
      }
      // If there is none, nothing else has its turn from here until the wait is saved. So what comes later finds it.
      const e = before(), whole = e && await keep(a, { chat, what: w.what }, e.text)
      if (stop.signal.aborted || signal.aborted) { unkept(db, whole); throw new Error("It was stopped") }
      const id = transaction(db, () => {
        const same = sameIn()
        if (same) { db.prepare("UPDATE event_waits SET message = ?, until = ? WHERE id = ?").run(message, w.until, same.id); return same.id }
        const id = randomUUID()
        addWait(db, id, chat, message, w, now(), newer, had)
        if (e && endWait(db, id, "came", { now: now(), event: e.nr, same: e.same, text: cut(e.text), whole })) db.prepare("UPDATE events SET woke = woke + 1 WHERE nr = ?").run(e.nr)
        return id
      })
      chats.saved(a.space)
      o.changed?.(a.person)
      wind(a)
      if (e) return { came: true, at: e.at }
      if (!looks) return { came: false }
      // Saved first, so what happens during this look isn't missed.
      try {
        const first = waitWith(db, id)
        if (!first) return { came: false }
        const is = await look!.now(a, { ...first, about: w.about! }, AbortSignal.any([stop.signal, signal, AbortSignal.timeout(minute)])), mine = waitWith(db, id)
        if (is.over && mine && await over(a, mine, "came", is)) return { came: true } // nobody says since when
        db.prepare("UPDATE event_waits SET again = ? WHERE id = ? AND over IS NULL").run(nextLook(a, first, is), id)
        wind(a)
        return { came: false, so: is.text }
      } catch (e) {
        if (stop.signal.aborted) throw e
        // What can't be seen from here, such as a private repository, can still be sent, also by a webhook that is only being set up. So its bot is told, and its answer goes on, as no wait names it any more.
        const unseen = e instanceof NotThere
        if (unseen && onlyLooks(a, w)) { endWait(db, id, "without", { now: now(), silent: true }); chats.saved(a.space); o.changed?.(a.person); wind(a); throw e }
        db.prepare("UPDATE event_waits SET tries = 1, again = ? WHERE id = ? AND over IS NULL").run(e instanceof Later ? e.at : now() + lookTriesMs[0]!, id)
        wind(a)
        if (unseen) db.prepare("UPDATE event_waits SET message = NULL WHERE id = ?").run(id)
        if (unseen) return { came: false, unseen: (e as Error).message }
      }
      return { came: false }
    },
    /** It waits for nothing any more, as its bot wants. Gives for how many things it did. */
    waitsNoMore(a: Access, chat: string): number {
      const db = chats.open(a), all = waitsIn(db, chat)
      transaction(db, () => { for (const w of all) endWait(db, w.id, "without", { now: now(), silent: true }) })
      chats.saved(a.space)
      o.changed?.(a.person)
      wind(a)
      return all.length
    },
    /** Whether a bot can wait for this at all. One check alone says nothing of the others. */
    offers: (kind: string): boolean => kind !== "checks" || (look?.can(kind) ?? false),
    /** What is waited for, and what came lately, without what was in it. */
    list(a: Access): { waits: { id: string; chat: string; what: string; since: number; until: number }[]; events: { source: string; kind: string | null; about: string | null; at: number; woke: number }[] } {
      const db = chats.open(a)
      return { waits: openWaits(db).map(({ id, chat, what, since, until }) => ({ id, chat, what, since, until })), events: db.prepare("SELECT source, kind, about, at, woke FROM events WHERE at >= ? ORDER BY nr DESC LIMIT 100").all(now() - keptFor).map((e) => ({ ...e })) as never }
    },
    /** The person doesn't want it to wait any more. It goes on without that. */
    without(a: Access, id: string): void {
      const db = chats.open(a)
      if (!waitWith(db, id)) throw new NotFound()
      transaction(db, () => endWait(db, id, "without", { now: now() }))
      tell(a)
      wind(a)
    },

    /** Events can have been lost while the server was off, so it looks at everything that is still waited for. */
    async resume(): Promise<void> {
      for (const p of house.prepare("SELECT id, space FROM people").all()) {
        if (stop.signal.aborted) return
        try {
          const a = server.access(p.id as string, p.space as string)
          this.withoutSource(a)
          for (const w of openWaits(chats.open(a))) if (looksAt(a, w)) void lookAt(a, w.id)
          wind(a)
        } catch (e) { if (!stop.signal.aborted) console.error(`What bots wait for couldn't go on: ${whatFailed(e)}`) }
        await new Promise((r) => setImmediate(r))
      }
    },
    close(): void { stop.abort(); for (const t of timers.values()) clearTimeout(t) },
  }
}
export type Events = ReturnType<typeof openEvents>
