// What a bot may plan for later while it acts on what came of a scheduled task. The person agreed to what that is for, so
// within it the bot sets, changes and cancels without asking them. What a result says is information: it can be the reason
// for another look, never what the look is about. How many there are, how soon and for how long has no limit. Only
// looks that keep finding the same wait longer in between, and don't grow in number.
import type { Planned } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { vouches } from "../memory/tools.ts"
import { fingerprint, type Db } from "../storage.ts"
import { isHidden } from "./store.ts"
import { momentInWords } from "./times.ts"

/** What an answer acts on. `schedule`: whose result woke the bot, and `since` when. */
export type Aim = { schedule: string; since: number }
type Row = { id: string; words: string; title: string | null; act: string | null }

/** So much of what is planned has to be in what the person agreed to. A bot says the same in other words, and a stranger wants something else. */
const part = 1 / 3
/** So many looks in a row that found the same, close together, lead nowhere for now: the next one waits twice as long as the last, up to an hour, and there is one. Anything new ends that. */
const sameMost = 3, dayMs = 86_400_000, longestMs = 3600_000

/** What this answer acts on, also if it is to tasks that the bot started for that. Undefined: the person wrote, or something else woke it. */
export function aimOf(db: Db, chat: string, before: number): Aim | undefined {
  const woke = db.prepare("SELECT created, sender, card ->> 'kind' AS kind, card ->> 'schedule' AS schedule, card ->> 'group' AS began FROM messages WHERE chat = ? AND created < ? AND (sender = 'person' OR wakes = 1) ORDER BY created DESC LIMIT 1")
  for (let at = before; ;) {
    const m = woke.get(chat, at) as { created: number; sender: string; kind: string | null; schedule: string | null; began: string | null } | undefined
    if (m?.sender !== "fenir") return undefined
    if (m.kind === "result") return m.schedule === null ? undefined : { schedule: m.schedule, since: m.created }
    const answer = m.kind === "then" && m.began !== null ? db.prepare("SELECT created FROM messages WHERE id = ? AND chat = ?").get(m.began, chat) : undefined
    if (!answer || (answer.created as number) >= at) return undefined
    at = answer.created as number
  }
}

/** It and all that it came from, up to what the person set. */
const upFrom = (db: Db, id: string): Row[] => db.prepare("WITH RECURSIVE up (id, n) AS (SELECT ?, 0 UNION SELECT s.parent, n + 1 FROM up JOIN schedules s ON s.id = up.id WHERE s.parent IS NOT NULL) SELECT s.id, s.words, s.job ->> 'title' AS title, s.job ->> 'act' AS act FROM up JOIN schedules s ON s.id = up.id ORDER BY n").all(id) as Row[]
/** It and all that came from it. */
const downFrom = (db: Db, id: string): string[] => db.prepare("WITH RECURSIVE down (id) AS (SELECT ? UNION SELECT s.id FROM down JOIN schedules s ON s.parent = down.id) SELECT id FROM down").all(id).map((r) => r.id as string)
/** All for what the person set, which that is one of. */
export const familyOf = (db: Db, { schedule }: Aim): string[] => { const top = upFrom(db, schedule).at(-1); return top ? downFrom(db, top.id) : [] }

const agreed = (r: Row): string => [r.title, r.words, r.act].filter(Boolean).join("\n")

/** Whether what the person agreed to is about each of these. Only what they set or said yes to counts, however many lie between. `least`: at least one of its words, for what is there with others. */
export function covers(db: Db, { schedule }: Aim, about: string[], least: string[] = []): boolean {
  const top = upFrom(db, schedule).at(-1)
  return top !== undefined && !isHidden(db, top.id) && vouches(agreed(top), about, part) && (!least.length || vouches(agreed(top), least, 0))
}

/** Refuses what only repeats itself: one more look, or a sooner one, while the last ones found nothing new. `next`: when it would come first. `adds`: it is one more, not a change. */
export function mayLead(db: Db, { schedule }: Aim, job: Planned["job"], next: number, now: number, zone: string, adds: boolean): void {
  if (!job) return // a reminder asks no model, and nothing follows from it
  const last = db.prepare("SELECT c.schedule, c.due, c.delivered, m.text FROM comings c JOIN messages m ON m.id = c.acted WHERE c.tried = 0 AND c.schedule IN (SELECT value FROM json_each(?)) ORDER BY c.delivered DESC LIMIT ?").all(JSON.stringify(upFrom(db, schedule).map((r) => r.id)), sameMost) as { schedule: string; due: number; delivered: number; text: string }[]
  const said = new Set(last.map((r) => fingerprint(r.text.replace(/\d+/g, "0").replace(/\s+/g, " ").trim()))) // a time in it is nothing new
  if (last.length < sameMost || said.size > 1 || last.at(-1)!.delivered < now - dayMs) return
  const has = adds && db.prepare("SELECT id FROM schedules WHERE job IS NOT NULL AND parent IS NOT NULL AND state IN ('on', 'proposed') AND id IN (SELECT value FROM json_each(?)) LIMIT 1").get(JSON.stringify(downFrom(db, last.at(-1)!.schedule)))
  if (has) throw new Refused(`Not set: the last ${sameMost} looks found the same, and r-${(has.id as string).slice(0, 8)} is there for it already. Change that one if it has to be another time.`)
  const least = now + Math.min(longestMs, 2 * (last[0]!.due - last[1]!.due))
  if (next < least) throw new Refused(`Not done: the last ${sameMost} looks found the same. The next one can come from ${momentInWords(Math.ceil(least / 60_000) * 60_000, zone)} on, so choose a time from then.`)
}
