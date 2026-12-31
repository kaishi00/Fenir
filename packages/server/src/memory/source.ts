// Where a fact is from that a person asked a bot to remember, and that a page
// or a file says rather than they. It is shown beside it, so that a wrong one is
// easy to see and to put right.
import type { Source } from "@fenir/protocol"
import type { Db } from "../storage.ts"
import { withoutSecrets } from "./secrets.ts"
import { joined, wordsOf } from "./words.ts"

/** How many of what a chat read last are looked through, and how many pieces of each. */
const mostRead = 20, mostPieces = 400
const longestName = 200, longestAddress = 4000

type Read = { id: string; kind: "page" | "search" | "file"; name: string; address: string | null }
/** What a chat has read, piece by piece, the newest first. */
function* readIn(db: Db, chat: string): Generator<{ from: Read; text: string }> {
  const pieces = db.prepare("SELECT text FROM pieces WHERE long = ? ORDER BY at LIMIT ?")
  for (const from of db.prepare(`SELECT id, kind, name, address FROM long WHERE whole = 1 AND (chat = ?1
    OR file IN (SELECT f.file FROM message_files f JOIN messages m ON m.id = f.message WHERE m.chat = ?1)) ORDER BY created DESC LIMIT ?2`).all(chat, mostRead) as Read[]) for (const { text } of pieces.all(from.id, mostPieces) as { text: string }[]) yield { from, text }
}
/** Of all that a chat has read, what has the most words of this fact in one piece, the newest first. */
export function sourceOf(db: Db, chat: string, fact: string): Source {
  const words = wordsOf(fact)
  let most = 0, source: Source = { kind: "other" }
  for (const { from, text } of readIn(db, chat)) {
    const low = text.toLowerCase(), has = words.filter((w) => low.includes(w)).length
    if (has <= most) continue
    most = has
    // What a search gave says itself which page it is from.
    const search = from.kind === "search", address = from.address ?? (search ? /^https?:\/\/\S+?(?=,?(\s|$))/m.exec(text)?.[0] : undefined), title = (search && /^## (.+)$/m.exec(text)?.[1]) || from.name
    const name = withoutSecrets(title).slice(0, longestName).toWellFormed().trim()
    source = from.kind === "file" ? { kind: "file", name: name || "A file" } : address === undefined ? { kind: "other" } : { kind: "page", name: name || address, address }
  }
  return isSource(source) ? source : { kind: "other" } // anything can stand in what was read, also an address that is none
}
/**
 * Whether what was read adds something to a fact: a word that the person didn't say, beside one that they did. "When is the
 * festival?" isn't their word for a day that a page gives.
 */
export function addsTo(db: Db, chat: string, said: string[], more: string[]): boolean {
  if (!more.length) return false
  const adds = (text: string) => { const has = new Set(text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu)), there = (w: string) => has.has(w) || (joined.test(w) && text.includes(w)); return more.some(there) && said.some(there) }
  for (const { text } of readIn(db, chat)) if (adds(text)) return true
  return db.prepare("SELECT p.result FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.outside = 1 AND p.result IS NOT NULL ORDER BY m.created DESC LIMIT ?").all(chat, mostRead).some((r) => adds(r.result as string))
}
/** As a model reads it. A title isn't in there, since whoever wrote it could mean it for the model. */
export const sourceLine = (s: Source): string => (s.kind === "page" ? `from ${new URL(s.address).host}, not from them` : s.kind === "file" ? "from a file, not from them" : "from something you read, not from them")
/** As it was saved. One from before addresses were checked can have one that is none. */
export function savedSource(saved: string): Source {
  const source: unknown = JSON.parse(saved)
  return isSource(source) ? source : { kind: "other" }
}
/** Of what another memory gave back. */
export function isSource(x: unknown): x is Source {
  const s = (x ?? {}) as Record<string, unknown>, short = (t: unknown, most = 2000) => typeof t === "string" && t.length > 0 && t.length <= most
  return s.kind === "other" || (s.kind === "file" && short(s.name)) || (s.kind === "page" && short(s.name) && short(s.address, longestAddress) && /^https?:$/.test(URL.parse(s.address as string)?.protocol ?? ""))
}
