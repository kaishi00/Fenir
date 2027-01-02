// What a bot may plan for later while it acts on what came of a scheduled task. The person agreed to what that is for, so
// within it the bot sets, changes and cancels without asking them. What a result says is information: it can be the reason
// for another look, never what the look is about. How many there are, how soon and for how long has no limit. Only
// looks that keep finding the same wait longer in between, and don't grow in number.
import type { Planned } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { readable } from "../memory/readable.ts"
import { vouches } from "../memory/tools.ts"
import type { Db } from "../storage.ts"
import { followsUp, isWake } from "../follows/is.ts"
import { isHidden } from "./store.ts"
import { momentInWords } from "./times.ts"

/** What an answer acts on. `schedule`: whose result woke the bot, or `follow`: what it looks at by itself, and `since` when. */
export type Aim = { schedule: string; follow?: undefined; since: number } | { follow: string; schedule?: undefined; since: number }
type Row = { id: string; words: string; title: string | null; act: string | null; follow: string | null }

/** So much of what is planned has to be in what the person agreed to. A bot says the same in other words, and a stranger wants something else. */
const part = 1 / 3
/** So many looks in a row that found the same, close together, lead nowhere for now: the next one waits twice as long as the last, up to an hour, and there is one. Anything new ends that. */
/** The time on a clock, which alone is nothing new. Any other number is. */
const clockTime = /(\d{4}-\d\d-\d\dT?\s?)?\b\d{1,2}:\d\d(:\d\d(\.\d+)?)?(\s?[ap]\.?m\b\.?)?|\d{1,2}[点點时時](\d{1,2}分)?/gi
const sameMost = 3, dayMs = 86_400_000, longestMs = 3600_000

/** What this answer acts on, the last one first, also if it is to tasks that the bot started for that, to what it waited for, or to the browser that it gave away. Several results can have come before one answer. None: the person wrote, or something else woke it. */
export function aimsOf(db: Db, chat: string, before: number): Aim[] {
  if (isWake(db, chat)) return db.prepare("SELECT i.follow, w.at AS since FROM wake_items i JOIN wakes w ON w.chat = i.wake WHERE i.wake = ?").all(chat) as { follow: string; since: number }[]
  const woke = db.prepare("SELECT id, created, sender, card ->> 'kind' AS kind, card ->> 'schedule' AS schedule, card ->> 'group' AS began FROM messages WHERE chat = ?1 AND created < ?2 AND (sender = 'person' OR wakes = 1) AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND created < ?2 AND sender = 'model' AND state = 'done'), 0) ORDER BY created DESC")
  const all = woke.all({ 1: chat, 2: before }) as { id: string; created: number; sender: string; kind: string | null; schedule: string | null; began: string | null }[]
  if (all[0]?.sender !== "fenir") return []
  return all.flatMap((m) => {
    if (m.kind === "result" && m.schedule !== null) return [{ schedule: m.schedule, since: m.created }]
    const answer = m.kind === "then" && m.began !== null ? db.prepare("SELECT created FROM messages WHERE id = ? AND chat = ?").get(m.began, chat)
      : m.kind === "event" ? db.prepare("SELECT x.created FROM event_waits w JOIN messages x ON x.id = w.message WHERE w.card = ? AND x.chat = ?").get(m.id, chat)
      : m.kind === "back" ? db.prepare("SELECT created FROM messages WHERE chat = ? AND sender = 'model' AND created < ? ORDER BY created DESC LIMIT 1").get(chat, m.created) : undefined
    return answer && (answer.created as number) < m.created ? aimsOf(db, chat, answer.created as number) : []
  })
}

/** It and all that it came from, up to what the person set, each as they agreed to it. */
const upFrom = (db: Db, id: string): Row[] => db.prepare("WITH RECURSIVE up (id, n) AS (SELECT ?, 0 UNION SELECT s.parent, n + 1 FROM up JOIN schedules s ON s.id = up.id WHERE s.parent IS NOT NULL) SELECT s.id, coalesce(s.agreed ->> 'words', s.words) AS words, coalesce(s.agreed -> 'job', s.job) ->> 'title' AS title, coalesce(s.agreed -> 'job', s.job) ->> 'act' AS act, s.follow FROM up JOIN schedules s ON s.id = up.id ORDER BY n").all(id) as Row[]
/** It and all that came from it. */
export const downFrom = (db: Db, id: string): string[] => db.prepare("WITH RECURSIVE down (id) AS (SELECT ? UNION SELECT s.id FROM down JOIN schedules s ON s.parent = down.id) SELECT id FROM down").all(id).map((r) => r.id as string)
/** All for what the person set, which that is one of. */
export const familyOf = (db: Db, { schedule, follow }: Aim): string[] => {
  if (follow !== undefined) return db.prepare("SELECT id FROM schedules WHERE follow = ?").all(follow).map((r) => r.id as string)
  const top = upFrom(db, schedule).at(-1);
  return top ? top.follow === null ? downFrom(db, top.id) : familyOf(db, { follow: top.follow, since: 0 }) : []
}

/** Whether the person still wants something to come of it, and of all that it came from. They may have ended one, or what follows from it, or had it forgotten, also while the bot was at its answer. */
export function stands(db: Db, { schedule, follow }: Aim): boolean {
  if (follow !== undefined) { const f = db.prepare("SELECT bot FROM follows WHERE id = ? AND state IN ('open', 'told')").get(follow); return f !== undefined && followsUp(db, f.bot as string) }
  const now = db.prepare("SELECT ended, job ->> 'act' AS act, follow, bot FROM schedules WHERE id = ?"), wants = db.prepare("SELECT 1 FROM follows WHERE id = ? AND state <> 'dismissed'")
  return upFrom(db, schedule).every(({ id }) => { const r = now.get(id)!; return r.ended === 0 && r.act !== null && !isHidden(db, id) && (r.follow === null || (followsUp(db, r.bot as string) && wants.get(r.follow as string) !== undefined)) })
}
const agreed = (r: Row): string => [r.title, r.words, r.act].filter(Boolean).join("\n")
/** What the person said that a bot follows up on, there and since then, and what it promised them. What was noted of it counts too, as long as nothing from outside had a hand in that. */
function asked(db: Db, follow: string): string {
  const f = db.prepare("SELECT message, outside, what, why, look FROM follows WHERE id = ?").get(follow) as { message: string; outside: number; what: string; why: string; look: string } | undefined
  if (!f) return ""
  // What it promised was for what they had written before.
  const read = readable(db), said = db.prepare(`SELECT m.id, m.text FROM messages m JOIN messages f ON f.id = ?1 WHERE m.id = f.id
    OR (f.sender = 'model' AND m.id = (SELECT id FROM messages WHERE chat = f.chat AND sender = 'person' AND created < f.created ORDER BY created DESC LIMIT 1))
    OR (m.sender = 'person' AND m.id IN (SELECT message FROM follow_sources WHERE follow = ?2 UNION SELECT s.value FROM wake_items i, json_each(i.since) s WHERE i.follow = ?2))`).all({ 1: f.message, 2: follow }) as { id: string; text: string }[]
  return [...said.map((m) => read(m.id, m.text)), ...(f.outside ? [] : [f.what, f.why, f.look])].join("\n")
}
/** The person's side of it, which alone says what it is about. */
function wanted(db: Db, { schedule, follow }: Aim): string {
  if (follow !== undefined) return asked(db, follow)
  const top = upFrom(db, schedule).at(-1)
  return top ? top.follow === null ? agreed(top) : asked(db, top.follow) : ""
}

/** Whether what the person agreed to is about each of these. Only what they set or said yes to counts, however many lie between. `least`: at least one of its words, for what is there with others. */
export function covers(db: Db, aim: Aim, about: string[], least: string[] = [], much = part): boolean {
  const all = wanted(db, aim)
  return vouches(all, about, much) && (!least.length || vouches(all, least, 0))
}
const jobOf = (db: Db, id: string) => JSON.parse(db.prepare("SELECT coalesce(agreed -> 'job', job) AS job FROM schedules WHERE id = ?").get(id)!.job as string ?? "null") as Planned["job"]
/** Where else what follows from it may work, as the person says it now, there or at what it came from. A result never adds to that. One that the person changes stands on its own from then on, with only what they allowed there. */
const grantsOf = (db: Db, schedule: string): string[] => [...new Set(upFrom(db, schedule).flatMap((r) => jobOf(db, r.id)?.also ?? []))]
/** All repositories that what follows may work in: also those that it and what it came from work in. */
export const worksIn = (db: Db, { schedule }: Aim): string[] => (schedule === undefined ? [] : [...upFrom(db, schedule).flatMap((r) => jobOf(db, r.id)?.repository ?? []), ...grantsOf(db, schedule)])
/** Which of several this is for: the one that says the most of it. */
export const closest = (db: Db, aims: Aim[], about: string): Aim | undefined => [1, 2 / 3, part].flatMap((much) => aims.filter((x) => covers(db, x, [about], [], much)))[0]

/** From when on another look makes sense, if the last ones of these found the same. */
function heldTill(db: Db, of: string[], now: number): { from: number; oldest: string } | undefined {
  const last = db.prepare("SELECT c.schedule, c.due, c.delivered, m.id, m.text FROM comings c LEFT JOIN messages m ON m.id = c.acted WHERE c.tried = 0 AND c.delivered IS NOT NULL AND (m.id IS NOT NULL OR c.how = 'nothing') AND c.schedule IN (SELECT value FROM json_each(?)) ORDER BY c.delivered DESC LIMIT ?").all(JSON.stringify(of), sameMost) as { schedule: string; due: number; delivered: number; id: string | null; text: string | null }[]
  const read = readable(db), said = new Set(last.map(({ id, text }) => {
    const now = id === null ? "" : read(id, text!)
    return now === (text ?? "") ? now.replace(clockTime, "").replace(/\s+/g, " ").trim() : id // what was forgotten is compared with nothing
  }))
  if (last.length < sameMost || said.size > 1 || last.at(-1)!.delivered < now - dayMs) return undefined
  const [late, before] = last.map((r) => r.due).sort((x, y) => y - x) as [number, number] // one can end after another that began later
  return { from: now + Math.min(longestMs, 2 * Math.max(60_000, late - before)), oldest: last.at(-1)!.schedule }
}

/** Refuses what only repeats itself: one more look, or a sooner one, while the last ones found nothing new. `next`: when it would come first. `adds`: it is one more, not a change. */
export function mayLead(db: Db, aim: Aim, job: Planned["job"], next: number, now: number, zone: string, adds: boolean): void {
  if (!job) return // a reminder asks no model, and nothing follows from it
  const held = heldTill(db, aim.follow === undefined ? upFrom(db, aim.schedule).map((r) => r.id) : familyOf(db, aim), now)
  if (!held) return
  const has = adds && db.prepare("SELECT id FROM schedules WHERE job IS NOT NULL AND parent IS NOT NULL AND state IN ('on', 'proposed') AND id IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify(downFrom(db, held.oldest)))
  if (has) throw new Refused(`Not set: the last ${sameMost} looks found the same, and r-${(has.id as string).slice(0, 8)} is there for it already. Change that one if it has to be another time.`)
  if (next < held.from) throw new Refused(`Not done: the last ${sameMost} looks found the same. The next one can come from ${momentInWords(Math.ceil(held.from / 60_000) * 60_000, zone)} on, so choose a time from then.`)
}

/** When the next of what a bot set to repeat by the minute comes, if the last ones found the same: it waits as what is set one by one does. */
export const slower = (db: Db, schedule: string, now: number): number | undefined => heldTill(db, [schedule], now)?.from
