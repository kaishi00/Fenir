// What a bot or a task waits for that happens outside of Fenir, as it is saved. Each wait is over once, in one step with
// what the chat hears of it, so the same event again, or the same one by another way, finds nothing left to do.
// Nothing here receives anything or asks anyone: that is in store.ts. All of it is in the caller's transaction.
import type { Card } from "@fenir/protocol"
import { fenirSays, touch } from "../chats.ts"
import type { Db } from "../storage.ts"

/** `kind` and `about`: what has to happen and to what, in lower case, as github.ts says it. `words`: that are all in it, for a source that Fenir knows nothing of. `what`: how the person and the bot are told of it. */
export type Wanted = { source: string; kind: string; about: string | null; words: string[]; what: string; until: number }
/** `message`: the answer that ends with it, if one does. `looks`: how often something said that it is time to look how it stands, since it last was. `again`: when that is tried again. */
export type Wait = Wanted & { id: string; chat: string; message: string | null; since: number; looks: number; tries: number; again: number | null }
/** "came": it happened. "late": it didn't in time. "without": the person doesn't want it to wait. "gone": nothing can come from there any more. */
export type How = Extract<Card, { kind: "event" }>["how"]

const cells = "id, chat, message, source, kind, about, words, what, since, until, looks, tries, again"
const waitOf = (r: Record<string, unknown>): Wait => ({ ...r, words: JSON.parse(r.words as string) }) as Wait
export const openWaits = (db: Db): Wait[] => db.prepare(`SELECT ${cells} FROM event_waits WHERE over IS NULL ORDER BY nr`).all().map(waitOf)
export const waitWith = (db: Db, id: string): Wait | undefined => { const r = db.prepare(`SELECT ${cells} FROM event_waits WHERE id = ? AND over IS NULL`).get(id); return r && waitOf(r) }
export const waitsIn = (db: Db, chat: string): Wait[] => db.prepare(`SELECT ${cells} FROM event_waits WHERE chat = ? AND over IS NULL ORDER BY nr`).all(chat).map(waitOf)
export function addWait(db: Db, id: string, chat: string, message: string | null, w: Wanted, now: number): void {
  db.prepare("INSERT INTO event_waits (id, chat, message, source, kind, about, words, what, since, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, chat, message, w.source, w.kind, w.about, JSON.stringify(w.words), w.what, now, w.until)
  touch(db, chat)
}
/** Whether this answer ends because it waits for something that hasn't come. */
export const beganToWait = (db: Db, message: string): boolean => db.prepare("SELECT 1 FROM event_waits WHERE message = ? AND over IS NULL LIMIT 1").get(message) !== undefined

const atRest = "SELECT 1 FROM tasks WHERE chat = ? AND state = 'waiting' AND why = 'event'"
/** A wait is over. False if it was before. `silent`: whoever asks gets to know it otherwise. */
export function endWait(db: Db, id: string, how: How, o: { now: number; text?: string; whole?: { id: string; size: number } | undefined; silent?: true }): boolean {
  const w = db.prepare("UPDATE event_waits SET over = ?, how = ? WHERE id = ? AND over IS NULL RETURNING chat, what").get(o.now, how, id) as { chat: string; what: string } | undefined
  if (!w) return false
  touch(db, w.chat)
  if (o.silent) return true
  // One that works reads it before its next request. Only one that sleeps because of this still has to be woken for it.
  if (db.prepare(atRest).get(w.chat)) db.prepare("UPDATE event_waits SET heard = 0 WHERE id = ?").run(id)
  fenirSays(db, w.chat, { kind: "event", what: w.what, how, ...(o.whole ? { whole: o.whole } : {}) } satisfies Card, { now: o.now, text: o.text ?? "", wakes: true, outside: o.text !== undefined })
  return true
}
/** The chat waits for nothing any more, and hears nothing of that. */
export const dropWaits = (db: Db, chat: string, now: number): void => { db.prepare("UPDATE event_waits SET over = ?, how = 'dropped' WHERE chat = ? AND over IS NULL").run(now, chat); db.prepare("UPDATE event_waits SET heard = 1 WHERE chat = ? AND heard = 0").run(chat) }
/** Tasks that sleep, though something that they waited for is over. */
export const toWake = (db: Db): string[] => db.prepare("SELECT t.chat FROM tasks t WHERE t.state = 'waiting' AND t.why = 'event' AND EXISTS (SELECT 1 FROM event_waits WHERE chat = t.chat AND heard = 0) ORDER BY t.nr").all().map((r) => r.chat as string)
export const woken = (db: Db, chat: string): void => { db.prepare("UPDATE event_waits SET heard = 1 WHERE chat = ? AND heard = 0").run(chat) }
