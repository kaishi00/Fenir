// What each bot means to come back to. No model has a part in this file. An item has a few words of a model's own on what matters and what to look at, and
// says where that was said. What was said there, and since then, is read from the chats each time, so what is forgotten or deleted can't come back from here.
// The functions with a `Db` run in the caller's transaction, since what a bot does and what it notes about it are saved together.
import type { Follow, Follows } from "@fenir/protocol"
import { findBot } from "../bots.ts"
import type { Chats } from "../chats.ts"
import { Refused } from "../commands.ts"
import { zoneNow } from "../days.ts"
import { placeOf, type Place } from "../memory/places.ts"
import { quotedWhole } from "../memory/quotes.ts"
import { isHidden } from "../memory/readable.ts"
import { looksSecret } from "../memory/secrets.ts"
import { NotFound, transaction, type Access, type Db } from "../storage.ts"
import { followsUp } from "./is.ts"
import { dayMs, firstLook, hourMs, movedLook, nextLook, timesOf } from "./when.ts"

/** So many letters each may have, since all of them go into requests. */
export const letters = { what: 200, why: 300, look: 300, known: 600, told: 300 }
/** One that came up longer ago than that while the bot had this off is too old. */
const oldMs = 7 * dayMs
const isOpen = "state IN ('open', 'told')"

export type FollowRow = Omit<Follow, "chat" | "quote" | "exact"> & { start: number; length: number; made: string; outside: number; exact: number; looks: number; told_at: number | null; began: string | null }
type Words = { look?: string; known?: string }
/** `message` and `quote`: where the person asked for it, or the bot promised it. Without a quote it is all of the message. `apart`: also if something else from the same words is there. `made`: the answer or the reading that saves it. `outside`: whether that had read something that neither of them wrote. */
export type NewFollow = Words & { id: string; what: string; why: string; at?: string; until?: string; message: string; quote?: string; made: string; outside?: boolean; apart?: boolean }
/** What is about something else now, such as another day, needs other words too. `from`: the messages that it comes from. `outside`: also something that neither the person nor the bot wrote. */
export type Noted = Words & { what?: string; why?: string; outside?: boolean; at?: string; until?: string | null; from: string[] }
/** What came of a look. `again`: when to look next, in ms, and `exact`: whether that is a time, not before which it makes sense. `told`: what the person was told. */
export type Looked = Words & { from: string[]; outside?: boolean } & ({ came: "waits"; again?: number; exact?: boolean } | { came: "told"; told: string; again?: number; exact?: boolean } | { came: "resolved" })

export { followsUp }
export function rowOf(db: Db, id: string): FollowRow { const r = db.prepare("SELECT * FROM follows WHERE id = ?").get(id) as FollowRow | undefined; if (!r) throw new NotFound(); return r }
function openOf(db: Db, id: string, now: number): FollowRow { expire(db, now); const r = rowOf(db, id); if (r.state !== "open" && r.state !== "told") throw new Refused("This isn't open any more."); return r }
function wordsOf(field: keyof typeof letters, x: string): string {
  const text = x.replace(/\s+/g, " ").trim()
  if (text.length > letters[field]) throw new Refused(`"${field}" has at most ${letters[field]} characters.`)
  if (looksSecret(text)) throw new Refused("Something here looks like a password, a key or a card number, so it isn't kept.")
  return text
}

/** What a model calls one. */
export const codeOf = (id: string): string => `f-${id.slice(0, 8)}`
/** The open ones of a bot, the next one first. */
export function openIn(db: Db, bot: string, now: number): FollowRow[] {
  expire(db, now)
  return db.prepare(`SELECT * FROM follows WHERE bot = ? AND ${isOpen} ORDER BY next IS NULL, next, created`).all(bot) as FollowRow[]
}
/** Those whose time is over are closed. */
export function expire(db: Db, now: number): void {
  db.prepare(`UPDATE follows SET state = 'expired', closed = latest, next = NULL, version = version + 1 WHERE ${isOpen} AND latest < ?`).run(now)
}

/** Where it was said, in whole words that weren't forgotten. */
function said(db: Db, message: string, text: string, quote: string | undefined): Place | undefined {
  if (quote === undefined) { const all = { message, start: 0, length: text.length }; return text.trim() && !isHidden(db, all) ? all : undefined }
  for (let from = 0; ;) {
    const p = placeOf(message, text.slice(from), quote), place = p && { ...p, start: from + p.start }
    if (!place || (quotedWhole(text.slice(place.start, place.start + place.length), quote) && !isHidden(db, place))) return place
    from = place.start + place.length
  }
}

/** Gives its ID, or that of the one there is: a message that was read before brings nothing back, also not what the person dismissed. */
export function saveFollow(db: Db, bot: string, f: NewFollow, now: number): string {
  findBot(db, bot)
  if (!followsUp(db, bot)) throw new Refused("This bot doesn't follow up on things by itself.")
  const same = db.prepare("SELECT bot FROM follows WHERE id = ?").get(f.id)
  if (same) { if (same.bot !== bot) throw new Refused("Something else already has this ID."); return f.id }
  const m = db.prepare("SELECT m.text, m.sender, m.outside FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ? AND c.bot = ?").get(f.message, bot) as { text: string; sender: string; outside: number } | undefined
  if (!m) throw new NotFound()
  // A page can't start one: what an answer says that read one may be the page's words.
  const place = m.sender === "person" || (m.sender === "model" && !m.outside) ? said(db, f.message, m.text, f.quote) : undefined
  if (!place) throw new Refused("Nobody said that in this message.")
  // What a task waits for is about the same words, but it is something else.
  const before = f.apart ? undefined : db.prepare("SELECT id FROM follows WHERE bot = ? AND message = ? AND made <> ? AND start < ? AND start + length > ? AND id NOT IN (SELECT chat FROM tasks) ORDER BY created LIMIT 1").get(bot, f.message, f.made, place.start + place.length, place.start)
  if (before) return before.id as string
  expire(db, now)
  const what = wordsOf("what", f.what), zone = zoneNow(db), t = timesOf({ at: f.at, until: f.until }, zone, now)
  if (!what) throw new Refused("Say what it is about.")
  db.prepare("INSERT INTO follows (id, bot, message, start, length, made, outside, what, why, look, known, earliest, exact, latest, next, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(f.id, bot, f.message, place.start, place.length, f.made, Number(f.outside ?? false), what, wordsOf("why", f.why), wordsOf("look", f.look ?? ""), wordsOf("known", f.known ?? ""), t.earliest, Number(t.exact), t.latest, firstLook(t, zone, now), now)
  return f.id
}

/** What is changed now hangs on these messages: without one of them it goes back to how it began. */
function hangs(db: Db, f: FollowRow, from: string[]): void {
  const inBot = db.prepare("SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat WHERE m.id = ? AND c.bot = ?"), add = db.prepare("INSERT INTO follow_sources (follow, message) VALUES (?, ?) ON CONFLICT DO NOTHING")
  for (const m of new Set(from)) { if (!inBot.get(m, f.bot)) throw new NotFound(); add.run(f.id, m) }
  const { what, why, earliest, exact, latest, next } = f
  if (from.length && f.began === null) db.prepare("UPDATE follows SET began = ? WHERE id = ?").run(JSON.stringify({ what, why, earliest, exact, latest, next }), f.id)
}
const newer = (f: FollowRow, w: Words) => [w.look === undefined ? f.look : wordsOf("look", w.look), w.known === undefined ? f.known : wordsOf("known", w.known)] as const

/** Something was said that changes it. A new time takes the place of the old one. */
export function noteFollow(db: Db, id: string, n: Noted, now: number): void {
  const f = openOf(db, id, now), zone = zoneNow(db), what = n.what === undefined ? f.what : wordsOf("what", n.what)
  if (!what) throw new Refused("Say what it is about.")
  let { earliest, exact, latest, next } = f
  if (n.at !== undefined || n.until !== undefined) {
    const t = timesOf({ at: n.at, until: n.until ?? undefined }, zone, now)
    if (n.at !== undefined) { earliest = t.earliest; exact = Number(t.exact) }
    if (n.until !== undefined) latest = t.latest
    if (earliest !== null && latest !== null && latest < earliest) throw new Refused("It can't help only until before the first look.")
    const t2 = { earliest, exact: exact === 1, latest }
    next = n.at !== undefined ? firstLook(t2, zone, now) : movedLook({ ...t2, next, looked: f.looked, looks: f.told_at === null ? f.looks : Infinity }, f.latest, zone, now)
  }
  hangs(db, f, n.from)
  db.prepare("UPDATE follows SET what = ?, why = ?, look = ?, known = ?, outside = max(outside, ?), earliest = ?, exact = ?, latest = ?, next = ?, version = version + 1 WHERE id = ?").run(what, n.why === undefined ? f.why : wordsOf("why", n.why), ...newer(f, n), Number(n.outside ?? false), earliest, exact, latest, next, id)
}
/** What its bot had set for it isn't wanted any more either. What the person changed since is theirs, and stays. */
function unset(db: Db, id: string): void {
  db.prepare("UPDATE comings SET act = NULL, old = 1 WHERE reaches IS NOT NULL AND delivered IS NULL AND schedule IN (SELECT id FROM schedules WHERE follow = ?)").run(id)
  db.prepare("UPDATE schedules SET state = 'canceled', next = NULL, again = NULL, was = NULL, wants = NULL, version = version + 1 WHERE follow = ? AND state IN ('proposed', 'on', 'paused')").run(id)
}
/** The person settled it, or it settled itself. `goesOn`: its bot closed it while it looked, so what it set for it still comes. */
export function resolveFollow(db: Db, id: string, now: number, goesOn = false): void {
  openOf(db, id, now)
  if (!goesOn) unset(db, id)
  db.prepare("UPDATE follows SET state = 'resolved', closed = ?, next = NULL, version = version + 1 WHERE id = ?").run(now, id)
}
/** The person doesn't want to hear of it. `next` stays, for a change of mind. */
export function dismissFollow(db: Db, id: string, now: number): void {
  openOf(db, id, now)
  unset(db, id)
  db.prepare("UPDATE follows SET state = 'dismissed', closed = ?, version = version + 1 WHERE id = ?").run(now, id)
}
/** The bot looked. What it told once comes up again at the time that it named, or once on its last day. */
export function lookedAt(db: Db, id: string, l: Looked, now: number): void {
  const f = openOf(db, id, now), zone = zoneNow(db), looks = f.looks + 1, told = l.came === "told" ? wordsOf("told", l.told) : f.told
  if (l.came === "told" && !told) throw new Refused("Say what the person was told.")
  hangs(db, f, l.from)
  const wanted = l.came === "resolved" ? undefined : l.again
  const after = (latest: number | null, again?: number) => (l.came === "resolved" ? null : nextLook(latest, l.came === "told" || f.told_at !== null ? Infinity : looks, zone, now, again)), next = after(f.latest, wanted)
  // Without its sources it goes on from this look too, except that a time that is still to come stays.
  const began = JSON.parse(rowOf(db, id).began ?? "null") as { latest: number | null; next: number | null } | null
  if (began && !(l.came === "waits" && f.told_at === null && began.next !== null && began.next > now)) db.prepare("UPDATE follows SET began = ? WHERE id = ?").run(JSON.stringify({ ...began, next: after(began.latest, l.from.length ? undefined : wanted) }), id)
  db.prepare("UPDATE follows SET look = ?, known = ?, outside = max(outside, ?), told = ?, told_at = ?, state = ?, looked = ?, looks = ?, next = ?, closed = ?, version = version + 1 WHERE id = ?")
    .run(...newer(f, l), Number(l.outside ?? false), told, l.came === "told" ? now : f.told_at, l.came === "waits" ? f.state : l.came, now, looks, next, l.came === "resolved" ? now : null, id)
  if (l.came !== "resolved" && l.exact !== undefined && next !== null && next === l.again) db.prepare("UPDATE follows SET earliest = next, exact = ? WHERE id = ?").run(Number(l.exact), id)
}

export function openFollows(chats: Chats, o: { now?: () => number } = {}) {
  const { now = Date.now } = o
  function shown(db: Db, f: FollowRow): Follow {
    const { start, length, made: _, outside: __, looks: ___, told_at: ____, began: _____, ...rest } = f, m = db.prepare("SELECT chat, text FROM messages WHERE id = ?").get(f.message)!
    return { ...rest, next: f.closed === null ? f.next : null, exact: f.exact === 1, chat: m.chat as string, quote: (m.text as string).slice(start, start + length).trim() }
  }
  chats.showsCard("followed", (a, card) => {
    const about = chats.open(a).prepare("SELECT f.what, m.chat, f.message FROM wake_items i JOIN follows f ON f.id = i.follow JOIN messages m ON m.id = f.message WHERE i.wake = ? AND f.told_at IS NOT NULL ORDER BY f.created").all(card.wake) as { what: string; chat: string; message: string }[]
    return { card: { ...card, ...(about.length ? { about: about.map((x) => ({ ...x })) } : {}) } }
  })
  chats.showsDid("follow", (a, id) => { const db = chats.open(a), f = db.prepare("SELECT * FROM follows WHERE id = ?").get(id) as FollowRow | undefined; return f && { kind: "follow", follow: shown(db, f) } })
  return {
    /** The next one first. `all`: also those that are closed, the last one first. */
    list(a: Access, bot: string, all = false): Pick<Follows, "on" | "follows"> {
      const db = chats.open(a)
      findBot(db, bot)
      expire(db, now())
      const rows = db.prepare(`SELECT * FROM follows WHERE bot = ? ${all ? "" : `AND ${isOpen}`} ORDER BY closed IS NOT NULL, closed DESC, next IS NULL, next, created LIMIT 500`).all(bot) as FollowRow[]
      return { on: followsUp(db, bot), follows: rows.map((f) => shown(db, f)) }
    },
    /** Off, all of it waits as it is. On again, what is too old by then is closed. */
    turn(a: Access, bot: string, on: boolean): Pick<Follows, "on" | "follows"> {
      const db = chats.open(a)
      transaction(db, () => {
        findBot(db, bot)
        if (on && !followsUp(db, bot)) {
          expire(db, now())
          db.prepare(`UPDATE follows SET state = 'expired', closed = ?1, next = NULL, version = version + 1 WHERE bot = ?2 AND ${isOpen} AND next < ?3`).run({ 1: now(), 2: bot, 3: now() - oldMs })
        }
        db.prepare("UPDATE bots SET follows = ? WHERE id = ?").run(Number(on), bot)
      })
      return this.list(a, bot)
    },
    /** What the person says about one: they don't want it, or they do after all. `version`: what it was when they looked at it. */
    answer(a: Access, id: string, what: "dismiss" | "reopen", version?: number): Follow {
      const db = chats.open(a)
      transaction(db, () => {
        expire(db, now())
        const f = rowOf(db, id), open = f.state === "open" || f.state === "told"
        if (what === "dismiss" ? !open : open) return // asked twice
        if (version !== undefined && version !== f.version) throw new Refused("This was changed in the meantime. Look at it again.")
        if (what === "dismiss") { dismissFollow(db, id, now()); return }
        if (f.state !== "dismissed") throw new Refused("This is over.")
        if (f.latest !== null && f.latest < now()) throw new Refused("The last moment at which it would help has passed.")
        db.prepare("UPDATE follows SET state = iif(told_at IS NULL, 'open', 'told'), closed = NULL, version = version + 1 WHERE id = ?").run(id)
      })
      return shown(db, rowOf(db, id))
    },
  }
}
export type FollowUps = ReturnType<typeof openFollows>

/** Tasks that the bot started by itself for one thing, how many of the last ones failed in a row, and when the newest of those ended. */
export function failedFor(db: Db, follow: string): { failed: number; ended: number } {
  const all = db.prepare("SELECT t.state, coalesce(t.ended, h.at) AS ended FROM helps h JOIN tasks t ON t.chat = h.task WHERE h.follow = ? AND h.wake <> '' ORDER BY h.at DESC, h.rowid DESC").all(follow) as { state: string; ended: number }[], worked = all.findIndex((t) => t.state !== "failed")
  return { failed: worked < 0 ? all.length : worked, ended: all[0]?.ended ?? 0 }
}
/** How long after so many failures in a row the next try comes: an hour after two, then 2, 4 and so on, up to a day. */
export const waitAfter = (failed: number): number => Math.min(dayMs, hourMs * 2 ** (failed - 2))
/** Has the bot look again when it makes sense to try once more, if it would look later. `none`: also if it wouldn't look at all. In the caller's transaction. */
export function lookAfterFailure(db: Db, follow: string, now: number, none = false): void {
  const { failed, ended } = failedFor(db, follow), at = ended + waitAfter(failed)
  // Once that time has passed, the bot had its chance to try again and chose not to.
  if (failed && at > now) db.prepare("UPDATE follows SET next = ?1, earliest = iif(exact = 1, ?1, earliest) WHERE id = ?2 AND state IN ('open', 'told') AND (iif(next IS NULL, ?3, next > ?1)) AND (latest IS NULL OR latest >= ?1)").run({ 1: at, 2: follow, 3: Number(none) })
}
