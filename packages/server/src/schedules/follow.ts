// What a bot may plan for later while it acts on what came of a scheduled task. The person agreed to what that is for, so
// within it the bot sets, changes and cancels without asking them. What a result says is information: it can be the reason
// for another look, never what the look is about. How many there are, how soon and for how long has no limit. Only
// looks that keep finding the same wait longer in between, and don't grow in number.
import type { Planned } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { readable } from "../memory/readable.ts"
import { vouches } from "../memory/tools.ts"
import type { Db } from "../storage.ts"
import { isHidden } from "./store.ts"
import { momentInWords } from "./times.ts"

/** What an answer acts on. `schedule`: whose result woke the bot, and `since` when. */
export type Aim = { schedule: string; since: number }
type Row = { id: string; words: string; title: string | null; act: string | null }

/** So much of what is planned has to be in what the person agreed to. A bot says the same in other words, and a stranger wants something else. */
const part = 1 / 3
/** So many looks in a row that found the same, close together, lead nowhere for now: the next one waits twice as long as the last, up to an hour, and there is one. Anything new ends that. */
/** The time on a clock, which alone is nothing new. Any other number is. */
const clockTime = /(\d{4}-\d\d-\d\dT?\s?)?\b\d{1,2}:\d\d(:\d\d(\.\d+)?)?(\s?[ap]\.?m\b\.?)?|\d{1,2}[点點时時](\d{1,2}分)?/gi
const sameMost = 3, dayMs = 86_400_000, longestMs = 3600_000

/** What this answer acts on, the last one first, also if it is to tasks that the bot started for that. Several results can have come before one answer. None: the person wrote, or something else woke it. */
export function aimsOf(db: Db, chat: string, before: number): Aim[] {
  const woke = db.prepare("SELECT created, sender, card ->> 'kind' AS kind, card ->> 'schedule' AS schedule, card ->> 'group' AS began FROM messages WHERE chat = ?1 AND created < ?2 AND (sender = 'person' OR wakes = 1) AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND created < ?2 AND sender = 'model' AND state = 'done'), 0) ORDER BY created DESC")
  const all = woke.all({ 1: chat, 2: before }) as { created: number; sender: string; kind: string | null; schedule: string | null; began: string | null }[]
  if (all[0]?.sender !== "fenir") return []
  return all.flatMap((m) => {
    if (m.kind === "result" && m.schedule !== null) return [{ schedule: m.schedule, since: m.created }]
    const answer = m.kind === "then" && m.began !== null ? db.prepare("SELECT created FROM messages WHERE id = ? AND chat = ?").get(m.began, chat) : undefined
    return answer && (answer.created as number) < m.created ? aimsOf(db, chat, answer.created as number) : []
  })
}

/** It and all that it came from, up to what the person set, each as they agreed to it. */
const upFrom = (db: Db, id: string): Row[] => db.prepare("WITH RECURSIVE up (id, n) AS (SELECT ?, 0 UNION SELECT s.parent, n + 1 FROM up JOIN schedules s ON s.id = up.id WHERE s.parent IS NOT NULL) SELECT s.id, coalesce(s.agreed ->> 'words', s.words) AS words, coalesce(s.agreed -> 'job', s.job) ->> 'title' AS title, coalesce(s.agreed -> 'job', s.job) ->> 'act' AS act FROM up JOIN schedules s ON s.id = up.id ORDER BY n").all(id) as Row[]
/** It and all that came from it. */
export const downFrom = (db: Db, id: string): string[] => db.prepare("WITH RECURSIVE down (id) AS (SELECT ? UNION SELECT s.id FROM down JOIN schedules s ON s.parent = down.id) SELECT id FROM down").all(id).map((r) => r.id as string)
/** All for what the person set, which that is one of. */
export const familyOf = (db: Db, { schedule }: Aim): string[] => { const top = upFrom(db, schedule).at(-1); return top ? downFrom(db, top.id) : [] }

/** Whether the person still wants something to come of it, and of all that it came from. They may have ended one, or what follows from it, or had it forgotten, also while the bot was at its answer. */
export function stands(db: Db, { schedule }: Aim): boolean {
  const now = db.prepare("SELECT ended, job ->> 'act' AS act FROM schedules WHERE id = ?")
  return upFrom(db, schedule).every(({ id }) => { const r = now.get(id)!; return r.ended === 0 && r.act !== null && !isHidden(db, id) })
}
const agreed = (r: Row): string => [r.title, r.words, r.act].filter(Boolean).join("\n")

/** Whether what the person agreed to is about each of these. Only what they set or said yes to counts, however many lie between. `least`: at least one of its words, for what is there with others. */
export function covers(db: Db, { schedule }: Aim, about: string[], least: string[] = [], much = part): boolean {
  const top = upFrom(db, schedule).at(-1)
  return top !== undefined && vouches(agreed(top), about, much) && (!least.length || vouches(agreed(top), least, 0))
}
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
export function mayLead(db: Db, { schedule }: Aim, job: Planned["job"], next: number, now: number, zone: string, adds: boolean): void {
  if (!job) return // a reminder asks no model, and nothing follows from it
  const held = heldTill(db, upFrom(db, schedule).map((r) => r.id), now)
  if (!held) return
  const has = adds && db.prepare("SELECT id FROM schedules WHERE job IS NOT NULL AND parent IS NOT NULL AND state IN ('on', 'proposed') AND id IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify(downFrom(db, held.oldest)))
  if (has) throw new Refused(`Not set: the last ${sameMost} looks found the same, and r-${(has.id as string).slice(0, 8)} is there for it already. Change that one if it has to be another time.`)
  if (next < held.from) throw new Refused(`Not done: the last ${sameMost} looks found the same. The next one can come from ${momentInWords(Math.ceil(held.from / 60_000) * 60_000, zone)} on, so choose a time from then.`)
}

/** When the next of what a bot set to repeat by the minute comes, if the last ones found the same: it waits as what is set one by one does. */
export const slower = (db: Db, schedule: string, now: number): number | undefined => heldTill(db, [schedule], now)?.from
