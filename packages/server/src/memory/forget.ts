// Forgetting. A fact could come back from the message that said it, from others
// that repeat it, from an answer that used it, or from what a tool gave. So all
// of that is hidden from models at once, without asking one. The person's own
// messages stay as they are. No text of what was forgotten is kept, except for a
// few minutes in the server's memory, so that it can be taken back.
import { randomUUID } from "node:crypto"
import { nextN, touch } from "../chats.ts"
import type { Db } from "../storage.ts"
import { about, couldBe, factOf, placeOf, placesIn, sentencesOf, type Fact, type Place } from "./places.ts"
import { quoted } from "./quotes.ts"
import type { MemoryRow } from "./rank.ts"

/** The length of all of a message, however long it gets. */
const whole = 2 ** 40
/** That many facts are looked for with one question to the database. */
const together = 50

type Full = MemoryRow & { nr: number; replaced_by: string | null; replaced: number | null; change: string | null; change_chat: string | null }
/** What is needed to take one back, and to find it in an answer that was still being written. */
export type Forgotten = { id: string; facts: Fact[]; memories: Full[] }
/** `memories`: with their history. `text`: a fact that no memory has. */
export type Named = { bot: string; memories: string[]; text?: string | undefined }

const inBot = "FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?"
const key = (p: Place) => `${p.message} ${p.start} ${p.length}`
const once = (all: Place[]): Place[] => [...new Map(all.map((p) => [key(p), p])).values()]
const overlap = (a: Place, b: Place) => a.message === b.message && a.start < b.start + b.length && b.start < a.start + a.length

/** With what each one replaced. */
const withHistory = (db: Db, bot: string, ids: string[]): Full[] =>
  db.prepare("WITH RECURSIVE old (id) AS (SELECT value FROM json_each(?1) UNION SELECT m.id FROM memories m JOIN old ON m.replaced_by = old.id) SELECT * FROM memories WHERE id IN old AND bot = ?2 ORDER BY nr").all({ 1: JSON.stringify(ids), 2: bot }) as Full[]

/** The words that a memory was saved from, and those that replaced what it says. */
function sourcesOf(db: Db, m: Full): Place[] {
  const found: Place[] = [], text = m.message === null ? undefined : db.prepare("SELECT text FROM messages WHERE id = ?").get(m.message)?.text as string | undefined
  if (text !== undefined) {
    const at = m.quote === null ? undefined : placeOf(m.message!, text, m.quote), near = at ? [at] : placesIn(db, [factOf(m.text)], [{ id: m.message!, text }])
    found.push(...(near.length ? near : [{ message: m.message!, start: 0, length: text.length }])) // it was saved with the button on that message
  }
  if (m.change !== null && m.change_chat !== null) for (const r of db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'person'").iterate(m.change_chat)) {
    if (quoted(r.text as string, m.change)) found.push(placeOf(r.id as string, r.text as string, m.change) ?? { message: r.id as string, start: 0, length: (r.text as string).length })
  }
  return found
}

/** Rows whose text could be about the facts, a few facts at a time. `select` ends with a condition. */
function could<T>(db: Db, select: string, column: string, facts: Fact[], bot: string): T[] {
  let rows: T[] = []
  for (let i = 0; i < facts.length; i += together) {
    const { sql, values } = couldBe(facts.slice(i, i + together), column)
    rows = rows.concat(db.prepare(`${select} AND ${sql}`).all(bot, ...values) as T[])
  }
  return rows
}

/** What forgetting takes: the memories, the words they are from, and the other places that say the same. */
export function lookFor(db: Db, { bot, memories: ids, text }: Named): { memories: Full[]; facts: Fact[]; sources: Place[]; others: Place[] } {
  let memories = withHistory(db, bot, ids)
  const sources = memories.flatMap((m) => sourcesOf(db, m)), own = [...memories.map((m) => factOf(m.text)), ...(text === undefined ? [] : [factOf(text)])]
  // Another memory goes too if it is from the same words, or says all of it again. One that is only similar stays.
  const has = new Set(memories.map((m) => m.id)), rest = (db.prepare("SELECT * FROM memories WHERE bot = ?").all(bot) as Full[]).filter((m) => !has.has(m.id))
  const again = about(db, own, rest.map((m) => m.text), Infinity), from = new Set(sources.map((s) => s.message))
  const more = rest.filter((m, i) => again[i] || (m.message !== null && from.has(m.message) && sourcesOf(db, m).some((p) => sources.some((s) => overlap(p, s)))))
  if (more.length) memories = withHistory(db, bot, [...ids, ...more.map((m) => m.id)])
  const facts = [...own, ...more.map((m) => factOf(m.text))], all = once(memories.flatMap((m) => sourcesOf(db, m))), known = new Set(all.map(key))
  const messages = new Map(could<{ id: string; text: string }>(db, `SELECT m.id, m.text ${inBot} AND m.state IS NOT 'writing'`, "m.text", facts, bot).map((m) => [m.id, m]))
  return { memories, facts, sources: all, others: once(placesIn(db, facts, [...messages.values()])).filter((p) => !known.has(key(p))) }
}

/**
 * In the caller's transaction. `asked`: the chat it was asked for in. `keep`: places that aren't about it. Undefined if
 * there is nothing to forget.
 */
export function forget(db: Db, named: Named, o: { at: number; asked?: string | undefined; keep?: Place[] | undefined }): Forgotten | undefined {
  const { bot } = named, { memories, facts, sources, others } = lookFor(db, named), kept = new Set(o.keep?.map(key))
  if (!memories.length && !others.length) return undefined
  const id = randomUUID(), gone = JSON.stringify(memories.map((m) => m.id)), places = [...sources, ...others.filter((p) => !kept.has(key(p)))]
  if (o.asked !== undefined) {
    // The message that asked for it can name it in fewer words.
    const last = db.prepare("SELECT id, text FROM messages WHERE chat = ?1 AND sender = 'person' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND state <> 'writing'), -1)").all({ 1: o.asked }) as { id: string; text: string }[]
    places.push(...placesIn(db, facts, last.filter((m) => !places.some((p) => p.message === m.id)), 1))
  }
  // Nobody knows yet what these will say.
  const writing = db.prepare(`SELECT m.id, m.chat, m.created ${inBot} AND m.state = 'writing'`).all(bot) as { id: string; chat: string; created: number }[]
  places.push(...writing.map((m) => ({ message: m.id, start: 0, length: whole })))

  // From the first message on that has it or was given it, an answer can have it in thoughts that nobody sees, and in what its tools were given.
  const first = new Map<string, number>(), since = (m: { chat: string; created: number }) => { if (m.created < (first.get(m.chat) ?? Infinity)) first.set(m.chat, m.created) }
  const where = db.prepare("SELECT chat, created FROM messages WHERE id = ?"), hiding = once(places), hidden = JSON.stringify([...new Set(hiding.map((p) => p.message))])
  for (const m of JSON.parse(hidden) as string[]) since(where.get(m) as { chat: string; created: number })
  const lines = could<{ message: string; nr: number; text: string }>(db, "SELECT g.message, g.nr, g.text FROM given g JOIN messages m ON m.id = g.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?", "g.text", facts, bot), says = about(db, facts, lines.map((l) => l.text), Infinity)
  const given = [
    ...db.prepare("SELECT message, nr FROM given WHERE memory IN (SELECT value FROM json_each(?1)) OR passage IN (SELECT value FROM json_each(?2))").all(gone, hidden) as { message: string; nr: number }[],
    ...lines.filter((_, i) => says[i]),
  ]
  for (const g of given) { since(where.get(g.message) as { chat: string; created: number }); db.prepare("DELETE FROM given WHERE message = ? AND nr = ?").run(g.message, g.nr) }
  const used = could<{ chat: string; created: number; text: string }>(db, "SELECT m.chat, m.created, p.text || char(10) || coalesce(p.input, '') || char(10) || coalesce(p.result, '') AS text FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?", "(p.text || char(10) || coalesce(p.input, '') || char(10) || coalesce(p.result, ''))", facts, bot)
  const parts = used.flatMap((u) => sentencesOf(u.text).map((s) => ({ u, text: s.text })))
  for (const [i, is] of about(db, facts, parts.map((p) => p.text)).entries()) if (is) since(parts[i]!.u)
  for (const [chat, created] of first) {
    db.prepare("DELETE FROM parts WHERE message IN (SELECT id FROM messages WHERE chat = ? AND created >= ?)").run(chat, created)
    db.prepare("UPDATE messages SET kept = NULL WHERE chat = ? AND created >= ? AND kept IS NOT NULL").run(chat, created)
    dropSummaries(db, chat, created)
  }

  db.prepare("INSERT INTO forgets (id, bot, at) VALUES (?, ?, ?)").run(id, bot, o.at)
  hide(db, id, hiding)
  db.prepare("DELETE FROM memories WHERE id IN (SELECT value FROM json_each(?))").run(gone)
  db.prepare("UPDATE forgotten SET forget = ? WHERE id IN (SELECT value FROM json_each(?))").run(id, gone)
  db.prepare("UPDATE bots SET forgot = forgot + 1 WHERE id = ?").run(bot)
  showAgain(db, bot, memories.map((m) => m.id))
  return { id, facts, memories }
}

/** Apps have the answers that show what was done with these, with its text. So they get them again. */
export function showAgain(db: Db, bot: string, ids: string[]): void {
  const all = db.prepare("SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?1 AND m.did IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(m.did) d WHERE d.value ->> 'id' IN (SELECT value FROM json_each(?2)))").all({ 1: bot, 2: JSON.stringify(ids) })
  for (const { id } of all) db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), id!)
}

function hide(db: Db, forget: string, places: Place[]): void {
  const add = db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
  for (const p of places) add.run(p.message, p.start, p.length, forget)
}

/** An answer has ended, so what it says is known. Of one whose forget the server doesn't know any more, all stays hidden. In the caller's transaction. */
export function ended(db: Db, message: string, forgets: (id: string) => Forgotten | undefined): void {
  for (const { forget } of db.prepare("SELECT forget FROM hidden WHERE message = ? AND length = ?").all(message, whole)) {
    const f = forgets(forget as string), m = db.prepare("SELECT id, text FROM messages WHERE id = ?").get(message) as { id: string; text: string } | undefined
    if (!f || !m) continue
    db.prepare("DELETE FROM hidden WHERE message = ? AND forget = ?").run(message, f.id)
    hide(db, f.id, placesIn(db, f.facts, [m], 1)) // it was about this, so one word is enough
  }
}

/** A summary is in a model's words, and each builds on the one before. So those that cover this message go, and the chat gets a new one. */
function dropSummaries(db: Db, chat: string, created: number): void {
  if (db.prepare("DELETE FROM summaries WHERE chat = ? AND upto >= ?").run(chat, created).changes) touch(db, chat)
}

/** Only what this forget hid. In the caller's transaction. */
export function takeBack(db: Db, bot: string, f: Forgotten): void {
  const back = db.prepare("SELECT m.chat, min(m.created) AS created FROM hidden h JOIN messages m ON m.id = h.message WHERE h.forget = ? GROUP BY m.chat").all(f.id) as { chat: string; created: number }[]
  for (const { chat, created } of back) dropSummaries(db, chat, created) // those made since lack it
  db.prepare("DELETE FROM hidden WHERE forget = ?").run(f.id)
  const there = db.prepare("SELECT 1 FROM chats WHERE id = ?"), free = db.prepare("SELECT 1 FROM memories WHERE nr = ?")
  const add = db.prepare("INSERT INTO memories (nr, id, bot, text, basis, chat, message, quote, created, about, applies, replaced_by, replaced, change, change_chat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
  for (const m of f.memories) {
    const from = m.chat !== null && there.get(m.chat) ? [m.chat, m.message, m.quote] : [null, null, null], changed = m.change_chat === null || there.get(m.change_chat) ? [m.change, m.change_chat] : [null, null]
    db.prepare("DELETE FROM forgotten WHERE id = ?").run(m.id)
    add.run(free.get(m.nr) ? null : m.nr, m.id, bot, m.text, m.basis, ...from as [string | null, string | null, string | null], m.created, m.about, m.applies, m.replaced_by, m.replaced, ...changed as [string | null, string | null])
  }
  db.prepare("UPDATE forgets SET undone = 1 WHERE id = ?").run(f.id)
  showAgain(db, bot, [f.id, ...f.memories.map((m) => m.id)])
  db.prepare("UPDATE bots SET forgot = forgot + 1 WHERE id = ?").run(bot)
}

/** How many places a forget hides. */
export const countOf = (db: Db, forget: string): number => Number(db.prepare("SELECT count(*) AS n FROM hidden WHERE forget = ?").get(forget)!.n)
