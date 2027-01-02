// What a bot could come back to by itself, and what settles it, found in the same request that looks for what is worth remembering. A model says what and
// in which words. The server looks those up in what the person and the bot said, and what isn't there word for word is dropped.
import { randomUUID } from "node:crypto"
import { Refused } from "../commands.ts"
import { zoneNow } from "../days.ts"
import { codeOf, dismissFollow, followsUp, letters, noteFollow, openIn, resolveFollow, rowOf, saveFollow, type FollowRow } from "../follows/store.ts"
import { whenOf } from "../follows/tool.ts"
import { loose, quotedWhole } from "../memory/quotes.ts"
import { readable } from "../memory/readable.ts"
import { withoutSecrets } from "../memory/secrets.ts"
import { wordsOf } from "../memory/words.ts"
import { clockIn, momentInWords } from "../schedules/times.ts"
import { NotFound, type Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { objectIn, plain } from "./ask.ts"
import type { Upto } from "./notice.ts"

/** What is said of those that are open already, in tokens. */
export const mostOpen = 500
const mostQuote = 80

/** What a request asks about this. `shown`: the open ones that the model gets, each with its version then. */
export type Follows = { shape: string; rules: string; lines: string; shown: Map<string, { id: string; version: number }> }

const short = (x: string, most: number) => (x.length > most ? `${x.slice(0, most - 1).trimEnd()}…` : x)
const shape = '"follow": [{"what": "...", "why": "...", "next": "...", "quote": "...", "by": "person", "when": "2027-05-03T09:00", "until": "2027-05-04T18:00"}], "change": [{"code": "f-1a2b3c4d", "state": "done", "quote": "...", "what": "...", "why": "...", "next": "...", "when": null, "until": null}]'
const rules = (lines: string, now: string) => `- "follow": what the assistant could usefully come back to by itself later, although nobody asks: something the person still has to do or decide by some day, something they wait for or want to happen, something ahead that a look beforehand would help with, and what the assistant said it would do later. Mostly there is nothing. Leave out what is finished, questions that were answered, vague ideas for some day, and what is only other people's business.
  Write it for someone who comes back to it without the chat and has to go on from there, in the person's language. "what": what it is, with full dates and names. "why": what depends on it for the person, in one sentence. "next": what to look up or check then and what counts in it, or that there is nothing to look up and only a reminder helps. Each is one or two short sentences, with nothing that wasn't said.
  "quote" is copied word for word, and "by" is whose words they are, "person" or "assistant". "when" is the first moment when looking at it is useful, with enough time left to act on it, or null if nothing says when. For what happens at a set time it is that time, not before. "until" is when it is no use any more, or null.
- "change": for follow-ups that are open already, below, and that the person's words settle or move, in whatever language. "state" is "done" if it happened or isn't needed any more, "dismissed" if they don't want to hear of it, "moved" with a new "when" and "until". There, "until" is null if they said nothing about it, and "none" if it has no last day any more. "quote" is copied from their words. "what", "why" and "next" are only for "moved", where the old ones aren't right any more. Never list one of those again in "follow".

It is now ${now}. Open follow-ups:
${lines || "None."}`

/** Those that these messages may touch, if not all fit: from the same chats, then with the same words, then the next one first. */
export function followsFor(db: Db, bot: string, about: { chats: string[]; texts: string[] }, room: number, now: number): Follows {
  const zone = zoneNow(db), from = db.prepare("SELECT chat, text FROM messages WHERE id = ?"), clean = readable(db), said = loose(about.texts.join("\n"))
  const all = openIn(db, bot, now).map((f) => {
    const m = from.get(f.message) as { chat: string; text: string }, quote = clean(f.message, m.text) === m.text ? plain(withoutSecrets(m.text.slice(f.start, f.start + f.length))).replace(/\s+/g, " ").trim() : ""
    // What strangers may have had a hand in isn't for the reader, so it gets only the person's words.
    const what = f.outside ? "" : plain(f.what), looks = [f.next === null ? "no date" : clockIn(f.next, zone), ...(f.latest === null ? [] : [`until ${clockIn(f.latest, zone)}`])].join(", ")
    return { f, line: `- [${codeOf(f.id)}] ${[what, `(look: ${looks}${quote ? `; "${short(quote, what ? mostQuote : letters.what)}"` : ""})`].filter(Boolean).join(" ")}`, near: Number(about.chats.includes(m.chat)), same: wordsOf(`${what} ${quote}`).filter((w) => said.includes(w)).length }
  })
  const most = Math.min(mostOpen, Math.floor(room / 16)), shown: Follows["shown"] = new Map(), lines: string[] = []
  let left = most
  // What fits stays in one order, so that the same ones read the same.
  const order = all.reduce((n, x) => n + estimate(x.line) + 1, 0) <= most ? all : all.toSorted((x, y) => y.near - x.near || y.same - x.same)
  for (const { f, line } of order) {
    const size = estimate(line) + 1
    if (size > left || shown.has(codeOf(f.id))) continue
    left -= size
    shown.set(codeOf(f.id), { id: f.id, version: rowOf(db, f.id).version })
    lines.push(line)
  }
  return { shape, lines: lines.join("\n"), rules: rules(lines.join("\n"), momentInWords(now, zone)), shown }
}

type Words = { what?: string; why?: string; look?: string; at?: string; until?: string | null }
type New = Words & { what: string; quote: string }
type Change = Words & { code: string; quote: string; state: "done" | "dismissed" | "moved" }
export type Found = { follow: New[]; change: Change[] }
/** Undefined if it isn't what was asked for. What is wrong in one of them leaves out only that one. */
export function followsIn(answer: string): Found | undefined {
  const { follow, change } = objectIn(answer) ?? {}
  if (!Array.isArray(follow)) return undefined
  const items = (x: unknown) => (Array.isArray(x) ? x : []).filter((i) => typeof i === "object" && i !== null) as Record<string, unknown>[]
  const some = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : undefined), cut = (x: unknown, name: "what" | "why" | "look") => { const t = some(x); return t === undefined ? {} : { [name]: short(t.replace(/\s+/g, " "), letters[name]) } }
  const words = (x: Record<string, unknown>): Words => {
    const at = whenOf(x.when), until = x.until === "none" ? null : whenOf(x.until)
    return { ...cut(x.what, "what"), ...cut(x.why, "why"), ...cut(x.next, "look"), ...(at === undefined ? {} : { at }), ...(until === undefined ? {} : { until }) }
  }
  return {
    follow: items(follow).flatMap((x): New[] => { const w = words(x), quote = some(x.quote); return w.what && quote ? [{ ...w, what: w.what, quote }] : [] }),
    change: items(change).flatMap((x): Change[] => {
      const code = some(x.code), quote = some(x.quote), { state } = x
      return code && quote && (state === "done" || state === "dismissed" || state === "moved") ? [{ ...(state === "moved" ? words(x) : {}), code, quote, state }] : []
    }),
  }
}

type Said = { id: string; created: number; text: string }
/** Saves what was found in messages that weren't read before, up to the `last` in the request. In the caller's transaction, before those count as read. `made`: the request. */
export function saveFound(db: Db, bot: string, { shown, found, last, made }: { shown: Follows["shown"]; found: Found; last: Upto; made: string }, now: number): void {
  if (!followsUp(db, bot) || !(found.follow.length || found.change.length)) return
  const clean = readable(db), theirs: Said[] = [], bots: Said[] = []
  const person = db.prepare("SELECT m.id, m.created, m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE c.id = ? AND c.bot = ? AND m.sender = 'person' AND m.created > c.noticed AND m.created <= ? ORDER BY m.created DESC")
  // What the bot said around those, up to its answer to the last. Nothing from one that read something from outside.
  const model = db.prepare(`SELECT m.id, m.created, m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE c.id = ?1 AND c.bot = ?2 AND m.sender = 'model' AND m.outside = 0 AND m.state <> 'writing' AND m.created > c.unheard
    AND m.created >= coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created < ?3), 0) AND m.created <= coalesce((SELECT min(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created > ?4), ?4) ORDER BY m.created DESC`)
  const read = (rows: Record<string, unknown>[]) => (rows as Said[]).map((m) => ({ ...m, text: clean(m.id, m.text) }))
  for (const [chat, created] of last) {
    const all = read(person.all(chat, bot, created))
    theirs.push(...all)
    if (all.length) bots.push(...read(model.all({ 1: chat, 2: bot, 3: all.at(-1)!.created, 4: created })))
  }
  /** One of them that can't be saved leaves the others as they are. */
  const each = (f: () => void) => { try { f() } catch (e) { if (!(e instanceof Refused || e instanceof NotFound)) throw e } }
  const noted = db.prepare("SELECT 1 FROM follows WHERE made = ?")
  for (const { quote, until, at, ...f } of found.follow) each(() => {
    const m = theirs.find((x) => quotedWhole(x.text, quote)) ?? bots.find((x) => quotedWhole(x.text, quote) && !noted.get(x.id)) // else that answer noted its promise itself
    if (m) saveFollow(db, bot, { id: randomUUID(), ...f, why: f.why ?? "", ...(at === undefined || (until && until < at.slice(0, until.length)) ? {} : { at }), ...(until ? { until } : {}), message: m.id, quote, made }, now)
  })
  const newest = db.prepare("SELECT max(created) AS at FROM messages WHERE id = ?1 OR id IN (SELECT message FROM follow_sources WHERE follow = ?2)")
  for (const { code, quote, state, at, until, ...f } of found.change) each(() => {
    const was = shown.get(code), m = was && theirs.find((x) => quotedWhole(x.text, quote))
    const row = m && rowOf(db, was.id)
    // Only what came after the words that it hangs on can change it, and only if nothing else did since.
    if (!row || row.version !== was.version || m.created <= (newest.get({ 1: row.message, 2: row.id })!.at as number)) return
    if (state === "done") return resolveFollow(db, row.id, now)
    if (state === "dismissed") return dismissFollow(db, row.id, now)
    const moved = { ...f, ...times(row, at, until, zoneNow(db)) }
    if (Object.keys(moved).length) noteFollow(db, row.id, { ...moved, from: [m.id] }, now)
  })
}
/** An old last day stays unless it was taken away (null), or is before the new time. */
const times = (f: FollowRow, at: string | undefined, until: string | null | undefined, zone: string): { at?: string; until?: string | null } => {
  const over = at !== undefined && f.latest !== null && clockIn(f.latest, zone).slice(0, at.length) < at
  return { ...(at === undefined ? {} : { at }), ...(until !== undefined ? { until } : over ? { until: null } : {}) }
}
