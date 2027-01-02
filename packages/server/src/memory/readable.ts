// The one way from what was said to a model. What a person had a bot forget is
// still in the message for them to see, and never goes to a model again.
import { worksFor } from "../handing.ts"
import type { Db } from "../storage.ts"

/** The length of all of a message, however long it gets: of an answer that is still being written, nobody knows yet what it will say. */
export const whole = 2 ** 40
const removed = "[removed by the person]"

/** Messages without their hidden parts. `instead`: what is there in place of one. */
export const readable = (db: Db, instead: string = removed) => {
  const all = db.prepare("SELECT start, length FROM hidden WHERE message = ? ORDER BY start")
  return (message: string, text: string): string => {
    let out = "", at = 0, last = -1 // the end of the last hidden part
    for (const { start, length } of all.all(message) as { start: number; length: number }[]) {
      if (start > last) { out += text.slice(at, start) + instead }
      at = last = Math.max(last, start + length)
    }
    return at ? out + text.slice(at) : text
  }
}

/** Whether any of this part of a message is hidden. */
export const isHidden = (db: Db, p: { message: string; start: number; length: number }): boolean =>
  db.prepare("SELECT 1 FROM hidden WHERE message = ? AND start < ? AND start + length > ?").get(p.message, p.start + p.length, p.start) !== undefined

/** How often this chat's bot has forgotten something, and those that it works for, see `worksFor`. If it is another number when something comes back, that may hold what is forgotten now. */
export const forgotIn = (db: Db, chat: string, message?: string | null): number => Number(db.prepare("SELECT sum(b.forgot) AS forgot FROM bots b WHERE b.id IN (SELECT value FROM json_each(?))").get(JSON.stringify(((w) => (w ? [w.bot, ...w.givers] : []))(worksFor(db, chat, message))))?.forgot ?? 0)
/** That, and how often a skill that this chat has read has changed. */
export const changesIn = (db: Db, chat: string): number => forgotIn(db, chat) + Number(db.prepare("SELECT skills FROM chats WHERE id = ?").get(chat)?.skills ?? 0)
