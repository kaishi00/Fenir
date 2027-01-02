// Opens a page for a chat, turns it into text and keeps that for the chat. What
// an answer asked of the web is saved before it is asked, for the person to see.
import { bothMay, useOf } from "../handing.ts"
import { type Did } from "@fenir/protocol"
import { addDid, type Chats, type DidId } from "../chats.ts"
import { Refused } from "../commands.ts"
import { html, readApart, type Read } from "../long/apart.ts"
import { harmless, isPicture, readers, typeOf } from "../kept/types.ts"
import { withoutPictures } from "../long/html.ts"
import { mayRead, type NewLong, type Saved } from "../long/store.ts"
import { NotFound, transaction, type Access, type Db } from "../storage.ts"
import { near } from "./addresses.ts"
import { whyHeld } from "./carries.ts"
import type { Drawn } from "./firecrawl.ts"
import type { Outside } from "./open.ts"

/** A picture on a page is loaded into memory whole. */
const mostPicture = 25 * 2 ** 20
const longestName = 300
/** A page with less text than this, in characters, may show the rest only in a browser. */
const almostNone = 200
const isHtml = (type: string) => type === "text/html" || type === "application/xhtml+xml"
const isPdf = (type: string) => /^application\/(?:x-)?pdf$/.test(type)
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
/** What the person is shown of all that an answer asked of the web, if it did. */
export const didOnWeb = (db: Db, message: string): { did?: DidId } => (db.prepare("SELECT 1 FROM web WHERE message = ?").get(message) ? { did: { kind: "web", id: message } } : {})
/** The page that an answer has opened at this address already: its ID in `long`. */
export const pageIn = (db: Db, message: string, address: string): string | undefined => db.prepare("SELECT w.long FROM web w JOIN long l ON l.id = w.long WHERE w.message = ? AND w.address = ? AND l.whole = 1 ORDER BY w.nr DESC LIMIT 1").get(message, address)?.long as string | undefined
/** Whether the chat's bot may search the web and open addresses. */
export const mayUseWeb = (db: Db, chat: string, message?: string | null): boolean => bothMay(db, chat, "web", message)

/** `draws`: what shows a page as a browser does, for one that has almost no text without that. */
export function openPages(chats: Chats, save: (a: Access, page: NewLong, signal?: AbortSignal) => Promise<Saved>, outside: Outside, now: () => number = Date.now, draws: () => ((address: string, signal: AbortSignal) => Promise<Drawn>) | undefined = () => undefined) {
  chats.showsDid("web", (a, message): Did => {
    const all = chats.open(a).prepare("SELECT kind, text, address, done FROM web WHERE message = ? ORDER BY nr").all(message) as { kind: "search" | "page"; text: string | null; address: string | null; done: number }[]
    const last = all.at(-1), waits = last?.done === 0 && chats.open(a).prepare("SELECT state FROM messages WHERE id = ?").get(message)?.state === "writing"
    return {
      kind: "web", searches: all.filter((w) => w.kind === "search").map((w) => ({ words: w.text })),
      pages: all.filter((w) => w.kind === "page" && w.done === 1).map((w) => ({ title: w.text ?? w.address!, address: w.address! })),
      ...(waits ? { now: { site: last.kind === "page" ? new URL(last.address!).host : null } } : {}),
    }
  })

  async function load(address: string, signal: AbortSignal, leads: (address: string) => void): Promise<Read> {
    const { address: at, type, charset, bytes } = await outside.open(address, signal, (t) => t === "" || isHtml(t) || isPdf(t) || isText(t), undefined, undefined, leads)
    if (isPdf(type) || (!type && bytes.toString("latin1", 0, 5) === "%PDF-")) return readApart(readers["application/pdf"]!, bytes, {}, signal)
    const asPage = isHtml(type) || (!type && /^\s*</.test(bytes.toString("latin1", 0, 200))), draw = draws(), read = asPage ? await readApart(html, bytes, { address: at, ...(charset ? { charset } : {}) }, signal) : plain(bytes, charset)
    const size = (r: Read) => r.texts.reduce((n, t) => n + (r.pictures ? withoutPictures(t.text) : t.text.trim()).length, 0)
    if (asPage && draw && size(read) < almostNone) {
      try {
        const { address: end, title, text, links } = await draw(at, signal), page = { ...(title ? { title } : {}), texts: [{ text }], links }
        await outside.check(end) // it went where it was led
        if (size(page) > size(read)) return page
      } catch (e) { if (signal.aborted || !size(read)) throw e }
    }
    if (!size(read)) throw new Refused("There is no text on this page. Some pages show theirs only in a browser.")
    return read
  }

  /** Those that are on their way, by their page and number, so that two devices don't load one twice. */
  const coming = new Map<string, Promise<{ type: string; bytes: Uint8Array }>>()
  async function fetched(a: Access, long: string, nr: number, address: string): Promise<{ type: string; bytes: Uint8Array }> {
    const { bytes } = await outside.open(address, new AbortController().signal, (t) => t === "" || t === "application/octet-stream" || isPicture(t), 30_000, mostPicture)
    let type = ""
    try { type = typeOf(bytes, false) } catch { /* something else */ }
    if (!isPicture(type) || !harmless(type)) throw new Refused("This is no picture that can be shown.")
    const db = chats.open(a)
    if (!db.prepare("UPDATE page_pictures SET type = ?, bytes = ? WHERE long = ? AND nr = ?").run(type, bytes, long, nr).changes) throw new NotFound() // deleted meanwhile
    return { type, bytes }
  }

  return {
    /** A picture of a page that this chat may read, by the page's code. Loaded from its site the first time that it is looked at. */
    async picture(a: Access, chat: string, code: string, nr: number): Promise<{ type: string; bytes: Uint8Array }> {
      const db = chats.open(a), start = /^f-([a-f0-9]{8})$/.exec(code)?.[1]
      chats.get(a, chat)
      const all = start === undefined ? [] : db.prepare(`SELECT p.long, p.address, p.type, p.bytes FROM page_pictures p JOIN long l ON l.id = p.long WHERE l.id >= :start AND l.id < :start || '~' AND p.nr = :nr AND ${mayRead} LIMIT 2`).all({ start, nr, chat, near: JSON.stringify(near(db, chat)) }) as { long: string; address: string; type: string | null; bytes: Uint8Array | null }[], p = all[0]
      if (!p || all.length > 1) throw new NotFound()
      if (p.type !== null && p.bytes) return { type: p.type, bytes: p.bytes }
      if (!mayUseWeb(db, chat)) throw new Refused("This bot may not use the web, so its picture wasn't loaded.")
      const at = `${p.long}/${nr}`, one = coming.get(at) ?? fetched(a, p.long, nr, p.address).finally(() => coming.delete(at))
      coming.set(at, one)
      return one
    },
    /** The page at this address, which the chat may open, as it is now: its ID in `long`. Once in each answer. `given`: the bot didn't work it out, so where it leads can't have anything from the bot in it. */
    async open(a: Access, chat: string, address: string, signal: AbortSignal, given: boolean): Promise<string> {
      const db = chats.open(a), message = writingIn(db, chat), { bot } = chats.get(a, chat)
      const there = pageIn(db, message, address)
      if (there) return there
      const old = () => db.prepare("SELECT id FROM long WHERE chat = ? AND address = ? AND kind = 'page' AND whole = 1 ORDER BY created DESC LIMIT 1").get(chat, address)?.id as string | undefined
      if (!mayUseWeb(db, chat)) return old() ?? (() => { throw new Refused("This bot may not use the web, so nothing was opened. The person can change that in the bot's settings.") })()
      useOf(db, chat, "web")
      const show = () => { addDid(db, message, { kind: "web", id: message }); return db }
      const nr = transaction(db, () => show().prepare("INSERT INTO web (message, kind, address, at) VALUES (?, 'page', ?, ?) RETURNING nr").get(message, address, now())!.nr as number)
      chats.saved(a.space) // the person sees at once which site is read
      try {
        const { title, texts, links = [], pictures = [] } = await load(address, signal, (to) => { const held = !given && whyHeld(db, chat, to); if (held) throw new Refused(held) }), { host, pathname } = new URL(address), name = (title || `${host}${pathname}`).slice(0, longestName).toWellFormed()
        const { id } = await save(a, { kind: "page", bot, chat, name, address, texts, links, pictures }, signal)
        transaction(db, () => show().prepare("UPDATE web SET text = ?, long = ?, done = 1 WHERE nr = ?").run(name, id, nr))
        chats.saved(a.space) // what is read of it can still fail
        return id
      } catch (e) {
        if (!signal.aborted && db.isOpen) { transaction(db, () => show().prepare("UPDATE web SET done = 2 WHERE nr = ?").run(nr)); chats.saved(a.space) }
        const before = e instanceof Refused && db.isOpen ? old() : undefined
        if (before) throw new Refused(`${(e as Error).message} What was there before is f-${before.slice(0, 8)}.`)
        throw e
      }
    },
  }
}
export type Pages = ReturnType<typeof openPages>
