// What a bot gets when it looks at what is due: each thing with where it stood, the words that it comes from, and what the person said since that may touch it.
// It is put together from the chats each time, without what was forgotten or deleted. No language model has a part in that.
import { titleFor } from "../chats.ts"
import type { Meaning } from "../memory/meaning.ts"
import { likeness } from "../memory/near.ts"
import { readable, whole } from "../memory/readable.ts"
import { withoutSecrets } from "../memory/secrets.ts"
import { untagged } from "../outside.ts"
import { clockIn, momentInWords } from "../schedules/times.ts"
import type { Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { codeOf, type FollowRow } from "./store.ts"

/** Tokens that each may take, and all together with the rest. */
export const mostOne = 600, mostAll = 3000
/** Of the newest messages since then, so many are compared, and so many go along. How near they have to be: see memory/near.ts. */
const compared = 200, mostSince = 3, nearFrom = 0.18
/** For so long at most. An exact time doesn't wait for more. */
const comparesMs = 20_000
const lastWords = 6

export type Said = { id: string; row: number; created: number; text: string; outside: number }
/** `more`: how many others the person wrote since then. */
export type Due = { f: FollowRow; since: Said[]; more: number }
export const cut = (text: string, most: number): string => { const t = text.replace(/\s+/g, " ").trim(); return t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t }
const own = "c.id NOT IN (SELECT chat FROM wakes)"

/** What the person said in this bot's chats: after `row` the next ones, or after a moment the newest first. */
export function saidSince(db: Db, bot: string, after: { row: number } | { at: number; not: string }, most: number): Said[] {
  const read = readable(db), row = "row" in after
  return (db.prepare(`SELECT m.id, m.rowid AS row, m.created, m.text, m.outside FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?1 AND ${own} AND m.sender = 'person' AND ${row ? "m.rowid" : "m.id <> ?4 AND m.created"} > ?2 ORDER BY m.rowid ${row ? "" : "DESC"} LIMIT ?3`)
    .all({ 1: bot, 2: row ? after.row : after.at, 3: most, ...(row ? {} : { 4: after.not }) }) as Said[]).map((m) => ({ ...m, text: withoutSecrets(read(m.id, m.text)) }))
}
/** How many there are after `row`, or after a moment. */
export const countSince = (db: Db, bot: string, after: { row: number } | { at: number; not: string }): number => Number(db.prepare(`SELECT count(*) AS n FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?1 AND ${own} AND m.sender = 'person' AND ${"row" in after ? "m.rowid > ?2" : "m.created > ?2 AND m.id <> ?3"}`).get({ 1: bot, ..."row" in after ? { 2: after.row } : { 2: after.at, 3: after.not } })!.n)
/** The row of the newest one. */
export const newestSaid = (db: Db, bot: string): number => Number(db.prepare(`SELECT max(m.rowid) AS row FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ? AND ${own} AND m.sender = 'person'`).get(bot)!.row ?? 0)

/** The message that it comes from, or the part around its words if that is longer. */
function passageOf(db: Db, f: FollowRow, most: number): string {
  const m = db.prepare("SELECT text FROM messages WHERE id = ?").get(f.message)!
  const flat = (x: string) => x.replace(/\s+/g, " ").trim(), all = flat(withoutSecrets(readable(db)(f.message, m.text as string))), words = flat((m.text as string).slice(f.start, f.start + f.length)), at = all.indexOf(words)
  return all.length <= most || at + words.length < most ? cut(all, most) : `…${cut(all.slice(Math.max(0, at - Math.max(0, Math.floor((most - words.length) / 3)))), most - 1)}`
}

const sinceLook = (f: FollowRow) => ({ at: Math.max(f.created, f.looked ?? 0), not: f.message })
/** What was said since the last look that may touch each, by meaning, in whatever language. Without that search it is the newest. */
export async function sinceOf(db: Db, bot: string, all: FollowRow[], meaning: Pick<Meaning, "ready" | "of">): Promise<Due[]> {
  const signal = AbortSignal.timeout(comparesMs), known = new Map<string, Promise<Float32Array>>()
  const means = (id: string, text: string) => { const v = known.get(id) ?? meaning.of(text, signal); known.set(id, v); return v }
  const due: Due[] = []
  // What was read before anything is waited for, since the space can be closed by then.
  const some = all.map((f) => ({ f, about: `${f.what}\n${passageOf(db, f, 400)}`, said: saidSince(db, bot, sinceLook(f), compared).filter((m) => m.text.trim()), all: countSince(db, bot, sinceLook(f)) }))
  for (const { f, about, said, all } of some) {
    let since = said.slice(0, mostSince)
    if (said.length > mostSince && meaning.ready()) try {
      const it = await means(f.id, about), near: { m: Said; like: number }[] = []
      for (const m of said) near.push({ m, like: likeness(it, await means(m.id, m.text)) }) // one after the other, so that an answer that searches goes in between
      since = near.filter((x) => x.like >= nearFrom).sort((a, b) => b.like - a.like).slice(0, mostSince).map((x) => x.m)
    } catch { /* it was turned off meanwhile, or takes too long */ }
    due.push({ f, since: since.toSorted((a, b) => a.created - b.created), more: all - since.length })
  }
  return due
}

/** What a task that the bot started for it came to. */
function helpFor(db: Db, f: FollowRow): { text(most: number): string; outside: boolean } | undefined {
  const t = db.prepare("SELECT t.chat, t.state, c.title FROM helps h JOIN tasks t ON t.chat = h.task JOIN chats c ON c.id = t.chat WHERE h.follow = ? ORDER BY h.at DESC LIMIT 1").get(f.id) as { chat: string; state: string; title: string } | undefined
  if (!t) return undefined
  const m = db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'model' AND text <> '' ORDER BY created DESC LIMIT 1").get(t.chat), said = m ? readable(db)(m.id as string, m.text as string) : ""
  return { text: (most) => `"${titleFor(db, t.chat, t.title)}", ${t.state}${said ? `. It said: ${cut(said, most)}` : ""}`, outside: db.prepare("SELECT 1 FROM messages WHERE chat = ? AND outside > 0 LIMIT 1").get(t.chat) !== undefined }
}

/** One thing in at most so many tokens: long passages are cut first. */
function oneOf(db: Db, { f, since, more }: Due, zone: string): { text: string; outside: boolean } {
  const help = helpFor(db, f), at = db.prepare("SELECT created FROM messages WHERE id = ?").get(f.message)!.created as number
  let text = ""
  for (let part = 1; part > 0.05; part /= 2) {
    text = [
      `- [${codeOf(f.id)}] ${f.what}`, ...(f.why ? [`  Why: ${f.why}`] : []), `  Next: ${f.look || "Nothing noted."}`, `  Known: ${f.known || "Not looked at yet."}`,
      ...(f.told_at === null ? [] : [`  You told them on ${momentInWords(f.told_at, zone)}: ${f.told}`]), ...(f.latest === null ? [] : [`  No use after: ${momentInWords(f.latest, zone)}`]),
      `  From ${clockIn(at, zone)}:\n<passage>\n${passageOf(db, f, 1000 * part)}\n</passage>`,
      since.length ? `  They said since, which may touch it:\n<passage>\n${since.map((m) => `${clockIn(m.created, zone)}: ${cut(m.text, 500 * part)}`).join("\n")}\n</passage>` : more ? "  Nothing of what they said since seems to touch it." : "  They said nothing since.",
      ...(more ? [`  ${more === 1 ? "Another message" : `${more} other messages`} of theirs since then ${more === 1 ? "isn't" : "aren't"} here. If one could have settled it, look with search_memory.`] : []),
      ...(help ? [`  A task that you started for it: ${help.text(700 * part)}`] : []),
    ].join("\n")
    if (estimate(text) <= mostOne) break
  }
  return { text: untagged(text), outside: f.outside > 0 || (help?.outside ?? false) || since.some((m) => m.outside > 0) }
}

/** As many as fit, the first of them in any case. */
export function packOf(db: Db, chat: string, all: Due[], zone: string, now: number): { text: string; due: Due[]; outside: boolean } {
  const read = readable(db), last = (db.prepare("SELECT id, sender, text, outside FROM messages WHERE chat = ? AND text <> '' AND (sender <> 'fenir' OR card ->> 'kind' = 'followed') AND state IS NOT 'writing' ORDER BY created DESC LIMIT ?").all(chat, lastWords) as { id: string; sender: string; text: string; outside: number }[]).reverse()
  const end = `The end of your Bot Chat:\n${untagged(last.map((m) => `${m.sender === "person" ? "they" : "you"}: ${cut(withoutSecrets(read(m.id, m.text)), 200)}`).join("\n")) || "Empty."}`, when = `It is ${momentInWords(now, zone)}.`
  const due: Due[] = [], lines: string[] = []
  let left = mostAll - estimate(when, end, "Due:"), outside = last.some((m) => m.outside > 0)
  for (const d of all) {
    const one = oneOf(db, d, zone), size = estimate(one.text) + 1
    if (due.length && size > left) continue
    left -= size
    due.push(d)
    lines.push(one.text)
    outside ||= one.outside
  }
  const later = all.filter((d) => d.f.next !== null && d.f.next <= now && !due.includes(d)).length
  return { text: `${when}\n\nDue:\n${lines.join("\n")}${later ? `\n\n${later === 1 ? "One more thing is" : `${later} more things are`} due. You look at ${later === 1 ? "it" : "them"} next, so don't say that this is all.` : ""}\n\n${end}`, due, outside }
}

/** An answer that is still being written saved it while something was forgotten, so nobody knows yet whether it may stay. */
export const isUnsure = (db: Db, f: FollowRow): boolean => db.prepare("SELECT 1 FROM hidden WHERE message = ? AND length = ?").get(f.made, whole) !== undefined
