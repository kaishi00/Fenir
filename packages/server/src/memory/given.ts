// What goes along with a message: corrections of what the chat already has,
// what is remembered about the message, and what the person said a moment ago
// in another chat with that bot.
import type { Db } from "../storage.ts"
import { estimate } from "../tokens.ts"
import { codeOf, memoryLine, noteOf, passageLine, type OldMessage } from "./lines.ts"
import { limiting, type Meant } from "./near.ts"
import { best, columns, ranked, rowOf, type Kept, type MemoryRow } from "./rank.ts"
import { about, factOf, placesIn } from "./places.ts"
import { readable } from "./readable.ts"
import { excerpt } from "./search.ts"
import { withoutSecrets } from "./secrets.ts"
import { wordsOf } from "./words.ts"

/** Tokens that go with one message at most. */
const most = 300
/** What could do harm if it were left out goes first, and past that room up to here. What doesn't fit even then is said, to the model and the person. */
export const mostSerious = 600
/** The line that says it. */
export const leftOut = (n: number): string => `- ${n} more important ${n === 1 ? "restriction of theirs doesn't" : "restrictions of theirs don't"} fit here. Tell them that before you suggest anything that could do harm, and ask.`
const mostPassages = 3, passageLetters = 300
/** The messages that are looked through beside the memories: the newest of the chats that were used last. */
const chatsBack = 30, eachChat = 50, messagesBack = 200

/** The one in use now, of a memory that was replaced. */
function nowOf(db: Db, bot: string, id: string): MemoryRow | undefined {
  const row = db.prepare(`WITH RECURSIVE next (id) AS (VALUES (?1) UNION SELECT m.replaced_by FROM memories m JOIN next ON m.id = next.id WHERE m.replaced_by IS NOT NULL)
    SELECT nr, ${columns} FROM memories WHERE id IN next AND bot = ?2 AND replaced_by IS NULL`).get({ 1: id, 2: bot }) as Kept | undefined
  return row && rowOf(row)
}
/** What replaced something that a message said, if that happened. A bot's answer to it often says the same again, but not one that it gave after the change. */
export function changedSince(db: Db, bot: string, message: string): MemoryRow | undefined {
  const from = db.prepare("SELECT id FROM memories WHERE message = ? AND bot = ? AND replaced_by IS NOT NULL AND replaced > ? ORDER BY replaced DESC LIMIT 1")
  const before = db.prepare("SELECT p.id, m.created FROM messages m JOIN messages p ON p.chat = m.chat AND p.sender = 'person' AND p.created < m.created WHERE m.id = ? AND m.sender = 'model' ORDER BY p.created DESC LIMIT 1").get(message)
  const old = from.get(message, bot, -1) ?? (before && from.get(before.id!, bot, before.created!))
  return old && nowOf(db, bot, old.id as string)
}

/**
 * For each of these old texts, what holds now, if something in it was replaced since. Someone can have said the old thing often, and a tool can have
 * given it, so this also goes by what a text says: a sentence about the old memory that has a word of it which the new one doesn't.
 */
export function changesOf(db: Db, bot: string, texts: { message: string; created: number; text: string; used?: string }[]): (MemoryRow | undefined)[] {
  const now = texts.map((t) => (t.used === undefined ? changedSince(db, bot, t.message) : undefined))
  const olds = db.prepare(`SELECT o.id, o.text, coalesce((SELECT created FROM messages WHERE id = n.message), o.replaced) AS since, o.replaced FROM memories o JOIN memories n ON n.id = o.replaced_by
    WHERE o.bot = ? ORDER BY o.replaced DESC`).all(bot) as { id: string; text: string; since: number; replaced: number }[]
  for (const old of olds) {
    const some = [...texts.keys()].filter((i) => !now[i] && texts[i]!.created < Math.max(old.since, old.replaced)), could = some.length ? placesIn(db, [factOf(old.text)], some.map((i) => ({ id: `${i}`, text: texts[i]!.text }))) : []
    const holds = could.length ? nowOf(db, bot, old.id) : undefined
    if (!holds) continue
    // It can have gone back to what it was once.
    const was = wordsOf(old.text), is = wordsOf(holds.text), gone = was.filter((w) => !is.includes(w)), numbers = gone.filter((w) => /\d/.test(w)), lines = could.map((p) => texts[Number(p.message)]!.text.slice(p.start, p.start + p.length))
    // Where a number changed, another one in its place isn't the old one. What was said after the change, before it was saved, can say what holds now.
    const has = about(db, (numbers.length ? numbers : gone).map((w) => [w]), lines, 1), says = about(db, is.filter((w) => !was.includes(w)).map((w) => [w]), lines, 1)
    for (const [n, p] of could.entries()) if (has[n] && !(says[n] && texts[Number(p.message)]!.created >= old.since)) now[Number(p.message)] ??= holds
  }
  return now
}

/** Memories that went to a model in a chat, from `start` on: with a message, by their codes, or as what a tool gave, which has only the codes. */
export function sentIn(db: Db, chat: string, start: number): { ids: Map<string, string>; codes: Set<string> } {
  const ids = new Map<string, string>(), codes = new Set<string>()
  for (const r of db.prepare("SELECT DISTINCT g.memory FROM given g JOIN messages m ON m.id = g.message WHERE m.chat = ? AND m.created >= ? AND g.memory IS NOT NULL").all(chat, start)) ids.set((r.memory as string).slice(0, 8), r.memory as string)
  for (const r of db.prepare("SELECT p.result FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND m.created >= ? AND p.name IN ('remember', 'search_memory') AND p.result IS NOT NULL").all(chat, start)) {
    for (const [, code] of (r.result as string).matchAll(/\[m-([A-Za-z0-9-]{1,8})\]/g)) codes.add(code!)
  }
  return { ids, codes }
}
/** The same of Fenir's own memory, by their codes. */
export function shown(db: Db, bot: string, chat: string, start: number): Map<string, string> {
  const { ids, codes } = sentIn(db, chat, start)
  if (codes.size) for (const r of db.prepare("SELECT id FROM memories WHERE bot = ? AND substr(id, 1, 8) IN (SELECT value FROM json_each(?))").all(bot, JSON.stringify([...codes]))) ids.set((r.id as string).slice(0, 8), r.id as string)
  return ids
}

/**
 * What the person said to this bot lately that wasn't read for its memory yet and isn't in the messages being sent, as far as it has to do with a text.
 * The index of all messages would take longer the more there are, and what was said just now can still be waiting for
 * it. So these few get one of their own for a moment, in memory.
 */
function lately(db: Db, { bot, chat, text, start }: Asked): OldMessage[] {
  const newest = db.prepare(`
    SELECT m.id AS message, m.created, m.day, coalesce(w.text, m.text) AS text, w.text IS NULL AS raw FROM messages m LEFT JOIN indexed i ON i.message = m.id LEFT JOIN message_words w ON w.rowid = i.nr
    WHERE m.chat = ? AND m.sender = 'person' AND m.created < ? AND m.created > ? ORDER BY m.created DESC LIMIT ?`)
  const all: { message: string; created: number; day: string | null; text: string }[] = [], read = readable(db, "…")
  for (const c of db.prepare("SELECT id, noticed FROM chats WHERE bot = ? AND kind <> 'task' ORDER BY active DESC LIMIT ?").all(bot, chatsBack)) {
    for (const { raw, ...m } of newest.all(c.id!, c.id === chat ? start : Number.MAX_SAFE_INTEGER, c.noticed!, eachChat) as { message: string; created: number; day: string | null; text: string; raw: number }[]) all.push(raw ? { ...m, text: withoutSecrets(read(m.message, m.text)).normalize("NFC") } : m)
    if (all.length >= messagesBack) break
  }
  if (!all.length) return []
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.lately USING fts5(text, content='', detail=none, tokenize='porter unicode61 remove_diacritics 2')")
  const put = db.prepare("INSERT INTO temp.lately (rowid, text) VALUES (?, ?)"), matching = db.prepare("SELECT rowid AS nr FROM temp.lately WHERE lately MATCH ?")
  try {
    for (const [i, m] of all.entries()) put.run(i, m.text)
    const low = all.map((m) => m.text.toLowerCase())
    return best(text, all.length, (look) => ("match" in look ? matching.all(look.match).map((r) => r.nr as number) : low.flatMap((t, i) => (look.inside.some((x) => t.includes(x.slice(1, -1).toLowerCase())) ? [i] : []))))
      .slice(0, mostPassages).map((i) => ({ ...all[i]!, from: "person", text: excerpt(all[i]!.text, text, passageLetters) }))
  } finally { db.exec("INSERT INTO temp.lately (lately) VALUES ('delete-all')") }
}

/** `found`: what a memory found already, the best first. `elsewhere`: that is another one than Fenir's own, which then says nothing. */
type Asked = { bot: string; chat: string; message: string; text: string; start: number; found?: MemoryRow[] | undefined; elsewhere?: boolean; /** To tell what limits an answer to it. */ meant?: Meant | undefined }
/** How many serious ones go along, and how many there was no room for. */
export type Limits = { went: number; left: number }
/** Finds it and saves it, in place of what was found for this message before. */
export function give(db: Db, asked: Asked): Limits {
  const { bot, chat, message, text, start, elsewhere = false, found = elsewhere ? [] : ranked(db, bot, text) } = asked
  db.prepare("DELETE FROM given WHERE message = ?").run(message)
  // Also what the chat's own messages said, since those are sent too.
  const sentThere = elsewhere ? sentIn(db, chat, start) : undefined, has = new Set((sentThere?.ids ?? shown(db, bot, chat, start)).values())
  if (!elsewhere) for (const r of db.prepare("SELECT x.id FROM messages m JOIN memories x ON x.message = m.id WHERE m.chat = ? AND m.created >= ? AND x.bot = ?").all(chat, start, bot)) has.add(r.id as string)

  /** Those that a page or a file said. */
  const outside = new Set<string>(), told = (m: MemoryRow, old?: { text: string }[]) => { if (m.source) outside.add(m.id); return memoryLine(m, old) }
  const lines: { memory: string | null; passage: string | null; text: string; outside?: boolean }[] = []
  function add(line: typeof lines[number]): boolean {
    if (estimate(noteOf([...lines, line])) > most) return false
    lines.push(line)
    if (line.memory !== null) has.add(line.memory)
    return true
  }
  const old = has.size && !elsewhere ? db.prepare("SELECT id, text FROM memories WHERE replaced_by IS NOT NULL AND id IN (SELECT value FROM json_each(?)) ORDER BY replaced DESC, nr DESC").all(JSON.stringify([...has])) as { id: string; text: string }[] : []
  const changes = Map.groupBy(old.flatMap((o) => { const m = nowOf(db, bot, o.id); return m && !has.has(m.id) ? [{ o, m }] : [] }), (x) => x.m.id)
  for (const [id, all] of changes) add({ memory: id, passage: null, text: told(all[0]!.m, all.map((x) => x.o)) })
  const limits = elsewhere ? [] : limiting(db, bot, asked.meant), row = db.prepare(`SELECT nr, ${columns} FROM memories WHERE nr = ?`)
  let went = 0, left = 0
  for (const { nr, serious } of limits) {
    const m = rowOf(row.get(nr) as Kept)
    if (has.has(m.id)) continue
    const line = { memory: m.id, passage: null, text: told(m) }
    if (!serious) { add(line); continue }
    if (left || estimate(noteOf([...lines, line])) > mostSerious) { left++; continue }
    went++
    lines.push(line)
    has.add(m.id)
  }
  if (left) lines.push({ memory: null, passage: null, text: leftOut(left) })
  const sent = db.prepare("SELECT 1 FROM messages WHERE id = ? AND chat = ? AND created >= ?"), from = new Set<string>()
  for (const m of found) if (!has.has(m.id) && !sentThere?.codes.has(m.id.slice(0, 8)) && !(m.message !== null && sent.get(m.message, chat, start)) && add({ memory: m.id, passage: null, text: told(m) }) && m.message !== null) from.add(m.message)
  const source = db.prepare("SELECT id FROM memories WHERE message = ? AND bot = ?")
  for (const p of lately(db, asked)) {
    if (from.has(p.message) || (!elsewhere && source.all(p.message, bot).some((m) => has.has(m.id as string)))) continue // it is there in fewer words
    const now = elsewhere ? undefined : changesOf(db, bot, [p])[0]
    add({ memory: null, passage: p.message, text: passageLine(now ? { ...p, now } : p), outside: now?.source !== undefined })
  }
  const save = db.prepare("INSERT INTO given (message, nr, memory, passage, text, outside) VALUES (?, ?, ?, ?, ?, ?)")
  for (const [i, l] of lines.entries()) save.run(message, i, l.memory, l.passage, l.text, Number(l.outside || (l.memory !== null && outside.has(l.memory))))
  return { went, left }
}

const likeIt = ", like what you just forgot"
/** Memories and old messages that are like what the bot forgot while it writes this answer. They go along with what it answers, so that it can ask about them. */
export function alike(db: Db, answer: string, memories: MemoryRow[], passages: OldMessage[]): void {
  const asked = db.prepare("SELECT m.id FROM messages m JOIN messages a ON a.chat = m.chat WHERE a.id = ? AND m.sender = 'person' AND m.created < a.created ORDER BY m.created DESC LIMIT 1").get(answer)?.id as string | undefined
  if (asked === undefined) return
  const gone = db.prepare("DELETE FROM given WHERE message = ? AND (memory = ? OR passage = ?)"), save = db.prepare("INSERT INTO given (message, nr, memory, passage, text, outside) VALUES (?1, (SELECT coalesce(max(nr), -1) + 1 FROM given WHERE message = ?1), ?2, ?3, ?4, ?5)")
  for (const m of memories) { gone.run(asked, m.id, null); save.run(asked, m.id, null, `${memoryLine(m)}${likeIt}`, Number(m.source !== undefined)) }
  for (const m of new Set(passages.map((p) => p.message))) gone.run(asked, null, m)
  for (const p of passages) save.run(asked, null, p.message, `${passageLine({ ...p, text: excerpt(p.text, p.text, passageLetters) })}${likeIt}`, 0)
}
/** The codes of those that went along with the person's message before this one. */
export function askedAbout(db: Db, message: string): string[] {
  const before = db.prepare("SELECT p.id FROM messages m JOIN messages p ON p.chat = m.chat AND p.sender = 'person' AND p.created < m.created WHERE m.id = ? ORDER BY p.created DESC LIMIT 1").get(message)
  return before === undefined ? [] : db.prepare("SELECT memory, passage FROM given WHERE message = ?1 AND substr(text, -length(?2)) = ?2 ORDER BY nr").all({ 1: before.id!, 2: likeIt }).map((r) => (r.memory === null ? codeOf("p", r.passage as string) : codeOf("m", r.memory as string)))
}
/** Once the person's answer to that is over, they are like any other too. */
export const withoutLike = (note: string): string => note.split("\n").map((l) => (l.endsWith(likeIt) ? l.slice(0, -likeIt.length) : l)).join("\n")
/** Once that forget is taken back, they are like any other. */
export const notAlike = (db: Db, bot: string): void => { db.prepare("UPDATE given SET text = substr(text, 1, length(text) - length(?1)) WHERE substr(text, -length(?1)) = ?1 AND message IN (SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ?2)").run({ 1: likeIt, 2: bot }) }
