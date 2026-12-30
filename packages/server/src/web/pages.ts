// Opens a page for a chat, turns it into text and keeps that for the chat. What
// an answer asked of the web is saved before it is asked, for the person to see.
import type { Did } from "@fenir/protocol"
import { type Chats, type DidId } from "../chats.ts"
import { Refused } from "../commands.ts"
import { html, readApart, type Read } from "../long/apart.ts"
import type { NewLong, Saved } from "../long/store.ts"
import type { Access, Db } from "../storage.ts"
import type { Outside } from "./open.ts"

/** How many addresses one answer may open, those that failed too. */
export const mostPages = 10
const longestName = 300
const isHtml = (type: string) => type === "text/html" || type === "application/xhtml+xml"
const isText = (type: string) => /^text\/|^application\/(?:[\w.-]+\+)?(?:json|xml)$|^application\/(?:x-ndjson|yaml|x-yaml|toml)$/.test(type)

/** Text that is no page, such as a list or data. */
function plain(bytes: Uint8Array, charset: string | undefined): Read {
  let decoder = new TextDecoder()
  try { if (charset) decoder = new TextDecoder(charset) } catch { /* no such one */ }
  const text = decoder.decode(bytes)
  if (text.slice(0, 1000).includes("\0")) throw new Refused("What is at this address isn't text.")
  return { texts: text.trim() ? [{ text }] : [] }
}

/** The answer that is being written there. */
export const writingIn = (db: Db, chat: string): string => {
  const m = db.prepare("SELECT id FROM messages WHERE chat = ? AND state = 'writing' ORDER BY created DESC LIMIT 1").get(chat)
  if (!m) throw new Refused("Nothing is being answered here.")
  return m.id as string
}
/** What the person is shown of all that an answer asked of the web. */
export const didOnWeb = (message: string): DidId => ({ kind: "web", id: message })

export function openPages(chats: Chats, save: (a: Access, page: NewLong, signal?: AbortSignal) => Promise<Saved>, outside: Pick<Outside, "open">, now: () => number = Date.now) {
  chats.showsDid("web", (a, message): Did => {
    const all = chats.open(a).prepare("SELECT kind, text, address, done FROM web WHERE message = ? ORDER BY nr").all(message) as { kind: "search" | "page"; text: string | null; address: string | null; done: number }[]
    return {
      kind: "web", searches: all.filter((w) => w.kind === "search").map((w) => ({ words: w.text })),
      pages: all.filter((w) => w.kind === "page" && w.done).map((w) => ({ title: w.text ?? w.address!, address: w.address! })),
    }
  })

  async function load(address: string, signal: AbortSignal): Promise<Read> {
    const { address: at, type, charset, bytes } = await outside.open(address, signal, (t) => t === "" || isHtml(t) || isText(t))
    const page = isHtml(type) || (!type && /^\s*</.test(bytes.toString("latin1", 0, 200))) ? await readApart(html, bytes, { address: at, ...(charset ? { charset } : {}) }, signal) : plain(bytes, charset)
    if (!page.texts.some((t) => t.text.trim())) throw new Refused("There is no text on this page. Some pages show theirs only in a browser.")
    return page
  }

  return {
    /** The page at this address, which the chat may open, as it is now: its ID in `long`. Once in each answer. */
    async open(a: Access, chat: string, address: string, signal: AbortSignal): Promise<string> {
      const db = chats.open(a), message = writingIn(db, chat), { bot } = chats.get(a, chat)
      const there = db.prepare("SELECT w.long FROM web w JOIN long l ON l.id = w.long WHERE w.message = ? AND w.address = ? AND l.whole = 1 ORDER BY w.nr DESC LIMIT 1").get(message, address)
      if (there) return there.long as string
      if (Number(db.prepare("SELECT count(*) AS n FROM web WHERE message = ? AND kind = 'page'").get(message)!.n) >= mostPages) throw new Refused(`This answer has opened ${mostPages} addresses, which is as many as it may.`)
      const { nr } = db.prepare("INSERT INTO web (message, kind, address, at) VALUES (?, 'page', ?, ?) RETURNING nr").get(message, address, now()) as { nr: number }
      try {
        const { title, texts, links = [] } = await load(address, signal), { host, pathname } = new URL(address), name = (title || `${host}${pathname}`).slice(0, longestName).toWellFormed()
        const { id } = await save(a, { kind: "page", bot, chat, name, address, texts, links }, signal)
        db.prepare("UPDATE web SET text = ?, long = ?, done = 1 WHERE nr = ?").run(name, id, nr)
        return id
      } catch (e) {
        const old = e instanceof Refused && db.isOpen ? db.prepare("SELECT substr(id, 1, 8) AS code FROM long WHERE chat = ? AND address = ? AND kind = 'page' AND whole = 1 ORDER BY created DESC LIMIT 1").get(chat, address) : undefined
        if (old) throw new Refused(`${(e as Error).message} What was there before is f-${old.code}.`)
        throw e
      }
    },
  }
}
export type Pages = ReturnType<typeof openPages>
