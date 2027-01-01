// What a person wrote while their bot was working, and that isn't in the chat yet. It is no message until it goes in, so
// nothing else that reads a chat can come upon it too early.
import type { Waiting } from "@fenir/protocol"
import { touch } from "./chats.ts"
import { arrives, filesOfWaiting } from "./kept/rows.ts"
import { withSaid, type Lost } from "./kept/spoken.ts"
import type { Db } from "./storage.ts"

/** `text`: what was typed, and `said`: what was spoken. `files`: the IDs of those that a model can get, or will. `skills`: of those that the person picked. */
export type Kept = { id: string; text: string; said: string[]; zone: string; written: number; files: string[]; lost: Lost[]; skills: string[] }

const idsOf = (x: unknown) => JSON.parse((x as string | null) ?? "[]") as string[]
export function waitingIn(db: Db, chat: string, now: () => number = Date.now): Waiting[] {
  const all = db.prepare("SELECT id, text, how, held, created, skills FROM waiting WHERE chat = ? AND text IS NOT NULL ORDER BY nr").all(chat)
  if (!all.length) return []
  const files = filesOfWaiting(db, now), names = db.prepare("SELECT name FROM skills WHERE id = ?")
  return all.map((r) => { const some = files(r.id as string); return { id: r.id as string, text: withSaid(r.text as string, saidIn(db, r.id as string)), how: r.how as Waiting["how"], held: r.held === 1, created: r.created as number, ...(some.length ? { files: some } : {}), ...(r.skills === null ? {} : { skills: idsOf(r.skills).map((id) => { const s = names.get(id); return s ? { id, name: s.name as string } : { id: null, name: null } }) }) } })
}
/** The files it was sent with. One that was deleted since has no ID any more. */
export const filesIn = (db: Db, id: string): (string | null)[] => db.prepare("SELECT x.file FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE w.id = ? ORDER BY x.nr").all(id).map((r) => r.file as string | null)
const saidIn = (db: Db, id: string): string[] => db.prepare("SELECT x.words FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE w.id = ? AND x.words IS NOT NULL ORDER BY x.nr").all(id).map((r) => r.words as string)
/** Those that are there, or will be. */
export const goodFilesIn = (db: Db, id: string): string[] => db.prepare("SELECT f.id FROM waiting_files x JOIN waiting w ON w.nr = x.waiting JOIN files f ON f.id = x.file WHERE w.id = ? AND f.state <> 'failed' ORDER BY x.nr").all(id).map((r) => r.id as string)
/** `text`: null once it was taken back. */
export const known = (db: Db, id: string) => db.prepare("SELECT chat, text FROM waiting WHERE id = ?").get(id) as { chat: string; text: string | null } | undefined
export function add(db: Db, chat: string, w: { id: string; text: string; zone: string; how: Waiting["how"]; skills?: string[]; now: number }): void {
  db.prepare("INSERT INTO waiting (id, chat, text, zone, how, created, skills) VALUES (?, ?, ?, ?, ?, ?, ?)").run(w.id, chat, w.text, w.zone, w.how, w.now, w.skills?.length ? JSON.stringify(w.skills) : null)
  touch(db, chat)
}
/** Takes one out, to go into the chat. */
export function take(db: Db, chat: string, id: string): Kept | undefined {
  const files = goodFilesIn(db, id), said = saidIn(db, id)
  const lost = db.prepare("SELECT x.file, x.name, x.words FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE w.id = ? ORDER BY x.nr").all(id).filter((x) => x.file === null ? x.words !== null : files.includes(x.file as string)).flatMap((x, at) => (x.file === null ? [{ at, name: x.name as string, words: x.words as string }] : []))
  const w = db.prepare("DELETE FROM waiting WHERE id = ? AND chat = ? AND text IS NOT NULL RETURNING id, text, zone, created AS written, skills").get(id, chat) as (Omit<Kept, "files" | "said" | "lost" | "skills"> & { skills: string | null }) | undefined
  if (w) touch(db, chat)
  return w && { ...w, said, files, lost, skills: idsOf(w.skills) }
}
const goes = "w.chat = ? AND w.text IS NOT NULL AND w.held = 0"
/** One with a file that will never come goes only when the person says so, without that file. Of a recording that was deleted, its words are still there. */
function holdBroken(db: Db, chat: string): void {
  if (db.prepare(`UPDATE waiting AS w SET held = 1 WHERE ${goes} AND EXISTS (SELECT 1 FROM waiting_files x LEFT JOIN files f ON f.id = x.file WHERE x.waiting = w.nr AND x.words IS NULL AND (f.id IS NULL OR f.state = 'failed'))`).run(chat).changes) touch(db, chat)
}
/** Those that may go in by themselves now that the bot is done: all that steer together, or else the next one. */
export function takeNext(db: Db, chat: string): Kept[] {
  holdBroken(db, chat)
  const all = db.prepare(`SELECT id, how FROM waiting w WHERE ${goes} ORDER BY how = 'queue', nr`).all(chat), steer = all.filter((w) => w.how === "steer")
  return (steer.length ? steer : all.slice(0, 1)).map((w) => take(db, chat, w.id as string)!)
}
/** Those that steer and only waited for their files, which are there. */
export function readyToSteer(db: Db, chat: string): string[] {
  const all = db.prepare(`SELECT w.id FROM waiting w WHERE ${goes} AND w.how = 'steer' ORDER BY nr`).all(chat).map((w) => w.id as string)
  return all.filter((id) => { const files = goodFilesIn(db, id); return !db.prepare(`SELECT 1 FROM waiting_files x JOIN waiting w ON w.nr = x.waiting LEFT JOIN files f ON f.id = x.file WHERE w.id = ? AND x.words IS NULL AND (f.id IS NULL OR f.state = 'failed')`).get(id) && !arrives(db, chat, files) })
}
export function takeSteers(db: Db, chat: string): Kept[] {
  if (!db.prepare(`SELECT 1 FROM waiting w WHERE ${goes} AND w.how = 'steer' LIMIT 1`).get(chat)) return []
  holdBroken(db, chat)
  return readyToSteer(db, chat).map((id) => take(db, chat, id)!)
}
/** Taken back. Its ID stays, so that a device that didn't hear whether it had arrived can't send it again. Its files are kept for another day, since they can be in a message box now. */
export function takeBack(db: Db, chat: string, id: string, now: number): boolean {
  const gone = db.prepare("UPDATE waiting SET text = NULL WHERE id = ? AND chat = ? AND text IS NOT NULL").run(id, chat).changes > 0
  if (gone) {
    db.prepare("UPDATE files SET last = ? WHERE state <> 'arriving' AND id IN (SELECT x.file FROM waiting_files x JOIN waiting w ON w.nr = x.waiting WHERE w.id = ?)").run(now, id)
    touch(db, chat)
  }
  return gone
}
/** From here on they go only when the person says so. */
export function hold(db: Db, chat: string): void {
  if (db.prepare("UPDATE waiting SET held = 1 WHERE chat = ? AND held = 0 AND text IS NOT NULL").run(chat).changes) touch(db, chat)
}
/** It goes by itself again, without what won't come. */
export function letGo(db: Db, chat: string, id: string, how: Waiting["how"]): void {
  db.prepare("DELETE FROM waiting_files WHERE waiting = (SELECT nr FROM waiting WHERE id = ?) AND words IS NULL AND (file IS NULL OR file IN (SELECT id FROM files WHERE state = 'failed'))").run(id)
  if (db.prepare("UPDATE waiting SET held = 0, how = ? WHERE id = ? AND chat = ?").run(how, id, chat).changes) touch(db, chat)
}
/** After a start of the server nothing goes out by itself. */
export function holdAll(db: Db): void {
  for (const { chat } of db.prepare("SELECT DISTINCT chat FROM waiting WHERE held = 0 AND text IS NOT NULL").all()) hold(db, chat as string)
}
