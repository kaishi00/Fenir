// What the database says about files in messages. Chats, answers and requests
// all go by this, and none of it touches the files themselves.
import path from "node:path"
import type { AddedFile, Did, HeardState, Writing } from "@fenir/protocol"
import type { Db } from "../storage.ts"
import { emptied, isEmptied } from "./told.ts"
import { withText } from "./types.ts"

/** After this long without a byte, a file is still on the device that it comes from. */
export const stallsAfter = 10 * 60_000

/** Whose texts of its files a chat `c` gets: its bot's, and those of the bot that handed it over. */
export const botsOf = "(c.bot, (SELECT giver FROM tasks WHERE chat = c.id))"
/** `f`: a file, and `c`: a chat that has it. Its text is there for each bot by itself, and until this one has it, the message waits. A picture has none, and a recording once it is heard. */
const pending = `(f.state IN ('arriving', 'reading') OR f.heard IS 'waits' OR (f.state = 'ready' AND ${withText} AND NOT EXISTS (SELECT 1 FROM long l WHERE l.file = f.id AND l.bot IN ${botsOf} AND l.whole = 1)))`

type Hearing = { voice: number; heard: "waits" | "done" | "said" | "none" | "failed" | null; through: number | null; language: string | null; unheard: string | null }
/** What is shown of how far hearing it is. */
export const heardOf = (f: Hearing): { voice?: true; heard?: HeardState } => ({
  ...(f.voice ? { voice: true } : {}),
  ...(f.heard === null ? {} : { heard: { state: f.heard === "said" ? "done" : f.heard, ...(f.heard === "waits" && f.through !== null ? { through: f.through } : {}), ...(f.language === null ? {} : { language: f.language }), ...(f.unheard === null ? {} : { problem: f.unheard }) } }),
})

/** Whether one of these can't be sent to a model yet. */
export const arrives = (db: Db, chat: string, files: string[]): boolean => db.prepare(`SELECT 1 FROM json_each(?2) x JOIN files f ON f.id = x.value JOIN chats c ON c.id = ?1 WHERE ${pending} LIMIT 1`).get({ 1: chat, 2: JSON.stringify(files) }) !== undefined

type Row = { file: string | null; name: string; type: string | null; size: number; state: "arriving" | "reading" | "ready" | "failed"; last: number; problem: string | null; went: number | null; whole: number | null; wide: number | null; high: number | null } & Hearing
const showing = (what: string, from: string) => `SELECT f.id AS file, x.name, f.type, f.size, CASE WHEN f.state = 'ready' AND f.heard IS NULL AND ${pending} THEN 'reading' ELSE f.state END AS state, f.last, f.problem, f.voice, f.heard, f.through, f.language, f.unheard, ${what}, coalesce(s.wide, iif(f.state = 'ready', f.wide, NULL)) AS wide, coalesce(s.high, iif(f.state = 'ready', f.high, NULL)) AS high FROM ${from} LEFT JOIN files f ON f.id = x.file LEFT JOIN files s ON s.small_of = f.id AND s.state = 'ready'`
/** The files of a message, as its chat shows them. */
export const filesWith = (db: Db, now: () => number) => files(db, now, `${showing("x.went, x.whole", "message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat")} WHERE x.message = ? ORDER BY x.nr`)
/** The same of one that isn't in its chat yet. */
export const filesOfWaiting = (db: Db, now: () => number) => files(db, now, `${showing("NULL AS went, NULL AS whole", "waiting_files x JOIN waiting m ON m.nr = x.waiting JOIN chats c ON c.id = m.chat")} WHERE m.id = ? ORDER BY x.nr`)
function files(db: Db, now: () => number, sql: string) {
  const all = db.prepare(sql)
  return (message: string): AddedFile[] => (all.all(message) as Row[]).map((f): AddedFile => (f.file === null ? { id: null, name: f.name, state: "gone" } : {
    id: f.file, name: f.name, type: f.type, size: f.size, state: stateOf(f, now()), ...(f.problem === null ? {} : { problem: f.problem }), ...(f.went === null ? {} : { part: { tokens: f.went, of: f.whole! } }), ...(f.wide === null ? {} : { wide: f.wide, high: f.high! }), ...heardOf(f),
  }))
}
export const stateOf = (f: Pick<Row, "state" | "last">, now: number) => (f.state === "arriving" && f.last < now - stallsAfter ? "stalled" as const : f.state)

/** Whether what the person said last still waits for a file, or has one that will never come. Then only they can say to go on without it. `task`: nobody watches it, so it goes on, and its model hears that the file didn't come. */
export const waitsForFiles = (db: Db, chat: string, task = false): boolean => db.prepare(`SELECT 1 FROM messages m JOIN chats c ON c.id = m.chat JOIN message_files x ON x.message = m.id LEFT JOIN files f ON f.id = x.file
  WHERE m.chat = ?1 AND m.created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model'), -1)
    AND (${pending} OR (?2 = 0 AND (f.id IS NULL OR f.state = 'failed') AND m.created = (SELECT max(created) FROM messages WHERE chat = ?1 AND NOT (sender = 'fenir' AND wakes = 0)))) LIMIT 1`).get({ 1: chat, 2: Number(task) }) !== undefined
/** Chats in which something was said with a file that no model has got yet. */
export const chatsToLookAt = (db: Db): string[] => db.prepare("SELECT DISTINCT m.chat FROM message_files x JOIN messages m ON m.id = x.message WHERE x.told IS NULL").all().map((r) => r.chat as string)

/** The pictures of a message that models get: where each is, and how large. */
export const picturesWith = (db: Db) => {
  const all = db.prepare("SELECT (SELECT disk || ' ' || wide || ' ' || high || ' ' || size FROM files s WHERE s.small_of = x.file AND s.state = 'ready' LIMIT 1) AS is_, x.file FROM message_files x WHERE x.message = ? AND x.seen = 1 AND x.file IS NOT NULL AND NOT EXISTS (SELECT 1 FROM unseen WHERE message = x.message AND nr = x.nr) ORDER BY x.nr"), at = db.location()
  const stills = db.prepare("SELECT f.disk, s.wide, s.high, s.start, s.size FROM stills s JOIN files f ON f.id = s.file WHERE s.file = ? ORDER BY s.at")
  return (message: string): Shown[] => all.all(message).flatMap(({ is_, file }) => {
    if (at && is_ === null) return stills.all(file!).map((s) => ({ file: path.join(path.dirname(at), "files", `${s.disk}.stills`), wide: s.wide as number, high: s.high as number, bytes: s.size as number, start: s.start as number }))
    if (typeof is_ !== "string" || !at) return []
    const [disk, wide, high, size] = is_.split(" ") as [string, string, string, string]
    return [{ file: path.join(path.dirname(at), "files", disk), wide: Number(wide), high: Number(high), bytes: Number(size) }]
  })
}
/** `bytes`: how many it has at most. `start`: where it begins in a file that has several. */
export type Shown = { file: string; wide: number; high: number; bytes: number; start?: number }
/** Whether something in this recording was forgotten: in its words, in what the person said with it, or in an answer that may come from its sound. Then no model gets the sound, which nobody can take it out of. */
export const keepsQuiet = (file: string) => `(EXISTS (SELECT 1 FROM message_files x WHERE x.file = ${file} AND (${isEmptied} OR EXISTS (SELECT 1 FROM unseen WHERE message = x.message AND nr = x.nr) OR EXISTS (SELECT 1 FROM hidden WHERE message = x.message)))
  OR EXISTS (SELECT 1 FROM hidden h JOIN messages n ON n.id = h.message JOIN files g ON g.id = ${file} JOIN messages o ON o.id = g.made WHERE n.created >= o.created AND (n.chat = o.chat OR n.chat IN (SELECT chat FROM handed_files WHERE file = g.id))))`
/** The sound of a message's recordings, for models that hear. `voice`: the person speaking to the bot. */
export type Played = { file: string; name: string; voice: boolean; seconds: number; bytes: number }
export const soundsWith = (db: Db) => {
  const all = db.prepare(`SELECT f.disk, y.name, f.voice, s.seconds, s.size FROM message_files y JOIN files f ON f.id = y.file JOIN sounds s ON s.file = f.id AND s.seconds IS NOT NULL WHERE y.message = ? AND y.told IS NOT NULL AND NOT ${keepsQuiet("f.id")} ORDER BY y.nr`), at = db.location()
  return (message: string): Played[] => (at ? all.all(message).map((s) => ({ file: path.join(path.dirname(at), "files", `${s.disk}.mp3`), name: s.name as string, voice: s.voice === 1, seconds: s.seconds as number, bytes: s.size as number })) : [])
}
/** What went to the model of the files of a message. */
export const toldWith = (db: Db) => {
  const all = db.prepare("SELECT told, name, seen = 1 AND file IS NOT NULL AND EXISTS (SELECT 1 FROM unseen WHERE message = x.message AND nr = x.nr) AS out FROM message_files x WHERE message = ? AND told IS NOT NULL ORDER BY nr")
  return (message: string): string => all.all(message).map((r) => (r.out ? emptied(r.name as string) : r.told as string)).join("\n")
}

/** Of `files f`: no newer version of it is there. */
export const newest = "(f.first IS NULL OR f.rowid = (SELECT max(rowid) FROM files v WHERE v.first = f.first))"
type Made = Extract<Did, { kind: "made" }>
/** A file that a bot made, as it is now. Without a `source` it came from a page in its browser, or from its folder. `got`: so did one that is gone. */
export function madeNow(db: Db, id: string, got = false): Made {
  const f = db.prepare(`SELECT name, size, type, wide, high, source, ${newest} AS newest, EXISTS (SELECT 1 FROM messages m, json_each(m.did) d WHERE m.id = f.made AND m.did IS NOT NULL AND d.value ->> 'id' = f.id AND d.value ->> 'folder' = 1) AS folder FROM files f WHERE id = ?`).get(id)
  if (!f) return { kind: "made", file: id, name: null, size: 0, source: got ? null : "text" }
  const shows = f.source === null && f.type !== null ? { type: f.type as string, ...(f.wide === null ? {} : { wide: f.wide as number, high: f.high as number }) } : {}
  return { kind: "made", file: id, name: f.name as string, size: f.size as number, source: f.source as Writing | null, ...(f.newest ? {} : { newer: true }), ...(f.folder ? { folder: true } : {}), ...shows }
}
/** What a task made or got from a page, of each file the last version from there. */
export const madeIn = (db: Db, chat: string | null): Made[] => db.prepare("SELECT max(f.rowid), f.id FROM files f JOIN messages m ON m.id = f.made WHERE m.chat = ? GROUP BY coalesce(f.first, f.id) ORDER BY 1").all(chat).map((f) => madeNow(db, f.id as string))
