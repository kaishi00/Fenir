// Which addresses were given in a chat: those that the person wrote there, and
// those that a search or a page gave that the chat still has. A bot may open any
// other too, but one that it worked out could carry something out: see carries.ts.
import { readable } from "../memory/readable.ts"
import type { Db } from "../storage.ts"
import { tidy } from "./open.ts"

/** What a sentence or a mark can have put behind an address. */
const behind = /[)\]}>.,;:!?'"*_~…’”»]$/, mostBehind = 10, longest = 4000
/** Where a sentence can go on right behind an address, since Chinese and Japanese have no space there. */
const wide = /[。，、；：！？（）「」『』【】〔〕《》〈〉“”‘’…｡､｢｣]/
/** Every address in a text, also one written without `https://`. An end that may not belong to it is tried both ways. */
export function* addressesIn(text: string): Generator<string> {
  for (const { 0: word, index } of text.matchAll(/https?:\/\/[^\s<>"`]+|(?<![\p{L}\p{N}@/:.\0-])[\p{L}\p{N}](?:[\p{L}\p{N}-]*\.)+\p{L}{2,}(?![\p{L}\p{N}@\0])(?::\d{1,5})?(?:[/?][^\s<>"`]*)?/giu)) {
    if (word.length > longest || word.includes("\0") || text[index + word.length] === "\0") continue // a part of it was forgotten
    const ends = word.search(wide)
    for (const way of ends < 0 ? [word] : [word, word.slice(0, ends)]) for (let some = way, n = 0; some && n <= mostBehind; some = some.slice(0, -1), n++) {
      for (const whole of /^https?:/i.test(some) ? [some] : [`https://${some}`, `http://${some}`]) { const it = tidy(whole); if (it) yield it }
      if (!behind.test(some)) break
    }
  }
}

const mostLinks = 2000
/** The whole addresses in a text from the web, such as the links in what a search gave. A mere name such as node.js is none there. */
export function linksIn(text: string): string[] {
  const all = new Set<string>()
  for (const [, link] of text.matchAll(/\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)/gi)) all.add(link!)
  for (const [word] of text.matchAll(/https?:\/\/[^\s<>"`]+/gi)) { if (all.size >= mostLinks) break; for (const one of new Set([word, ...word.split(/(?=https?:\/\/)/i)])) for (const it of addressesIn(one)) all.add(it) } // two can stand side by side
  return [...all].slice(0, mostLinks)
}

/** The chats whose pages and addresses a chat may use: its own, and a task also those of the chats that it came from, those that told it something, those where that was said what it is about, and the tasks whose result it has, and what those tasks may use. */
export const near = (db: Db, chat: string): string[] => db.prepare(`WITH RECURSIVE near (chat) AS (SELECT ?1 UNION SELECT c.parent FROM chats c JOIN near ON c.id = near.chat WHERE c.kind = 'task'
  UNION SELECT coalesce(m.card ->> 'from', m.card ->> 'task') FROM tasks t JOIN near ON t.chat = near.chat JOIN messages m ON m.chat = t.chat WHERE m.sender = 'fenir'
  UNION SELECT m.chat FROM near JOIN (SELECT wake AS chat, follow FROM wake_items UNION SELECT task, follow FROM helps) w ON w.chat = near.chat JOIN follows f ON f.id = w.follow JOIN messages m ON m.id = f.message) SELECT chat FROM near WHERE chat IS NOT NULL`).all({ 1: chat }).map((r) => r.chat as string)

/** Of `messages`: the person's own words, also where they are what a task is to do. Not what a bot had a scheduled task do after it read something from outside. */
export const fromPerson = `(sender = 'person' OR (id IN (SELECT value FROM tasks, json_each(asked) WHERE chat = messages.chat)
  AND NOT EXISTS (SELECT 1 FROM comings c JOIN schedules s ON s.id = c.schedule WHERE c.task = messages.chat AND s.outside > 0)))`

/** The same address with a slash at its end, or without the one it has. */
function other(address: string): string | undefined {
  const it = tidy(address)
  if (it === undefined) return undefined
  const u = new URL(it)
  u.pathname = u.pathname.endsWith("/") ? u.pathname.slice(0, -1) : `${u.pathname}/`
  return u.href
}
/** The address in one form, as it was given, if it was in this chat. One that differs only by a slash at its end stands for the given one, so nothing of a model's own goes out. In a goal that the person wrote it counts as theirs. */
export function known(db: Db, chat: string, address: string): string | undefined {
  const all = near(db, chat)
  for (const way of [address, other(address)]) if (way !== undefined) for (const c of all) { const it = knownIn(db, c, way); if (it) return it }
  return undefined
}
function knownIn(db: Db, chat: string, address: string): string | undefined {
  const it = tidy(address)
  if (it === undefined) return undefined
  if (db.prepare("SELECT 1 FROM links k JOIN long l ON l.id = k.long WHERE k.address = ? AND l.chat = ? AND l.whole = 1").get(it, chat)) return it
  // Most messages can be passed over by the name of the site, but one that isn't plain letters can be written in several ways.
  const { hostname } = new URL(it), site = /^[a-z][a-z0-9.-]*$/.test(hostname) && !hostname.includes("xn--") ? hostname : ""
  const read = readable(db, "\0") // what is left of an address isn't another one
  for (const { id, text } of db.prepare(`SELECT id, text FROM messages WHERE chat = ? AND ${fromPerson} AND instr(lower(text), ?) AND (instr(text, '.') OR instr(text, '://')) ORDER BY created DESC`).iterate(chat, site) as Iterable<{ id: string; text: string }>) {
    for (const said of addressesIn(read(id, text))) if (said === it) return it
  }
  return undefined
}
