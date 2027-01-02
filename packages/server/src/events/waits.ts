// What a bot or a task waits for that happens outside of Fenir, as it is saved. Each wait is over once, in one step with
// what the chat hears of it, so the same event again, or the same one by another way, finds nothing left to do.
// Nothing here receives anything or asks anyone: that is in store.ts. All of it is in the caller's transaction.
import type { Card } from "@fenir/protocol"
import { fenirSays, touch } from "../chats.ts"
import { gives, giversOf } from "../handing.ts"
import type { Db } from "../storage.ts"

/** `kind` and `about`: what has to happen and to what, in lower case, as github.ts says it. `words`: that are all in it, for a source that Fenir knows nothing of. `what`: how the person and the bot are told of it. */
export type Wanted = { source: string; kind: string; about: string | null; words: string[]; what: string; until: number }
/** `message`: the answer that ends with it, if one does. `looks`: how often something said that it is time to look how it stands, since it last was. `again`: when that is done again. `newer`: only what is newer counts, for what is read and not sent. `till`: all that was made until then was told in this chat, and `told`: what was told of what is newer. The next wait for the same goes on with these two, so that what is both read and sent is told once. */
export type Wait = Wanted & { id: string; chat: string; message: string | null; since: number; looks: number; tries: number; again: number | null; newer: number; till: number; told: string[] }
/** "came": it happened. "late": it didn't in time. "without": the person doesn't want it to wait. "gone": nothing can come from there any more. */
export type How = Extract<Card, { kind: "event" }>["how"]

const cells = "id, chat, message, source, kind, about, words, what, since, until, looks, tries, again, newer, till, told"
const waitOf = (r: Record<string, unknown>): Wait => ({ ...r, words: JSON.parse(r.words as string), told: JSON.parse(r.told as string) }) as Wait
export const openWaits = (db: Db): Wait[] => db.prepare(`SELECT ${cells} FROM event_waits WHERE over IS NULL ORDER BY nr`).all().map(waitOf)
export const waitWith = (db: Db, id: string): Wait | undefined => { const r = db.prepare(`SELECT ${cells} FROM event_waits WHERE id = ? AND over IS NULL`).get(id); return r && waitOf(r) }
export const waitsIn = (db: Db, chat: string): Wait[] => db.prepare(`SELECT ${cells} FROM event_waits WHERE chat = ? AND over IS NULL ORDER BY nr`).all(chat).map(waitOf)
export function addWait(db: Db, id: string, chat: string, message: string | null, w: Wanted, now: number, newer = now, before: Pick<Wait, "till" | "told"> = { till: 0, told: [] }): void {
  db.prepare("INSERT INTO event_waits (id, chat, message, source, kind, about, words, what, since, until, newer, till, told) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, chat, message, w.source, w.kind, w.about, JSON.stringify(w.words), w.what, now, w.until, newer, before.till, JSON.stringify(before.told))
  touch(db, chat)
}
/** Whether the chat wasn't told of this one yet. */
export const isNew = (w: Pick<Wait, "till" | "told">, e: { same?: string | null; made?: number | null }): boolean => !(e.made && e.made <= w.till) && !(e.same && w.told.includes(e.same))
/** Whether this answer ends because it waits for something that hasn't come. Not if its bot has to read something about that first. */
export const beganToWait = (db: Db, message: string): boolean => db.prepare("SELECT 1 FROM event_waits WHERE message = ? AND reads = 0 AND over IS NULL LIMIT 1").get(message) !== undefined
/** Whether this is the first answer in its chat since then. */
export const firstSince = (db: Db, chat: string, then: number, message: string): boolean => db.prepare("SELECT 1 FROM messages WHERE chat = ? AND sender = 'model' AND created > ? AND id <> ?").get(chat, then, message) === undefined

const atRest = "SELECT 1 FROM tasks WHERE chat = ? AND state = 'waiting' AND why = 'event'"
/** A wait is over. False if it was before. `event`: the number of the one that ended it, if one did. `newest`: the time of the newest that was read, where all until then was, and `told`: which newer ones were too. `same`: which one was sent. `silent`: whoever asks gets to know it otherwise. */
export function endWait(db: Db, id: string, how: How, o: { now: number; event?: number; newest?: number | undefined; told?: string[] | undefined; same?: string | null | undefined; text?: string; whole?: { id: string; size: number } | undefined; silent?: true }): boolean {
  const w = db.prepare("UPDATE event_waits SET over = ?1, how = ?2, told = CASE WHEN ?5 IS NOT NULL THEN ?7 WHEN ?6 IS NOT NULL THEN json_insert(told, '$[#]', ?6) ELSE told END, till = coalesce(?5, till), seen = coalesce(?3, (SELECT max(nr) FROM events), 0) WHERE id = ?4 AND over IS NULL RETURNING chat, what, message").get({ 1: o.now, 2: how, 3: o.event ?? null, 4: id, 5: o.newest ?? null, 6: o.same ?? null, 7: JSON.stringify(o.told ?? []) }) as { chat: string; what: string; message: string | null } | undefined
  if (!w) return false
  touch(db, w.chat)
  if (o.silent) return true
  // One that works reads it before its next request. Only one that sleeps because of this still has to be woken for it.
  if (db.prepare(atRest).get(w.chat)) db.prepare("UPDATE event_waits SET heard = 0 WHERE id = ?").run(id)
  const { id: card } = fenirSays(db, w.chat, { kind: "event", what: w.what, how, ...(o.whole ? { whole: o.whole } : {}) } satisfies Card, { now: o.now, text: o.text ?? "", wakes: true, outside: o.text !== undefined })
  if (w.message !== null) db.prepare("UPDATE event_waits SET card = ? WHERE id = ?").run(card, id)
  if (w.message !== null && !db.prepare("SELECT 1 FROM tasks WHERE chat = ?").get(w.chat)) for (const giver of giversOf(db, w.message)) gives(db, card, giver) // what was begun for another bot goes on for it
  return true
}
/** Lets go of what was in the events that nobody can begin to wait for any more, since all that is at work began later, and says whether any is left. A chat that was just asked to go on is at work too. */
export function dropTexts(db: Db): boolean {
  const from = db.prepare(`SELECT min(at) AS at FROM (
    SELECT min(began) AS at FROM tasks WHERE state IN ('queued', 'running', 'waiting')
    UNION ALL SELECT min(created) FROM messages WHERE state = 'writing'
    UNION ALL SELECT min(w.over) FROM event_waits w JOIN chats c ON c.id = w.chat WHERE c.kind <> 'task' AND w.how IN ('came', 'late')
      AND NOT EXISTS (SELECT 1 FROM messages WHERE chat = w.chat AND sender = 'model' AND created > w.over AND state <> 'writing'))`).get()!.at as number | null
  db.prepare("UPDATE events SET text = NULL WHERE text IS NOT NULL AND (?1 IS NULL OR at < ?1)").run({ 1: from })
  return db.prepare("SELECT 1 FROM events WHERE text IS NOT NULL LIMIT 1").get() !== undefined
}
/** The chat waits for nothing any more, and hears nothing of that. */
export const dropWaits = (db: Db, chat: string, now: number): void => { db.prepare("UPDATE event_waits SET over = ?, how = 'dropped' WHERE chat = ? AND over IS NULL").run(now, chat); db.prepare("UPDATE event_waits SET heard = 1 WHERE chat = ? AND heard = 0").run(chat) }
/** Tasks that sleep, though something that they waited for is over, or all their helpers have ended and they haven't read that. */
export const toWake = (db: Db): string[] => db.prepare(`SELECT t.chat FROM tasks t WHERE t.state = 'waiting' AND t.why = 'event' AND (EXISTS (SELECT 1 FROM event_waits WHERE chat = t.chat AND heard = 0)
  OR (EXISTS (SELECT 1 FROM messages WHERE chat = t.chat AND wakes = 2 AND card ->> 'helper' = 1 AND created > (SELECT max(created) FROM messages WHERE chat = t.chat AND sender = 'model'))
    AND NOT EXISTS (SELECT 1 FROM tasks h JOIN chats c ON c.id = h.chat WHERE c.parent = t.chat AND h.state IN ('queued', 'running', 'waiting')))) ORDER BY t.nr`).all().map((r) => r.chat as string)
export const woken = (db: Db, chat: string): void => { db.prepare("UPDATE event_waits SET heard = 1 WHERE chat = ? AND heard = 0").run(chat) }
