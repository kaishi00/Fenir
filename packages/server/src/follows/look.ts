// How a bot's look at what is due comes out: what it says of each thing, checked and saved in one step with its message and the notice of it.
// The functions here run in the caller's transaction.
import { addDid, fenirSays, nextN, touch } from "../chats.ts"
import { zoneNow } from "../days.ts"
import { Refused } from "../commands.ts"
import { note } from "../notices/store.ts"
import { untagged } from "../outside.ts"
import { clockIn, momentInWords, momentOf } from "../schedules/times.ts"
import type { Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { codeOf, followsUp, lookAfterFailure, lookedAt, noteFollow, resolveFollow, rowOf, type FollowRow } from "./store.ts"
import { finishTool, mayUse } from "./is.ts"
import { countSince, cut, newestSaid, saidSince } from "./pack.ts"
import { whenOf } from "./tool.ts"
import { hourMs, morning, morningOf } from "./when.ts"

export type Wake = { chat: string; bot: string; at: number; forgot: number; items: number; exact: number; low: number; heard: number; state: "open" | "told" | "quiet" | "failed" | "dropped"; ended: number | null }
export const wakeOf = (db: Db, chat: string): Wake | undefined => db.prepare("SELECT * FROM wakes WHERE chat = ?").get(chat) as Wake | undefined
/** Before this hour, and from the other on, nobody is told of what can wait. */
const evening = 22
/** Tokens of what the person wrote meanwhile that go along at once. The rest comes next. */
const newsAtOnce = 1500

/** Its bot forgot something, follows up on nothing any more, may not use this plan any more, or what it is about or was given is gone. Then all that it did is thrown away. */
export function isStale(db: Db, w: Wake): boolean {
  if (!followsUp(db, w.bot) || db.prepare("SELECT forgot FROM bots WHERE id = ?").get(w.bot)!.forgot !== w.forgot || !mayUse(db, w.bot, db.prepare("SELECT account FROM chats WHERE id = ?").get(w.chat)!.account as string | null)) return true
  return Number(db.prepare("SELECT count(*) AS n FROM wake_items WHERE wake = ?").get(w.chat)!.n) !== w.items
    || db.prepare("SELECT 1 FROM wake_items i, json_each(i.since) s WHERE i.wake = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE id = s.value) LIMIT 1").get(w.chat) !== undefined
}

const isOpen = (f: FollowRow) => f.state === "open" || f.state === "told"
type Item = { f: FollowRow; version: number; since: string[] }
const itemsOf = (db: Db, wake: string): Item[] => (db.prepare("SELECT follow, version, since FROM wake_items WHERE wake = ?").all(wake) as { follow: string; version: number; since: string }[]).map((i) => ({ f: rowOf(db, i.follow), version: i.version, since: JSON.parse(i.since) as string[] }))

/** What the person did meanwhile that it hasn't heard of. It is heard of from here on, and what comes of the look hangs on that too. `outside`: files came with it. `ends`: it was about to end. */
export function newsFor(db: Db, w: Wake, ends = true): { text: string; outside: boolean } | undefined {
  const items = itemsOf(db, w.chat).filter((i) => i.f.version !== i.version), zone = zoneNow(db), said: ReturnType<typeof saidSince> = []
  const newest = newestSaid(db, w.bot)
  // What was heard last can have been deleted since.
  if (newest < w.heard) db.prepare("UPDATE wakes SET heard = ? WHERE chat = ?").run(newest, w.chat)
  if (!items.length && newest <= w.heard) return undefined
  for (const { f } of items) db.prepare("UPDATE wake_items SET version = ? WHERE wake = ? AND follow = ?").run(f.version, w.chat, f.id)
  let room = newsAtOnce
  for (const m of saidSince(db, w.bot, { row: w.heard }, 100)) { const text = cut(m.text, 400); if (said.length && (room -= estimate(text)) < 0) break; said.push({ ...m, text }) }
  const heard = said.at(-1)?.row ?? w.heard, more = countSince(db, w.bot, { row: heard })
  db.prepare("UPDATE wakes SET heard = ? WHERE chat = ?").run(heard, w.chat)
  const all = db.prepare("SELECT follow, since FROM wake_items WHERE wake = ?").all(w.chat) as { follow: string; since: string }[]
  for (const { follow, since } of all) db.prepare("UPDATE wake_items SET since = ? WHERE wake = ? AND follow = ?").run(JSON.stringify([...new Set([...JSON.parse(since) as string[], ...said.map((m) => m.id)])]), w.chat, follow)
  const lines = [
    ...items.map(({ f }) => `- [${codeOf(f.id)}] ${isOpen(f) ? `is another now: ${f.what}${f.look ? ` Next: ${f.look}` : ""}${f.next === null ? "" : ` To look at ${momentInWords(f.next, zone)}.`}` : f.state === "dismissed" ? "The person doesn't want to hear of it. Say nothing about it." : "It is closed. Say nothing about it."}`),
    ...said.map((m) => `- They wrote: ${m.text}`),
    ...(more ? [`- They wrote ${more} more after that, which you get next.`] : []),
  ]
  return { text: untagged(`Something came meanwhile, so this ${ends ? "hasn't ended" : "didn't run"}:\n${lines.join("\n")}\n\nIf it changes what you say or what becomes of these things, change that.${ends ? " Then use finish again." : ""}`), outside: items.some((i) => i.f.outside > 0) || said.some((m) => m.outside > 0) }
}

type Came = { f: FollowRow; since: string[]; open: boolean; announced?: string; at?: string; what?: string; look?: string; known?: string; told?: string }
export type Outcome = { message: string; items: Came[] }
const text = (o: Record<string, unknown>, name: string): string | undefined => {
  const v = o[name]
  if (v === undefined || v === null || v === "") return undefined
  if (typeof v !== "string") throw new Refused(`"${name}" has to be a text.`)
  return v.trim() || undefined
}
/** What a model gave to `finish`. What was closed meanwhile is left out of it. */
export function outcomeOf(db: Db, w: Wake, input: Record<string, unknown>, now: number): Outcome {
  const all = itemsOf(db, w.chat), left = all.filter((i) => isOpen(i.f) && (i.f.latest === null || i.f.latest >= now)), given = Array.isArray(input.items) ? input.items as unknown[] : [], message = text(input, "message") ?? "", items: Came[] = []
  for (const x of given) {
    if (typeof x !== "object" || x === null) throw new Refused('Each of "items" has a code and what becomes of it.')
    const o = x as Record<string, unknown>, code = text(o, "code"), i = all.find((i) => codeOf(i.f.id) === code)
    if (!i) throw new Refused(`There is no "${code ?? ""}" here. These are due: ${left.map((i) => codeOf(i.f.id)).join(", ")}.`)
    if (!left.includes(i) || items.some((c) => c.f.id === i.f.id)) continue
    if (o.now !== "closed" && o.now !== "open") throw new Refused('"now" has to be closed or open.')
    const at = text(o, "at"), when = whenOf(at), some = { what: text(o, "what"), look: text(o, "look"), known: text(o, "known"), told: text(o, "told"), announced: text(o, "announced") }
    if (at !== undefined && when === undefined) throw new Refused('"at" is a day or a time on the clock there, such as 2027-01-08 or 2027-01-08T15:00.')
    if (when !== undefined && momentOf(when, zoneNow(db), morning) <= now) throw new Refused(`"at" has to be later than now: it is ${momentInWords(now, zoneNow(db))}.`)
    if (when !== undefined && some.what === undefined && isAfter(db, i.f, when)) throw new Refused(`After ${clockIn(i.f.latest!, zoneNow(db))} it is no use any more. Close it, or if it was moved, say in "what" what it is now.`)
    if (some.told !== undefined && !message) throw new Refused('"told" is only for what your message says.')
    if (some.told !== undefined) isNews(i.f, text(o, "news"), zoneNow(db), now)
    items.push({ f: i.f, since: i.since, open: o.now === "open", ...(when === undefined ? {} : { at: when }), ...Object.fromEntries(Object.entries(some).filter(([, v]) => v !== undefined)) })
  }
  const missing = left.filter((i) => !items.some((c) => c.f.id === i.f.id))
  if (missing.length) throw new Refused(`Say in "items" what becomes of ${missing.map((i) => codeOf(i.f.id)).join(", ")} too.`)
  if (!left.length) return { message: "", items } // nothing of what it could be about is wanted any more
  if (message && !items.some((c) => c.told)) throw new Refused('Say in "told", at each thing that your message is about, what it tells them of it.')
  if (!message && db.prepare("SELECT 1 FROM wake_set w JOIN schedules s ON s.id = w.schedule AND s.version = w.version WHERE w.wake = ? AND (s.wants IS NOT NULL OR s.state = 'proposed')").get(w.chat)) throw new Refused("The person has to agree to what you would like to change or set. They see the card for it with your message, so say there what and why.")
  if (!message && db.prepare("SELECT 1 FROM helps WHERE wake = ?").get(w.chat)) throw new Refused("You started a task, so say in your message what you started and for what, in one line.")
  return { message, items }
}

/** So long before it is of no use any more, they are asked for it once more. */
const lastDayMs = 36 * hourMs
/** Refuses to tell what they know already, and to ask again for what they were told of, except once at its end. An unanswered question is no reason to repeat it. */
function isNews(f: FollowRow, news: string | undefined, zone: string, now: number): void {
  const code = codeOf(f.id)
  if (news === "same") throw new Refused(`They know that about ${code} already, so leave it out of your message, and leave out its "told".`)
  if (news !== "new" && news !== "needed") throw new Refused(`Say in "news" why you tell them of ${code}: "new", "needed" or "same".`)
  if (news === "new" || f.told_at === null) return
  const last = f.latest === null ? null : f.latest - lastDayMs
  if (last !== null && now >= last && f.told_at < last) return
  throw new Refused(`You told them of ${code} on ${momentInWords(f.told_at, zone)}. That they haven't answered is no reason to ask again, so leave it out of your message, and leave out its "told".${last !== null && now < last ? ` You can ask once more from ${momentInWords(last, zone)} on.` : ""}`)
}

/** Whether that is after its last day. */
const isAfter = (db: Db, f: FollowRow, at: string): boolean => f.latest !== null && momentOf(at, zoneNow(db), morning) > f.latest
/** When someone may be told: at night only of what can't wait until the morning. */
function tellsAt(about: FollowRow[], zone: string, now: number): number {
  const hour = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone).hour
  if (hour >= morning && hour < evening) return now
  const next = morningOf(now, zone, hour < morning ? 0 : 1)
  return about.some((f) => f.latest !== null && f.latest < next) ? now : next
}

/** Saves all that came of it. `answer`: that of the bot which said so. */
export function settle(db: Db, w: Wake, o: Outcome, answer: string, now: number): void {
  const zone = zoneNow(db), outside = db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(w.chat) !== undefined
  for (const c of o.items) {
    const from = [...c.since, answer], again = c.at === undefined ? {} : { again: momentOf(c.at, zone, morning), exact: c.at.includes("T") }
    const words = { ...(c.look === undefined ? {} : { look: c.look }), ...(c.known === undefined ? {} : { known: c.known }) }
    if (c.open && c.what !== undefined) noteFollow(db, c.f.id, { what: c.what, outside, from, ...(c.at !== undefined && isAfter(db, c.f, c.at) ? { until: null } : {}) }, now)
    if (!c.open) resolveFollow(db, c.f.id, now, true)
    if (!c.open && c.told !== undefined) db.prepare("UPDATE follows SET told_at = ? WHERE id = ?").run(now, c.f.id)
    if (c.open) db.prepare("UPDATE wake_items SET same = ?, announced = ? WHERE wake = ? AND follow = ?").run(Number(isSame(db, w, c)), Number(c.announced !== undefined), w.chat, c.f.id)
    if (c.open) lookedAt(db, c.f.id, { ...words, ...again, from, outside, ...(c.told === undefined ? { came: "waits" } : { came: "told", told: c.told }) }, now)
    if (c.open && c.at === undefined) lookAfterFailure(db, c.f.id, now, true)
  }
  if (o.message) {
    const home = db.prepare("SELECT parent FROM chats WHERE id = ?").get(w.chat)!.parent as string, { id } = fenirSays(db, home, { kind: "followed", wake: w.chat }, { now, text: o.message, outside })
    // What it set, and what it would like to change, which waits for their yes.
    for (const { schedule } of db.prepare("SELECT DISTINCT d.value ->> 'id' AS schedule FROM messages m, json_each(m.did) d WHERE m.chat = ? AND m.did IS NOT NULL AND d.value ->> 'kind' = 'schedule'").all(w.chat)) addDid(db, id, { kind: "schedule", id: schedule as string })
    note(db, id, "done", tellsAt(o.items.filter((c) => c.told).map((c) => c.f), zone, now))
  }
  close(db, w, o.message ? "told" : "quiet", now)
}
function close(db: Db, w: Wake, state: Wake["state"], now: number): void {
  db.prepare("UPDATE wakes SET state = ?, ended = ? WHERE chat = ?").run(state, now, w.chat)
  // What it was given has its own places, so it isn't kept here a second time.
  db.prepare("UPDATE messages SET text = '' WHERE chat = ? AND sender = 'fenir'").run(w.chat)
}
/** Whether a look brought nothing new: nothing was told and nobody said anything since, or it only led to one more task for the same. */
function isSame(db: Db, w: Wake, c: Came): boolean {
  if (c.since.length) return false
  return c.told === undefined || db.prepare("SELECT 1 FROM helps WHERE wake = ?1 AND follow = ?2").get({ 1: w.chat, 2: c.f.id }) !== undefined && Number(db.prepare("SELECT count(*) AS n FROM helps WHERE follow = ?").get(c.f.id)!.n) > 1
}
/** After so many looks in a row that brought nothing new, the time to the next one grows with how long that has been so. */
const sameFrom = 3, leastMs = hourMs / 2
/** Refuses a next look that comes sooner than makes sense by now. Something announced for a time counts more, but not twice in a row if nothing came of it. */
export function spaced(db: Db, w: Wake, o: Outcome, now: number): void {
  const zone = zoneNow(db)
  for (const c of o.items) {
    if (!c.open || c.at === undefined || !isSame(db, w, c)) continue
    const before = db.prepare("SELECT w.at, i.same, i.announced FROM wake_items i JOIN wakes w ON w.chat = i.wake WHERE i.follow = ? AND w.state IN ('told', 'quiet') ORDER BY w.at DESC, w.rowid DESC").all(c.f.id) as { at: number; same: number; announced: number }[]
    const end = before.findIndex((b) => !b.same), row = end < 0 ? before : before.slice(0, end), least = row.length + 1 < sameFrom ? 0 : Math.max(leastMs, (now - row.at(-1)!.at) / 4), at = momentOf(c.at, zone, morning)
    if (at - now >= least || (c.announced !== undefined && !row[0]?.announced)) continue
    throw new Refused(`You looked at ${codeOf(c.f.id)} ${row.length + 1} times in a row and nothing was new, so wait longer now: until ${clockIn(now + least + hourMs / 12, zone)} or later.${c.announced === undefined ? ' If something is announced for a time before that, say in "announced" what.' : ""}`)
  }
}
/** It came to nothing. It is looked at again an hour later, then after two, four and so on up to a day if it goes on like that, but while it is still of use. `busy`: only the model couldn't answer, so it begins with minutes, or `until`, if that is known. */
export function fail(db: Db, w: Wake, now: number, busy?: { until?: number | undefined }): void {
  const later = db.prepare("UPDATE follows SET next = ?1, earliest = iif(exact = 1, ?1, earliest) WHERE id = ?2"), first = busy ? hourMs / 12 : hourMs
  for (const { f } of itemsOf(db, w.chat)) if (isOpen(f) && f.next !== null && f.next <= now) {
    const at = Math.max(busy?.until ?? 0, now + Math.min(24 * hourMs, first * 2 ** failedInARow(db, f.id)))
    later.run({ 1: f.latest === null || at <= f.latest ? at : Math.min(f.latest, Math.max(now + hourMs / 60, Math.floor((now + f.latest) / 2))), 2: f.id })
  }
  close(db, w, "failed", now)
}
/** The person stopped it, so nobody looks at this again until something about it is said that has a new time. */
export function rest(db: Db, w: Wake, now: number): void {
  for (const { f } of itemsOf(db, w.chat)) if (isOpen(f)) db.prepare("UPDATE follows SET next = NULL, began = iif(began IS NULL, NULL, json_set(began, '$.next', NULL)), version = version + 1 WHERE id = ?").run(f.id)
  close(db, w, "failed", now)
}
/** What it asks in the middle of a look stands in its Bot Chat, since no list has the look itself. */
export function asksThere(db: Db, w: Wake, message: string, now: number): void {
  const { parent, title } = db.prepare("SELECT parent, title FROM chats WHERE id = ?").get(w.chat) as { parent: string; title: string }, asked = db.prepare("SELECT id FROM approvals WHERE message = ? AND answer IS NULL ORDER BY rowid DESC LIMIT 1").get(message)!.id as string
  const { id } = fenirSays(db, parent, { kind: "task", task: w.chat, title, state: "waiting", why: "approval" }, { now, text: "A follow-up needs your answer." })
  addDid(db, id, { kind: "approval", id: asked })
  db.prepare("UPDATE notices SET created = ? WHERE message = ?").run(tellsAt(itemsOf(db, w.chat).map((i) => i.f), zoneNow(db), now), message)
}
/** What a look that is thrown away had asked there is for nobody any more. */
export function asksNoMore(db: Db, w: Wake): void {
  const { parent } = db.prepare("SELECT parent FROM chats WHERE id = ?").get(w.chat) as { parent: string }
  for (const { id } of db.prepare("SELECT id FROM messages WHERE chat = ? AND sender = 'fenir' AND card ->> 'task' = ? AND card ->> 'state' = 'waiting'").all(parent, w.chat)) {
    db.prepare("UPDATE messages SET text = '', card = json_set(card, '$.state', 'stopped', '$.why', NULL), n = ? WHERE id = ?").run(nextN(db), id!)
    touch(db, parent)
  }
}
/** Of the looks before this one, which is still open. */
const failedInARow = (db: Db, follow: string): number => {
  const all = db.prepare("SELECT w.state FROM wake_items i JOIN wakes w ON w.chat = i.wake WHERE i.follow = ? AND w.state IN ('told', 'quiet', 'failed') ORDER BY w.at DESC, w.rowid DESC LIMIT 6").all(follow), n = all.findIndex((w) => w.state !== "failed")
  return n < 0 ? all.length : n
}
/** Whether it is due at a set time, and not only on a day. */
export const isExact = (f: FollowRow): boolean => f.exact === 1 && f.next === f.earliest
/** From when on it may come up: what has no set time never does at night, unless it is of no use in the morning. */
export function comesAt(f: FollowRow, zone: string, now: number): number {
  const next = f.next!, at = Math.max(next, now), hour = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone).hour
  const day = morningOf(at, zone, hour < morning ? 0 : 1)
  return isExact(f) || (hour >= morning && hour < evening) || (f.latest !== null && f.latest < day) ? next : day
}

/** What the answer said with `finish`, if that counted and is the last thing it did. */
export function finishedIn(db: Db, answer: string): Record<string, unknown> | undefined {
  const last = db.prepare("SELECT name, input, result, failed FROM parts WHERE message = ? AND call IS NOT NULL ORDER BY nr DESC LIMIT 1").get(answer)
  return last?.name === finishTool && last.result !== null && !last.failed ? JSON.parse(last.input as string) as Record<string, unknown> : undefined
}
/** Looks whether that can be saved, and saves nothing. */
export function tried(db: Db, w: Wake, input: Record<string, unknown>, answer: string, now: number): void {
  db.exec("SAVEPOINT tried")
  try { settle(db, w, outcomeOf(db, w, input, now), answer, now) } finally { db.exec("ROLLBACK TO tried; RELEASE tried") }
}
