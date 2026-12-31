// What a model gets of the files that come with a message: the name and the code
// of each, always, and as much of the text as there is room for. It is saved with
// the message and stays the same, so that a provider can reuse what it has read.
import { codeOf, mostInAnswer, mostInResult, partOfRoom, plain, short } from "../long/store.ts"
import { fits } from "../long/pieces.ts"
import type { Db } from "../storage.ts"

const between = (text: string) => `<from-file>\n${text}\n</from-file>`
const nameOf = (name: string) => `"${short(name, 200)}"`
/** For one that was deleted. */
export const deleted = (name: string) => between(`${nameOf(name)}: the person deleted it.`)
/** Without its text, which has something that the person had the bot forget. */
export const emptied = (name: string, long?: string) => between(`${nameOf(name)}${long === undefined ? "" : `, ${codeOf(long)}`}. What was here of it was taken out.`)

/** Shares out what there is. Each gets the same at most, and what one doesn't need goes to the others. */
export function shares(needs: number[], all: number): number[] {
  const given = needs.map(() => 0)
  let left = all
  for (const [n, i] of [...needs.keys()].sort((a, b) => needs[a]! - needs[b]!).entries()) left -= given[i] = Math.min(needs[i]!, Math.floor(left / (needs.length - n)))
  return given
}

/** The names and codes of the files of a message, for a task that came from it. It reads them itself, and gets no pictures. */
export const codesOf = (db: Db, message: string): string[] => db.prepare("SELECT x.name, f.type, l.id FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat JOIN files f ON f.id = x.file LEFT JOIN long l ON l.file = x.file AND l.bot = c.bot AND l.whole = 1 WHERE x.message = ? AND (l.id IS NOT NULL OR f.type LIKE 'image/%') ORDER BY x.nr").all(message)
  .map((f) => (f.id === null ? `[With it came the picture ${nameOf(f.name as string)}, which you can't see here]` : `[With it came the file ${nameOf(f.name as string)}, ${codeOf(f.id as string)}]`))

type Row = { message: string; nr: number; name: string; file: string | null; type: string | null; state: string | null; problem: string | null; long: string | null; tokens: number }
/** Saves it for each file in the chat that no model has got yet. `reads`: the model can read on by itself. `room`: how many tokens it has room for, if that is known. In the caller's transaction. */
export function tell(db: Db, chat: string, { reads, room }: { reads: boolean; room: number | null }): void {
  const rows = db.prepare(`SELECT x.message, x.nr, x.name, x.file, f.type, f.state, f.problem, l.id AS long, coalesce(l.tokens, 0) AS tokens FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat
    LEFT JOIN files f ON f.id = x.file LEFT JOIN long l ON l.file = f.id AND l.bot = c.bot AND l.whole = 1 WHERE m.chat = ? AND x.told IS NULL ORDER BY x.message, x.nr`).all(chat) as Row[]
  const save = db.prepare("UPDATE message_files SET told = ?, went = ?, whole = ? WHERE message = ? AND nr = ?"), pieces = db.prepare("SELECT page, text FROM pieces WHERE long = ? ORDER BY at")
  const most = Math.floor(Math.min(reads || room === null ? mostInAnswer : Infinity, partOfRoom * (room ?? Infinity))), around = (r: Row) => 80 + Math.ceil(Buffer.byteLength(nameOf(r.name)) / 4) // tokens of what is said beside the text
  for (const all of Map.groupBy(rows, (r) => r.message).values()) {
    const got = shares(all.map((r) => (r.long === null ? 0 : Math.min(reads ? mostInResult : Infinity, r.tokens + around(r)))), most)
    for (const [i, r] of all.entries()) {
      const name = nameOf(r.name), put = (text: string, went: number | null = null) => save.run(between(text), went, went === null ? null : r.tokens, r.message, r.nr)
      if (r.state === "ready" && r.type?.startsWith("image/")) {
        put(`${name}: a picture.`)
        db.prepare("UPDATE message_files SET seen = 1 WHERE message = ? AND nr = ?").run(r.message, r.nr)
        continue
      }
      if (r.long === null) {
        put(`${name}: ${r.file === null ? "the person deleted it before you got it." : r.state === "failed" ? `you didn't get it. ${r.problem}` : "it hadn't arrived when they wanted an answer."}`)
        continue
      }
      const code = codeOf(r.long), bytes = Math.max(0, got[i]! - around(r)) * 4
      let text = "", size = 0, page: unknown = null, all = true
      for (const p of pieces.iterate(r.long)) {
        const more = `${p.page === page ? "" : `[page ${page = p.page}]\n`}${p.text}`, larger = size + Buffer.byteLength(more)
        if (larger > bytes) all = false
        if (!all && reads && text) break // a model that can read on gets whole pieces
        text += more; size = larger
        if (!all) break
      }
      if (all) { put(`${name}, ${code}. This is all of it.\n\n${plain(text)}`); continue }
      const some = text.slice(0, fits(text, bytes)), went = Math.floor(Buffer.byteLength(some) / 4)
      if (reads) put(`${name}, ${code}, about ${r.tokens} tokens. ${some ? "This is only its beginning. " : ""}Use \`read\` with its code to get the rest or to find something in it.${some && `\n\n${plain(some)}`}`)
      else put(`${name}, ${code}. Only the first ${went} of about ${r.tokens} tokens are here, and you can't get the rest. Say so if the answer could be there.${some && `\n\n${plain(some)}`}`, went)
    }
  }
}
