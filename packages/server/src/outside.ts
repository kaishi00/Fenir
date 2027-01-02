// What a chat holds that neither the person nor Fenir wrote, such as a page or a
// file. Whoever wrote that may want a bot to save or forget something. So an
// answer that read any of it carries a mark, and what it says about it carries
// that on: into a summary, an old chat that is found again, a task and its report.
// No mark is ever taken back.
// Information is not authority. What a bot may do comes from the person's own words,
// their account and what they set for the bot, and is looked up here on the server
// when it does it. A mark is no reason to ask: it says that words can be a stranger's,
// so only the person's own count for what needs them.
import { beginOf } from "./reader/summaries.ts"
import type { Db } from "./storage.ts"

/** 2: it read something from outside, or it answers a message that came with some. 1: what it was given had a mark. */
export type Mark = 0 | 1 | 2

/** Breaks the tags that say whose words these are, so that nothing in a text can pass for the person, for Fenir or for the end of what it stands in. Never longer than before. */
export const untagged = (text: string): string => text.replace(/<(?=\s*\/?\s*(?:person|bot|summary|outside|from-fenir|from-file)\b)/gi, "(")

/** This one read something from outside itself. */
export const readOutside = (db: Db, message: string): void => { db.prepare("UPDATE messages SET outside = 2 WHERE id = ?").run(message) }

/** This one was given words that something from outside had a hand in. */
export const gotOutside = (db: Db, message: string): void => { db.prepare("UPDATE messages SET outside = 1 WHERE id = ? AND outside = 0").run(message) }

/** Marks an answer if the request that is about to be sent for it holds anything with a mark. */
export function markFor(db: Db, answer: string, sent: { since?: string | undefined; summary: string | null }): void {
  db.prepare(`UPDATE messages AS a SET outside = 1 WHERE id = ?1 AND outside = 0 AND (EXISTS (SELECT 1 FROM summaries WHERE id = ?2 AND outside > 0)
    OR EXISTS (SELECT 1 FROM messages m WHERE m.chat = a.chat AND m.created >= ?3 AND m.created < a.created
      AND (m.outside > 0 OR EXISTS (SELECT 1 FROM given g JOIN messages p ON p.id = g.passage WHERE g.message = m.id AND p.outside > 0)
        OR EXISTS (SELECT 1 FROM given g WHERE g.message = m.id AND g.outside = 1))))`)
    .run({ 1: answer, 2: sent.summary, 3: beginOf(db, sent.since, sent.summary) })
}

/** That of an answer, with what it answers: all that the person said since the last answer before that. */
export function markOf(db: Db, answer: string): Mark {
  const { chat, created, outside } = db.prepare("SELECT chat, created, outside FROM messages WHERE id = ?").get(answer) as { chat: string; created: number; outside: Mark }
  if (outside === 2) return 2
  const came = db.prepare("SELECT 1 FROM messages WHERE outside = 2 AND id IN (SELECT value FROM json_each(?))").get(JSON.stringify(askedBefore(db, chat, created)))
  return came ? 2 : outside
}

/** What the person said since the bot's last answer before then, which the next one is about. */
export const askedBefore = (db: Db, chat: string, created: number): string[] => db.prepare("SELECT id FROM messages WHERE chat = ?1 AND sender = 'person' AND created < ?2 AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created < ?2 AND created < (SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'person' AND created < ?2)), -1)").all({ 1: chat, 2: created }).map((r) => r.id as string)

/** Whether anything in this part of a chat has a mark. */
export const isMarked = (db: Db, chat: string, from: number, to: number): boolean => db.prepare("SELECT 1 FROM messages WHERE chat = ? AND created BETWEEN ? AND ? AND outside > 0 LIMIT 1").get(chat, from, to) !== undefined

/** Whether an answer that began then is to something that the person wrote, and not to one of Fenir's messages. */
export const askedByPerson = (db: Db, chat: string, before: number): boolean => db.prepare("SELECT sender FROM messages WHERE chat = ? AND created < ? AND (sender = 'person' OR wakes = 1) ORDER BY created DESC LIMIT 1").get(chat, before)?.sender !== "fenir"
