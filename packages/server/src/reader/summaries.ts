// The summaries of a chat's older part. One is in use, and at most one more waits
// to take over. A summary never changes a message: it only says from where on the
// model gets them word for word.
import { isHidden } from "../memory/readable.ts"
import { untagged } from "../outside.ts"
import type { Db } from "../storage.ts"

/** Where the person said something, in one of their messages. So their words stay in one place only. */
export type Place = { message: string; start: number; length: number }
export const parts = ["asked", "decided", "open", "facts"] as const
/** In the model's own words, by heading. */
export type Words = Record<(typeof parts)[number], string>
/** `upto`: the `created` of the last message that it covers. `text`: all of it, as the model gets it. */
export type Summary = { id: string; upto: number; text: string; places: Place[]; words: Words; used: number | null }
type Row = { id: string; chat: string; upto: number; text: string; places: string; used: number | null }

const headings: Words = { asked: "What the person asked for and still wants", decided: "What was decided, and why", open: "What is open or promised", facts: "Facts needed to go on" }

/** What the person said there. Nothing if any of it is hidden from models, so that no part of it is left. */
export function said(db: Db, chat: string, { message, start, length }: Place): string {
  const text = db.prepare("SELECT text FROM messages WHERE id = ? AND chat = ? AND sender = 'person'").get(message, chat)?.text as string | undefined
  return text === undefined || isHidden(db, { message, start, length }) ? "" : text.slice(start, start + length)
}
export const quoted = (text: string) => `- "${text.replace(/\s+/g, " ").trim()}"`
/** A model wrote these, perhaps from what a page said. So they can't begin a heading, such as the one above what the person told it, or hold a tag. */
const under = (words: string) => untagged(words).replace(/^[ \t]*(?:=+|-{2,})[ \t]*(?:\n|$)/gm, "").replace(/^(\s*)#+[ \t]+/gm, "$1")
/** As people and models read it. */
export function written(quotes: string[], words: Words): string {
  const all = [...(quotes.length ? [["What the person told you to do, in their own words", quotes.map(quoted).join("\n")]] : []), ...parts.map((p) => [headings[p], under(words[p])])]
  return all.filter(([, text]) => text).map(([heading, text]) => `## ${heading}\n\n${text}`).join("\n\n")
}

function summaryOf(db: Db, r: Row | undefined): Summary | undefined {
  if (!r) return undefined
  const places = JSON.parse(r.places) as Place[], words = JSON.parse(r.text) as Words
  return { id: r.id, upto: r.upto, places, words, used: r.used, text: written(places.map((p) => said(db, r.chat, p)), words) }
}
/** The one that requests begin with now. */
export const inUse = (db: Db, chat: string) => summaryOf(db, db.prepare("SELECT * FROM summaries WHERE chat = ? AND used IS NOT NULL ORDER BY upto DESC LIMIT 1").get(chat) as Row | undefined)
/** The one that is ready to take over. */
export const waiting = (db: Db, chat: string) => summaryOf(db, db.prepare("SELECT * FROM summaries WHERE chat = ? AND used IS NULL").get(chat) as Row | undefined)
export const use = (db: Db, s: Summary, now: number): void => { db.prepare("UPDATE summaries SET used = ? WHERE id = ?").run(now, s.id) }

/** From when on the messages of a request are sent word for word. `since`: the first of them, if some were left out. */
export function beginOf(db: Db, since: string | null | undefined, summary: string | null | undefined): number {
  const { at } = db.prepare("SELECT max(coalesce((SELECT created FROM messages WHERE id = ?), 0), coalesce((SELECT upto + 1 FROM summaries WHERE id = ?), 0)) AS at").get(since ?? null, summary ?? null)!
  return at as number
}
/** The same for the last request of an answer. */
export function sentFrom(db: Db, answer: string): number {
  const r = db.prepare("SELECT since, (SELECT summary FROM requests WHERE message = m.id ORDER BY started DESC, rowid DESC LIMIT 1) AS summary FROM messages m WHERE id = ?").get(answer) as { since: string | null; summary: string | null } | undefined
  return beginOf(db, r?.since, r?.summary)
}

/** Saves one that waits, in place of any other that did. It is marked if anything up to there is, see outside.ts. `id`: that of the request it came from. False if what it was made from is gone. */
export function add(db: Db, chat: string, s: Omit<Summary, "text" | "used">, from: Summary | undefined, now: number): boolean {
  if (!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chat) || (from && !db.prepare("SELECT 1 FROM summaries WHERE id = ?").get(from.id))) return false
  db.prepare("DELETE FROM summaries WHERE chat = ? AND used IS NULL").run(chat)
  db.prepare("INSERT INTO summaries (id, chat, upto, text, places, created, outside) VALUES (?1, ?2, ?3, ?4, ?5, ?6, EXISTS (SELECT 1 FROM messages WHERE chat = ?2 AND created <= ?3 AND outside > 0))").run({ 1: s.id, 2: chat, 3: s.upto, 4: JSON.stringify(s.words), 5: JSON.stringify(s.places), 6: now })
  return true
}

/** The size of each exchange after `after`, the newest first: what the person or Fenir asked, what was remembered about it, the skills in it, and all that came of it. What Fenir only tells, such as what came of a task, goes with the one before it. */
export type Exchange = { from: number; upto: number; size: number }
export function exchanges(db: Db, chat: string, after: number): Exchange[] {
  const rows = db.prepare(`SELECT created, sender = 'person' OR wakes AS asks, octet_length(text) + (SELECT total(octet_length(input) + coalesce(octet_length(result), 0) + 4 * coalesce(skill ->> 'size', 0)) FROM parts WHERE message = m.id)
      + (SELECT total(octet_length(text)) FROM given WHERE message = m.id)
      + (SELECT total(4 * min(s.tokens, 5000)) FROM skill_picks p JOIN skills s ON s.id = p.skill WHERE p.message = m.id)
      + (SELECT total(octet_length(told)) FROM message_files WHERE message = m.id) AS bytes
    FROM messages m WHERE chat = ? AND created > ? ORDER BY created DESC`).all(chat, after) as { created: number; asks: number; bytes: number }[]
  const all: Exchange[] = []
  let open: Exchange | undefined
  for (const r of rows) {
    open ??= { from: r.created, upto: r.created, size: 0 }
    open.from = r.created
    open.size += Math.ceil(r.bytes / 4)
    if (r.asks) { all.push(open); open = undefined }
  }
  if (open) all.push(open)
  return all
}
/** Of these, those that needn't stay word for word: the last one does, and before it what `keep` holds. */
export function older(all: Exchange[], keep: number): Exchange[] {
  let size = 0, i = 0
  while (i < all.length && (i === 0 || size + all[i]!.size <= keep)) size += all[i++]!.size
  return all.slice(i)
}
export const sizeOf = (all: Exchange[]) => all.reduce((n, e) => n + e.size, 0)
