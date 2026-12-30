// Reminders: what is saved of them, and the clock that lets them come. No model has a part in that. Each time that one comes is
// saved in the same transaction as its message and the notice of it, so after a stop at any moment it is there once or not yet.
// A change, a pause or a cancel sets the next time anew in one step, so nothing is left that could still come as it was before.
import type { Coming, Did, Planned, Schedule, Zones } from "@fenir/protocol"
import { findBot } from "../bots.ts"
import { fenirSays, nextN, showAgain, touch, type Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { noMore, noteReminder } from "../notices/store.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import { clockIn, dateIn, lastBy, momentInWords, nextAfter } from "./times.ts"

/** So many of one person's can be on, so that a bot that goes wrong can't set them without an end. */
const mostOn = 500, longest = 500
/** One that comes later than that was missed. */
export const lateMs = 120_000
/** It looks at the time at least so often, since a computer can sleep and its clock be set. */
const everyMs = 30_000

type Row = Omit<Planned, "repeat"> & { id: string; bot: string; chat: string | null; repeat: string | null; state: Schedule["state"]; version: number; next: number | null; again: number | null; last: string | null; was: string | null; wants: string | null; outside: number; forget: string | null; created: number }
type Was = Planned & { state: Schedule["state"] }
type Wants = { what: "change" | "cancel" | "pause" | "resume"; set?: Planned }
export type Change = Partial<Planned>

export const ownZone = (db: Db): string | null => db.prepare("SELECT own FROM clock").get()!.own as string | null
export const hereZone = (db: Db): string | null => db.prepare("SELECT here FROM clock").get()!.here as string | null
const valuesOf = (r: Row): Planned => ({ words: r.words, at: r.at, zone: r.zone, repeat: r.repeat === null ? null : JSON.parse(r.repeat), missed: r.missed })
/** By which one's clock goes now. */
const zoneOf = (db: Db, r: { zone: string | null }): string => r.zone ?? ownZone(db) ?? "UTC"
export const isHidden = (db: Db, id: string): boolean => db.prepare("SELECT 1 FROM schedules s JOIN forgets f ON f.id = s.forget WHERE s.id = ? AND f.undone = 0").get(id) !== undefined

/** `tell`: says to a person's apps that something changed. `came`: something came, and their devices can be told. */
export function openSchedules(server: Server, chats: Chats, o: { tell?: (person: string) => void; came?: (person: string) => void; now?: () => number; clockEveryMs?: number } = {}) {
  const { now = Date.now, clockEveryMs = everyMs } = o
  const rowOf = (db: Db, id: string): Row => { const r = db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined; if (!r) throw new NotFound(); return r }
  const chatOf = (db: Db, r: Row): string => r.chat ?? db.prepare("SELECT id FROM chats WHERE bot = ? AND kind = 'bot-chat'").get(r.bot)!.id as string

  function shown(db: Db, r: Row): Schedule {
    const last = db.prepare("SELECT due, state, more, done FROM comings WHERE schedule = ? ORDER BY due DESC LIMIT 1").get(r.id) as Coming | undefined, wants = r.wants === null ? null : JSON.parse(r.wants) as Wants
    const next = r.next === null ? r.again : r.again === null ? r.next : Math.min(r.next, r.again)
    return { ...valuesOf(r), id: r.id, bot: r.bot, chat: chatOf(db, r), zone: zoneOf(db, r), own: r.zone === null, state: r.state, version: r.version, next, undo: r.was !== null, wants: wants && { what: wants.what, ...(wants.set ? { set: wants.set } : {}) }, last: last ? { ...last } : null }
  }
  chats.showsDid("schedule", (a, id): Did | undefined => { const db = chats.open(a), r = db.prepare("SELECT * FROM schedules WHERE id = ?").get(id) as Row | undefined; return r && { kind: "schedule", schedule: shown(db, r) } })
  chats.showsCard("reminder", (a, card) => {
    const c = card.schedule === null ? undefined : chats.open(a).prepare("SELECT done FROM comings WHERE schedule = ? AND due = ?").get(card.schedule, card.due)
    return { card: { ...card, ...(c ? { done: c.done as number | null } : { schedule: null }) } }
  })

  /** What a person or a bot sets, checked, with the moment it comes. */
  function check(db: Db, p: Planned, last: string | null = null): { values: Planned; next: number } {
    const words = p.words.replace(/\s+/g, " ").trim(), { zone, at, repeat, missed } = p
    if (!words) throw new Refused("Say what the reminder is about.")
    if (words.length > longest) throw new Refused(`A reminder has at most ${longest} characters.`)
    if (zone === null && ownZone(db) === null) throw new Refused("It isn't known in which time zone the person is. Name one, such as Europe/Lisbon.")
    const by = zoneOf(db, p)
    try { new Intl.DateTimeFormat("en", { timeZone: by }) } catch { throw new Refused("There is no such time zone. Name one like Europe/Lisbon.") }
    const next = nextAfter({ at, zone: by, repeat }, now(), last)
    if (next === undefined) throw new Refused(`That time has passed. It is ${momentInWords(now(), by)} now.`)
    return { values: { words, at, zone: repeat ? zone : by, repeat, missed }, next } // what happens once keeps its moment, wherever the person is by then
  }
  /** In the caller's transaction. Whatever was still to come of it goes, and so does a notice that nobody got yet. */
  function put(db: Db, id: string, v: Planned, state: Schedule["state"], at: { next: number | null; last: string | null }, was: Was | null): void {
    db.prepare("UPDATE schedules SET words = ?, at = ?, zone = ?, repeat = ?, missed = ?, state = ?, version = version + 1, next = ?, again = NULL, last = ?, was = ?, wants = NULL WHERE id = ?")
      .run(v.words, v.at, v.zone, v.repeat && JSON.stringify(v.repeat), v.missed, state, at.next, at.last, was && JSON.stringify(was), id)
    noMore(db, id)
    showAgain(db, id)
  }
  function saved(a: Access): void { chats.saved(a.space); o.tell?.(a.person); wind(a) }
  const wasOf = (r: Row, byBot: boolean): Was | null => (byBot ? { ...valuesOf(r), state: r.state } : null)

  function change(db: Db, r: Row, c: Change, byBot: boolean): void {
    const before = valuesOf(r), v = { ...before, ...c }, moved = v.at !== before.at || v.zone !== before.zone || JSON.stringify(v.repeat) !== JSON.stringify(before.repeat)
    if (r.state === "canceled" || r.state === "declined") throw new Refused("This reminder was canceled.")
    if (r.state === "over" && !moved) return put(db, r.id, { ...before, words: v.words.trim() || before.words, missed: v.missed }, "over", { next: null, last: r.last }, wasOf(r, byBot))
    // One that comes at another time now can come again on a day on which it came already.
    const last = moved ? null : r.last, { values, next } = check(db, v, last), state = r.state === "over" ? "on" : r.state
    put(db, r.id, values, state, { next: state === "on" ? next : null, last }, wasOf(r, byBot))
  }
  function turn(db: Db, r: Row, what: "cancel" | "pause" | "resume", byBot: boolean): void {
    if (what === "cancel") { if (r.state !== "canceled") put(db, r.id, valuesOf(r), "canceled", { next: null, last: r.last }, wasOf(r, byBot)); return }
    if (r.state !== "on" && r.state !== "paused") throw new Refused("This reminder doesn't come any more.")
    if ((what === "pause") === (r.state === "paused")) return
    put(db, r.id, valuesOf(r), what === "pause" ? "paused" : "on", { next: what === "pause" ? null : check(db, valuesOf(r), r.last).next, last: r.last }, wasOf(r, byBot))
  }
  /** Saves something about one, and gives it as it is then. `version`: what it was when the person looked at it. */
  function edit(a: Access, id: string, f: (db: Db, r: Row) => void, version?: number): Schedule {
    const db = chats.open(a)
    transaction(db, () => {
      const r = rowOf(db, id)
      if (version !== undefined && version !== r.version) throw new Refused("This reminder was changed in the meantime. Look at it again.")
      f(db, r)
    })
    saved(a)
    return shown(db, rowOf(db, id))
  }

  /** One that is due comes, or is left out because Fenir was off. In the caller's transaction. */
  function come(db: Db, r: Row, at: number): void {
    const say = (due: number, more: number, again: boolean) => {
      const zone = zoneOf(db, r), { id } = fenirSays(db, chatOf(db, r), { kind: "reminder", schedule: r.id, due, zone, more, done: null, again }, { now: at, text: r.words, outside: r.outside > 0, day: dateIn(at, zone) })
      // What it says may have been forgotten since it was set. The person still gets it, and no model does.
      if (isHidden(db, r.id)) db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, 0, ?, ?)").run(id, r.words.length, r.forget)
      noteReminder(db, id, r.id, at)
      return id
    }
    const row = db.prepare("INSERT INTO comings (schedule, due, state, more, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING"), told = db.prepare("UPDATE comings SET message = ? WHERE schedule = ? AND due = ?")
    if (r.again !== null && r.again <= at && row.run(r.id, r.again, "came", 0, at).changes) told.run(say(r.again, 0, true), r.id, r.again)
    let { next, last } = r
    if (next !== null && next <= at) {
      const w = { at: r.at, zone: zoneOf(db, r), repeat: valuesOf(r).repeat }, { due, before } = lastBy(w, next, at), skip = r.missed === "skip" && at - due > lateMs
      if (row.run(r.id, due, skip ? "skipped" : "came", before, at).changes && !skip) told.run(say(due, before, false), r.id, due)
      last = dateIn(due, w.zone)
      next = nextAfter(w, at, last) ?? null
    }
    const again = r.again !== null && r.again <= at ? null : r.again
    db.prepare("UPDATE schedules SET next = ?, last = ?, again = ?, state = ?, was = NULL WHERE id = ?").run(next, last, again, next === null && again === null && r.state === "on" ? "over" : r.state, r.id)
    showAgain(db, r.id)
  }

  // One timer for everyone. By person: when the first of theirs is due.
  const first = new Map<string, { a: Access; at: number }>()
  let timer: NodeJS.Timeout | undefined, closed = false
  const failed = (e: unknown) => { if (!closed) console.error(`Reminders failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`) }
  function wind(a: Access): void {
    if (closed) return
    const { at } = chats.open(a).prepare("SELECT min(at) AS at FROM (SELECT min(next) AS at FROM schedules UNION ALL SELECT min(again) FROM schedules)").get() as { at: number | null }
    if (at === null) first.delete(a.person)
    else first.set(a.person, { a, at })
    wait()
  }
  function wait(least = 0): void {
    clearTimeout(timer)
    if (closed || !first.size) return
    timer = setTimeout(look, Math.min(clockEveryMs, Math.max(least, Math.min(...first.values().map((x) => x.at)) - now()))).unref()
  }
  function look(): void {
    let bad = false
    for (const { a, at } of [...first.values()]) if (at <= now()) try { due(a) } catch (e) {
      if (e instanceof NotFound) first.delete(a.person) // they are gone
      else { failed(e); bad = true }
    }
    wait(bad ? clockEveryMs : 0)
  }
  /** Lets all of a person's come that are due. */
  function due(a: Access): void {
    const db = chats.open(a), at = now()
    let some = false
    for (const { id } of db.prepare("SELECT id FROM schedules WHERE next <= ?1 OR again <= ?1 ORDER BY coalesce(min(next, again), next, again)").all({ 1: at })) { transaction(db, () => come(db, rowOf(db, id as string), at)); some = true }
    if (some) { chats.saved(a.space); o.tell?.(a.person); o.came?.(a.person) }
    wind(a)
  }

  return {
    /** Begins with what was due while the server was off. */
    async start(): Promise<void> {
      for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
        if (closed) return
        try { due(server.access(p.id as string, p.space as string)) } catch (e) { failed(e) }
        await new Promise((r) => setImmediate(r)) // so that a person who is already there goes first
      }
    },
    close(): void { closed = true; clearTimeout(timer) },

    /** Those that can still come, the next one first, and those that wait for the person's yes. `all`: also what is over. */
    list(a: Access, all = false): Schedule[] {
      const db = chats.open(a)
      return (db.prepare(`SELECT * FROM schedules WHERE ${all ? "state <> 'declined'" : "state IN ('proposed', 'on', 'paused')"} ORDER BY coalesce(min(next, again), next, again, 9e15), created DESC LIMIT 1000`).all() as Row[]).map((r) => shown(db, r))
    },
    get: (a: Access, id: string): Schedule => { const db = chats.open(a); return shown(db, rowOf(db, id)) },
    /** The times that it came, the last one first. */
    comings: (a: Access, id: string): Coming[] => { const db = chats.open(a); rowOf(db, id); return db.prepare("SELECT due, state, more, done FROM comings WHERE schedule = ? ORDER BY due DESC LIMIT 50").all(id).map((c) => ({ ...c }) as Coming) },

    /** The same ID again gives the one there is. `chat`: where it was asked for. `proposed`: it counts only once the person agrees. */
    set(a: Access, id: string, p: Planned & { bot: string; chat?: string | undefined; proposed?: boolean; outside?: boolean }): Schedule {
      const db = chats.open(a)
      const made = transaction(db, () => {
        const has = db.prepare("SELECT bot FROM schedules WHERE id = ?").get(id)
        if (has) { if (has.bot !== p.bot) throw new Refused("Another reminder already has this ID."); return false }
        findBot(db, p.bot)
        if (p.chat !== undefined && !db.prepare("SELECT 1 FROM chats WHERE id = ? AND bot = ?").get(p.chat, p.bot)) throw new NotFound()
        if (Number(db.prepare("SELECT count(*) AS n FROM schedules WHERE state IN ('proposed', 'on', 'paused')").get()!.n) >= mostOn) throw new Refused(`There are ${mostOn} reminders already. Cancel some of them first.`)
        const { values: v, next } = check(db, p)
        db.prepare("INSERT INTO schedules (id, bot, chat, words, at, zone, repeat, missed, state, next, outside, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, p.bot, p.chat ?? null, v.words, v.at, v.zone, v.repeat && JSON.stringify(v.repeat), v.missed, p.proposed ? "proposed" : "on", p.proposed ? null : next, Number(p.outside ?? false), now())
        return true
      })
      if (made) saved(a)
      return shown(db, rowOf(db, id))
    },
    change: (a: Access, id: string, c: Change, by: { bot?: boolean; version?: number | undefined } = {}): Schedule => edit(a, id, (db, r) => change(db, r, c, by.bot ?? false), by.version),
    turn: (a: Access, id: string, what: "cancel" | "pause" | "resume", by: { bot?: boolean; version?: number | undefined } = {}): Schedule => edit(a, id, (db, r) => turn(db, r, what, by.bot ?? false), by.version),
    /** What a bot would like to do with it, for the person to answer. */
    propose(a: Access, id: string, what: Wants["what"], c: Change = {}): Schedule {
      return edit(a, id, (db, r) => {
        if (r.state === "canceled" || r.state === "declined" || r.state === "proposed") throw new Refused("This reminder isn't on.")
        const set = what === "change" ? check(db, { ...valuesOf(r), ...c }).values : undefined
        db.prepare("UPDATE schedules SET wants = ? WHERE id = ?").run(JSON.stringify({ what, ...(set ? { set } : {}) } satisfies Wants), id)
        showAgain(db, id)
      })
    },
    /** The person's answer, to what is there now. A second one changes nothing. */
    answer: (a: Access, id: string, agreed: boolean): Schedule => edit(a, id, (db, r) => {
      const wants = r.wants === null ? undefined : JSON.parse(r.wants) as Wants
      if (r.state === "proposed") {
        const { values, next } = agreed ? check(db, valuesOf(r)) : { values: valuesOf(r), next: null }
        put(db, id, values, agreed ? "on" : "declined", { next, last: null }, null)
      } else if (wants && !agreed) { db.prepare("UPDATE schedules SET wants = NULL WHERE id = ?").run(id); showAgain(db, id) }
      else if (wants?.what === "change") change(db, r, wants.set!, false)
      else if (wants) turn(db, r, wants.what as "cancel", false)
    }),
    /** As it was before a bot changed it. */
    undo: (a: Access, id: string): Schedule => edit(a, id, (db, r) => {
      if (r.was === null) throw new Refused("There is nothing to take back.")
      const { state, ...v } = JSON.parse(r.was) as Was, last = r.last
      put(db, id, state === "on" ? check(db, v, last).values : v, state, { next: state === "on" ? check(db, v, last).next : null, last }, null)
    }),
    /** The person did what it was about. */
    done: (a: Access, id: string, due: number): Schedule => edit(a, id, (db) => {
      const c = db.prepare("SELECT message, done FROM comings WHERE schedule = ? AND due = ? AND state = 'came'").get(id, due)
      if (!c) throw new NotFound()
      if (c.done !== null) return
      db.prepare("UPDATE comings SET done = ? WHERE schedule = ? AND due = ?").run(now(), id, due)
      db.prepare("UPDATE schedules SET again = NULL, state = CASE WHEN next IS NULL AND state = 'on' THEN 'over' ELSE state END WHERE id = ?").run(id)
      noMore(db, id)
      again(db, c.message as string | null)
    }),
    /** It comes once more, at `at`. Nothing else about it changes. */
    putOff: (a: Access, id: string, at: number): Schedule => edit(a, id, (db, r) => {
      if (r.state === "canceled" || !db.prepare("SELECT 1 FROM comings WHERE schedule = ? AND state = 'came'").get(id)) throw new Refused("This reminder can't be put off.")
      if (at <= now() || at > now() + 366 * 86_400_000) throw new Refused("Choose a time from now on, within a year.")
      db.prepare("UPDATE schedules SET again = ?, state = CASE state WHEN 'over' THEN 'on' ELSE state END WHERE id = ?").run(at, id)
      noMore(db, id)
      showAgain(db, id)
    }),

    /** What the device says that the person wrote from. It is a hint: only the first one ever counts as theirs by itself. */
    seen(a: Access, zone: string): void {
      const db = chats.open(a)
      if (hereZone(db) === zone) return
      db.prepare("UPDATE clock SET here = ?1, own = coalesce(own, ?1), not_own = CASE WHEN not_own = ?1 THEN not_own END").run({ 1: zone })
      o.tell?.(a.person)
    },
    zones(a: Access): Zones {
      const { own, here, not_own } = chats.open(a).prepare("SELECT * FROM clock").get() as { own: string | null; here: string | null; not_own: string | null }
      const now_ = now(), same = own !== null && here !== null && clockIn(now_, own) === clockIn(now_, here)
      return { own, here: here === own || here === not_own || same ? null : here }
    },
    /** The person's own zone. What goes by it moves with it. */
    setZone(a: Access, zone: string): Zones {
      const db = chats.open(a)
      transaction(db, () => {
        db.prepare("UPDATE clock SET own = ?, not_own = NULL").run(zone)
        for (const r of db.prepare("SELECT * FROM schedules WHERE zone IS NULL AND state IN ('proposed', 'on', 'paused')").all() as Row[]) {
          const next = r.state === "on" ? nextAfter({ at: r.at, zone, repeat: valuesOf(r).repeat }, now(), r.last) ?? null : null
          db.prepare("UPDATE schedules SET next = ?, version = version + 1, state = ? WHERE id = ?").run(next, r.state === "on" && next === null && r.again === null ? "over" : r.state, r.id)
          showAgain(db, r.id)
        }
      })
      saved(a)
      return this.zones(a)
    },
    /** Theirs stays, though they are in another one now. */
    keepZone(a: Access): Zones { chats.open(a).prepare("UPDATE clock SET not_own = here").run(); o.tell?.(a.person); return this.zones(a) },
  }
  function again(db: Db, message: string | null): void {
    const m = message && db.prepare("UPDATE messages SET n = ? WHERE id = ? RETURNING chat").get(nextN(db), message)
    if (m) touch(db, m.chat as string)
  }
}
export type Schedules = ReturnType<typeof openSchedules>
