// What a model gets of the files that come with a message: the name and the code
// of each, always, and as much of the text as there is room for. It is saved with
// the message and stays the same, so that a provider can reuse what it has read.
import { handText } from "../handing.ts"
import { codeOf, mostInResult, plain, short } from "../long/store.ts"
import { roomUnknown } from "../tokens.ts"
import { fits } from "../long/pieces.ts"
import { isMedia, isVideo } from "@fenir/protocol"
import { botsOf } from "./rows.ts"
import type { Db } from "../storage.ts"
import { isArchive } from "./look.ts"
import { withText } from "./types.ts"

const between = (text: string) => `<from-file>\n${text}\n</from-file>`
const nameOf = (name: string) => `"${short(name, 200)}"`
/** For one that was deleted. */
export const deleted = (name: string) => between(`${nameOf(name)}: the person deleted it.`)
/** Without its text, which has something that the person had the bot forget. */
export const emptied = (name: string, long?: string) => between(`${nameOf(name)}${long === undefined ? "" : `, ${codeOf(long)}`}. What was here of it was taken out.`)

/** `x`: a file of a message that this was done to. */
export const isEmptied = "coalesce(x.told LIKE '<from-file>%What was here of it was taken out.%</from-file>', 0)"

/** Shares out what there is. Each gets the same at most, and what one doesn't need goes to the others. */
export function shares(needs: number[], all: number): number[] {
  const given = needs.map(() => 0)
  let left = all
  for (const [n, i] of [...needs.keys()].sort((a, b) => needs[a]! - needs[b]!).entries()) left -= given[i] = Math.min(needs[i]!, Math.floor(left / (needs.length - n)))
  return given
}

/** 0:07, or 1:02:07. */
export const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}` : Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`
const stillsOf = (db: Db, file: string | null): number[] => db.prepare("SELECT at FROM stills WHERE file = ? ORDER BY at").all(file).map((r) => r.at as number)
const kindOf = (type: string) => (isVideo(type) ? "video" : "sound recording")
/** The names and codes of the files of a message, for a task that came from it. It reads them itself. Pictures it gets with its first message. */
export const codesOf = (db: Db, message: string): string[] => db.prepare(`SELECT x.name, f.type, l.id, EXISTS (SELECT 1 FROM stills WHERE file = f.id) AS seen, EXISTS (SELECT 1 FROM sounds WHERE file = f.id) AS sounds FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat JOIN files f ON f.id = x.file LEFT JOIN long l ON l.file = x.file AND l.bot = c.bot AND l.whole = 1 WHERE x.message = ? AND (l.id IS NOT NULL OR (f.state = 'ready' AND f.voice = 0 AND NOT (${withText}))) ORDER BY x.nr`).all(message)
  .map((f) => (f.id === null ? `[With it came ${isMedia(f.type as string) ? `the ${kindOf(f.type as string)} ${nameOf(f.name as string)}, ${f.seen ? "of which you get some pictures" : f.sounds ? "which you can hear only if its sound is with your first message" : "which you can't hear or watch"}` : `the picture ${nameOf(f.name as string)}`}]` : `[With it came the file ${nameOf(f.name as string)}, ${codeOf(f.id as string)}]`))

/** Puts what a task can't read with a tool at its first message: the pictures of the messages in this chat that it came from, and what didn't come or isn't there yet. What a forget took from models stays away until that is taken back. A video that the task can also read is told anew, as far as its own model has room. `all`: also what it could read, for one that is passed on later. In the caller's transaction. */
export function handOn(db: Db, chat: string, from: string[], to: string, all = false): void {
  const some = db.prepare(`SELECT x.message, x.nr FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat
    WHERE m.chat = ? AND m.id IN (SELECT value FROM json_each(?)) AND (? OR EXISTS (SELECT 1 FROM stills WHERE file = x.file) OR NOT EXISTS (SELECT 1 FROM long WHERE file = x.file AND bot = c.bot AND whole = 1)) ORDER BY m.created, x.nr`).all(chat, JSON.stringify(from), Number(all))
  // Of one that hadn't come when this chat was answered, the task hears what holds when it begins.
  for (const [nr, x] of some.entries()) {
    db.prepare(`INSERT INTO message_files (message, nr, file, name, told, seen) SELECT ?, ?, x.file, x.name, CASE WHEN f.id IS NULL OR f.state = 'failed' OR (x.seen = 1 AND f.heard IS NOT 'done') OR ${isEmptied} THEN x.told END, x.seen FROM message_files x LEFT JOIN files f ON f.id = x.file WHERE x.message = ? AND x.nr = ?`).run(to, nr, x.message!, x.nr!)
    db.prepare("INSERT INTO unseen (message, nr, forget) SELECT ?, ?, forget FROM unseen WHERE message = ? AND nr = ?").run(to, nr, x.message!, x.nr!)
  }
}

/** What the files of one message take at once at most, of the model's room. */
const partOfRoom = 0.25
type Row = { message: string; nr: number; name: string; file: string | null; type: string | null; state: string | null; problem: string | null; size: number | null; heard: string | null; long: string | null; tokens: number; copied: number }
/** Saves it for each file in the chat that no model has got yet, as far as it came before the answer `before`. A recording whose new text is still being saved waits for the next time. `reads`: the model can read on by itself. `room`: how many tokens it has room for, if that is known. In the caller's transaction. */
export function tell(db: Db, chat: string, { before, reads, room }: { before: string; reads: boolean; room: number | null }): void {
  const rows = db.prepare(`SELECT x.message, x.nr, x.name, x.file, f.type, f.state, f.problem, f.size, f.heard, EXISTS (SELECT 1 FROM files c WHERE c.small_of = f.id AND c.state = 'ready') AS copied, l.id AS long, coalesce(l.tokens, 0) AS tokens FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat
    LEFT JOIN files f ON f.id = x.file LEFT JOIN long l ON l.id = (SELECT id FROM long WHERE file = f.id AND bot IN ${botsOf} AND whole = 1 ORDER BY bot <> c.bot LIMIT 1) WHERE m.chat = ? AND x.told IS NULL AND m.created < (SELECT created FROM messages WHERE id = ?) ORDER BY x.message, x.nr`).all(chat, before) as Row[]
  const save = db.prepare("UPDATE message_files SET told = ?, went = ?, whole = ? WHERE message = ? AND nr = ?"), nothing = db.prepare("SELECT 1 FROM pieces WHERE long = ?1 AND at = 1 AND instr(text, ?2) = 1"), pieces = db.prepare("SELECT page, text FROM pieces WHERE long = ? ORDER BY at")
  const most = Math.floor(partOfRoom * (room ?? roomUnknown)), around = (r: Row) => 80 + Math.ceil(Buffer.byteLength(nameOf(r.name) + (r.problem ?? "")) / 4) // tokens of what is said beside the text
  for (const all of Map.groupBy(rows, (r) => r.message).values()) {
    const got = shares(all.map((r) => (r.long === null ? 0 : Math.min(reads ? mostInResult : Infinity, r.tokens + around(r)))), most)
    for (const [i, r] of all.entries()) {
      const name = nameOf(r.name), put = (text: string, went: number | null = null) => save.run(between(text), went, went === null ? null : r.tokens, r.message, r.nr)
      if (r.state === "ready" && r.type?.startsWith("image/")) {
        // One that came from a page has no copy for models.
        if (!r.copied) { put(`${name}: a picture that you can't see.`); continue }
        put(`${name}: a picture.`)
        db.prepare("UPDATE message_files SET seen = 1 WHERE message = ? AND nr = ?").run(r.message, r.nr)
        continue
      }
      if (r.state === "ready" && r.heard === "done" && r.long === null) continue
      if (r.long !== null) handText(db, chat, [r.long]) // that of another bot can have come only now
      if (r.heard === "said") { put(`${name}: the person said this message aloud, and a program wrote it down. A word can be wrong.`); continue }
      const what = isVideo(r.type) ? "a video" : "a sound recording", stills = r.state === "ready" ? stillsOf(db, r.file) : []
      const seen = stills.length ? ` ${stills.length === 1 ? "A picture out of it comes" : `${stills.length} pictures out of it come`} with this message, from ${stills.map(clock).join(", ")}. You see only ${stills.length === 1 ? "this moment" : "these moments"} of it.` : ""
      if (seen) db.prepare("UPDATE message_files SET seen = 1 WHERE message = ? AND nr = ?").run(r.message, r.nr)
      const known = r.heard === "done" ? ` It is ${what}, and this is what a program heard in it, with the time of each line. A word can be wrong${isVideo(r.type) && !seen ? ", and you can't see the pictures" : ""}.${seen}` : ""
      if (seen && !known) { put(`${name}: a video. ${r.heard === "none" ? "Nobody speaks in it" : "You can't hear what is said in it"}.${seen}`); continue }
      // Which model answers can change, so this says what holds for each.
      if (r.state === "ready" && isMedia(r.type) && !known && r.heard !== null) { put(`${name}: ${what}. ${r.heard === "none" ? "Nobody speaks in it. " : ""}You can't ${isVideo(r.type) ? "watch it, and you can hear it only" : "hear it, except"} if its sound comes with this message or a tool plays it to you. If you can't, say that if they ask what is in it.`); continue }
      if (r.state === "ready" && isMedia(r.type) && !known) { put(`${name}: ${what}. ${r.heard === "none" ? `Nobody speaks in it. You can't ${isVideo(r.type) ? "watch" : "hear"} it` : "You can't hear or watch it"}, so say that if they ask what is in it.`); continue }
      if (r.long === null) {
        put(`${name}: ${r.file === null ? "the person deleted it before you got it." : r.state === "failed" ? `you didn't get it. ${r.problem}` : "it hadn't arrived when they wanted an answer."}`)
        continue
      }
      if (r.state === "ready" && r.problem !== null && nothing.get(r.long, `[${r.problem}]`.slice(0, 200))) { put(`${name}, ${codeOf(r.long)}, ${r.size} bytes. It came whole, but you can't read what is in it. ${r.problem} If they ask what is in it, say that.`); continue }
      const code = codeOf(r.long), bytes = Math.max(0, got[i]! - around(r)) * 4
      let text = "", size = 0, page: unknown = null, all = true
      for (const p of pieces.iterate(r.long)) {
        const more = `${p.page === page || isArchive(r.type) ? "" : `[page ${page = p.page}]\n`}${p.text}`, larger = size + Buffer.byteLength(more)
        if (larger > bytes) all = false
        if (!all && reads && text) break // a model that can read on gets whole pieces
        text += more; size = larger
        if (!all) break
      }
      if (all) { put(`${name}, ${code}.${known} ${isArchive(r.type) ? "This is all that was read of it" : "This is all of it"}.\n\n${plain(text)}`); continue }
      const some = text.slice(0, fits(text, bytes)), went = Math.floor(Buffer.byteLength(some) / 4), missing = r.problem === null ? "" : ` ${r.problem}` // it stands behind the rest, which this model may never see
      if (reads) put(`${name}, ${code}, about ${r.tokens} tokens.${known}${missing} ${some ? "This is only its beginning. " : ""}Use \`read\` with its code to get the rest or to find something in it.${some && `\n\n${plain(some)}`}`)
      else put(`${name}, ${code}.${known} Only the first ${went} of about ${r.tokens} tokens are here, and you can't get the rest. Say so if the answer could be there.${missing}${some && `\n\n${plain(some)}`}`, went)
    }
  }
}
