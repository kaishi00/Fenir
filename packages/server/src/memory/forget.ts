// Forgetting. A fact could come back from the message that said it, from others
// that repeat it, from an answer that used it, or from what a tool gave. So all
// of that is hidden from models at once, without asking one. The person's own
// messages stay as they are. No text of what was forgotten is kept, except for a
// few minutes in the server's memory, so that it can be taken back.
import { randomUUID } from "node:crypto"
import { nextN, showAgain, touch } from "../chats.ts"
import { emptyAnswered } from "../approvals.ts"
import { followsIn, hiddenFollows, putBack, type Taken } from "../follows/forget.ts"
import { ofBot } from "../handing.ts"
import { botsOf } from "../kept/rows.ts"
import { emptied } from "../kept/told.ts"
import { askedBefore } from "../outside.ts"
import type { Db } from "../storage.ts"
import { about, couldBe, couldName, factOf, naming, placeOf, placesIn, plain, half, saidIn, sentences, short, toldIn, unlessOrdinary, type Enough, type Fact, type Place } from "./places.ts"
import { asksOf, forgotten } from "./asks.ts"
import { notAlike } from "./given.ts"
import { codeOf, type OldMessage } from "./lines.ts"
import { quoted } from "./quotes.ts"
import type { MemoryRow } from "./rank.ts"
import { forgetCards, forgetIn, restore, type Before } from "../skills/forget.ts"
import { readable, whole } from "./readable.ts"
import { withoutSecrets } from "./secrets.ts"

/** That many facts are looked for with one question to the database. */
const together = 50

type Full = Omit<MemoryRow, "source"> & { nr: number; source: string | null; matters: string | null; serious: number; replaced_by: string | null; replaced: number | null; change: string | null; change_chat: string | null; joined: string | null }
/** What is needed to take one back, and to find it in an answer that was still being written. `suggestions`: what the bot wanted in one of the texts that it always reads. `elsewhere`: what another memory than Fenir's own had. `follows`: what the bot meant to come back to because of it. `skills`: what the bot saved, as it was. `asked`: the chat it was asked for in. */
export type Forgotten = { id: string; facts: Fact[]; memories: Full[]; suggestions: Suggestion[]; elsewhere: MemoryRow[]; follows: Taken[]; skills: Before[]; asked?: string | undefined }
type Suggestion = Record<"id" | "bot" | "chat" | "field" | "line" | "answer", string> & { replaces: string | null }
/** `memories`: with their history. `messages`: old ones, all of each. `text`: a fact that no memory has. `elsewhere`: what another memory has, which deletes that itself. */
export type Named = { bot: string; memories: string[]; messages?: string[] | undefined; text?: string | undefined; elsewhere?: MemoryRow[] | undefined }

const inBot = `FROM messages m JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")}`
const key = (p: Place) => `${p.message} ${p.start} ${p.length}`
const once = (all: Place[]): Place[] => [...new Map(all.map((p) => [key(p), p])).values()]
const within = (a: Place, b: Place) => a.message === b.message && a.start >= b.start && a.start + a.length <= b.start + b.length
const overlap = (a: Place, b: Place) => a.message === b.message && a.start < b.start + b.length && b.start < a.start + a.length

/** With what each one replaced. */
const withHistory = (db: Db, bot: string, ids: string[]): Full[] =>
  db.prepare("WITH RECURSIVE old (id) AS (SELECT value FROM json_each(?1) UNION SELECT m.id FROM memories m JOIN old ON m.replaced_by = old.id) SELECT * FROM memories WHERE id IN old AND bot = ?2 ORDER BY nr").all({ 1: JSON.stringify(ids), 2: bot }) as Full[]

/** The words that a memory was saved from, and those that replaced what it says. */
function sourcesOf(db: Db, m: Omit<MemoryRow, "source"> & Partial<Pick<Full, "change" | "change_chat">>): Place[] {
  const found: Place[] = [], text = m.message === null ? undefined : db.prepare("SELECT text FROM messages WHERE id = ?").get(m.message)?.text as string | undefined
  if (text !== undefined) {
    const at = m.quote === null ? undefined : placeOf(m.message!, text, m.quote), near = at ? [at] : placesIn(db, [factOf(m.text)], [{ id: m.message!, text }])
    found.push(...(near.length ? near : [{ message: m.message!, start: 0, length: text.length }])) // it was saved with the button on that message
  }
  if (m.change && m.change_chat) for (const r of db.prepare("SELECT id, text FROM messages WHERE chat = ? AND sender = 'person'").iterate(m.change_chat)) {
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
export function lookFor(db: Db, { bot, memories: ids, messages: old = [], text, elsewhere: rows = [] }: Named): { memories: Full[]; facts: Fact[]; sources: Place[]; others: Place[] } {
  // Another memory can name any message, also one of another bot.
  const inside = db.prepare(`SELECT 1 ${inBot} AND m.id = ?`), elsewhere = rows.map((m) => (m.message === null || inside.get(bot, m.message) ? m : { ...m, message: null, quote: null }))
  let memories = withHistory(db, bot, ids)
  const named = old.filter((id) => inside.get(bot, id)).map((message) => ({ message, start: 0, length: String(db.prepare("SELECT text FROM messages WHERE id = ?").get(message)!.text).length }))
  const sources = [...[...memories, ...elsewhere].flatMap((m) => sourcesOf(db, m)), ...named], own = [...[...memories, ...elsewhere].map((m) => factOf(m.text)), ...(text === undefined ? [] : [factOf(text)])]
  // Another memory goes too if it is from the same words, or says all of it again, also in when it applies. One that is only similar stays.
  const has = new Set(memories.map((m) => m.id)), rest = (db.prepare("SELECT * FROM memories WHERE bot = ?").all(bot) as Full[]).filter((m) => !has.has(m.id))
  const again = about(db, own, rest.map((m) => m.text), Infinity), when = about(db, own, rest.map((m) => (m.applies === null ? "" : `${m.text}\n${m.applies}`)), Infinity), from = new Set(sources.map((s) => s.message))
  const same = rest.filter((m, i) => again[i] || (m.message !== null && from.has(m.message) && sourcesOf(db, m).some((p) => sources.some((s) => overlap(p, s))))), more = [...same, ...rest.filter((_, i) => when[i])]
  // What only applies because of it is about something else, so that isn't looked for.
  const facts = [...(same.length ? withHistory(db, bot, [...ids, ...same.map((m) => m.id)]).map((m) => factOf(m.text)) : own), ...(same.length ? [...elsewhere.map((m) => m.text), ...(text === undefined ? [] : [text])].map(factOf) : [])]
  if (more.length) memories = withHistory(db, bot, [...ids, ...more.map((m) => m.id)])
  const all = once([...[...memories, ...elsewhere].flatMap((m) => sourcesOf(db, m)), ...named])
  const messages = new Map(could<{ id: string; text: string }>(db, `SELECT m.id, m.text ${inBot} AND m.state IS NOT 'writing'`, "m.text", facts, bot).map((m) => [m.id, m]))
  const origins = [...withHistory(db, bot, [...ids, ...same.map((m) => m.id)]), ...elsewhere].flatMap((m) => sourcesOf(db, m)).concat(named)
  const said = placesIn(db, facts, [...messages.values()]), replies = answersTo(db, [...origins, ...said])
  const others = once([...said.filter((p) => !replies.some((r) => within(p, r))), ...replies]).filter((p) => !all.some((s) => within(p, s))) // what is in those words goes with them
  const order = new Map(db.prepare("SELECT id FROM messages WHERE id IN (SELECT value FROM json_each(?)) ORDER BY chat, created").all(JSON.stringify(others.map((p) => p.message))).map((r, i) => [r.id as string, i]))
  return { memories, facts, sources: all, others: others.sort((a, b) => order.get(a.message)! - order.get(b.message)! || a.start - b.start) }
}

/** A word that more sentences have says too little about what they are about. Of more messages than that, not even the sentences are looked at. */
const few = 5, fewMessages = 40
/** What the person said that names the same thing as something forgotten, in other words, and that models can still read. */
export function stillNamed(db: Db, bot: string, texts: string[]): OldMessage[] {
  const words = [...new Set(texts.flatMap(factOf))].map((word) => ({ word, could: couldName(word), some: [] as { message: string; created: number; day: string | null; text: string }[] }))
  for (const m of db.prepare(`SELECT m.id AS message, m.created, m.day, m.text ${inBot} AND m.sender = 'person'`).iterate(bot) as Iterable<{ message: string; created: number; day: string | null; text: string }>) {
    const left = words.filter((w) => w.some.length <= fewMessages)
    if (!left.length) break
    const low = plain(m.text)
    for (const w of left) if (w.could(low)) w.some.push(m)
  }
  const read = readable(db, "\n"), found = new Map<string, OldMessage>()
  for (const { word, some } of words) {
    if (!some.length || some.length > fewMessages) continue
    const all = some.flatMap((m) => sentences(withoutSecrets(read(m.message, m.text))).map((text) => ({ ...m, from: "person" as const, text }))), is = naming(db, [[word]], all.map((x) => x.text)), names = all.filter((_, i) => is[i])
    if (names.length <= few) for (const n of names) found.set(`${n.message} ${n.text}`, n)
  }
  return [...found.values()].sort((a, b) => b.created - a.created)
}

/** The bot's long texts that say it, in what is in them or in what they are called. `files`: its files, or all others. */
export function longWith(db: Db, facts: Fact[], bot: string, files: boolean): { id: string; file: string | null; name: string }[] {
  const kind = files ? "= 'file'" : "<> 'file'", piece = "(p.text || coalesce((SELECT substr(n.text, 1, 1000) FROM pieces n WHERE n.long = p.long AND n.at = p.at + 1), ''))" // a sentence can go on in the next one
  const hers = "? IN (l.bot, (SELECT giver FROM tasks WHERE chat = l.chat))" // also what came into work that it handed over
  const pages = could<{ id: string; text: string }>(db, `SELECT p.long AS id, ${piece} AS text FROM pieces p JOIN long l ON l.id = p.long WHERE l.kind ${kind} AND ${hers}`, piece, facts, bot)
  const all = db.prepare(`SELECT id, file, name, name || char(10) || coalesce(address, '') AS text FROM long l WHERE kind ${kind} AND ${hers} ORDER BY created DESC`).all(bot) as { id: string; file: string | null; name: string; text: string }[], called = about(db, facts, all.map((p) => p.text)), has = new Set(placesIn(db, facts, pages).map((p) => p.message))
  return all.filter((p, i) => called[i] || has.has(p.id)).map(({ id, file, name }) => ({ id, file, name }))
}

type Said = { id: string; text: string }
/**
 * The bot's answers to what said it, all of each. A packing list for an operation gives it away without one of its
 * words, and no rule knows which sentence does. What else such an answer says is lost to models with it.
 */
function answersTo(db: Db, places: Place[]): Place[] {
  const where = db.prepare("SELECT chat, created FROM messages WHERE id = ? AND sender = 'person'"), after = db.prepare("WITH next (at) AS (SELECT min(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created > ?2) SELECT id, text FROM messages, next WHERE chat = ?1 AND sender = 'model' AND state IS NOT 'writing' AND created >= next.at AND created < coalesce((SELECT min(created) FROM messages WHERE chat = ?1 AND sender = 'person' AND created > next.at), ?3)")
  return once([...new Set(places.map((p) => p.message))].flatMap((message) => {
    const m = where.get(message) as { chat: string; created: number } | undefined
    return m ? (after.all({ 1: m.chat, 2: m.created, 3: Number.MAX_SAFE_INTEGER }) as Said[]).filter((a) => a.text).map((a) => ({ message: a.id, start: 0, length: a.text.length })) : []
  }))
}

/** Deletes what Fenir's own memory has. */
function drop(db: Db, forget: string, memories: Full[]): void {
  const gone = JSON.stringify(memories.map((m) => m.id))
  db.prepare("DELETE FROM memories WHERE id IN (SELECT value FROM json_each(?))").run(gone)
  db.prepare("UPDATE forgotten SET forget = ? WHERE id IN (SELECT value FROM json_each(?))").run(forget, gone)
}

/** All that a reminder or a scheduled task says in words. */
const toldBy = (s: { words?: string; job?: { title: string; act: string | null; check?: { command: string } } | null } | null | undefined): string[] => [s?.words, s?.job?.title, s?.job?.act, s?.job?.check?.command].filter((x) => !!x) as string[]

/**
 * Hides it in all that was said, whichever memory has it, and deletes it from Fenir's own. In the caller's transaction.
 * `asked`: the chat it was asked for in. `keep`: places that aren't about it. `ask`: the card that the person agreed to. Undefined if there is nothing to forget.
 */
export function forget(db: Db, named: Named, o: { at: number; asked?: string | undefined; keep?: Place[] | undefined; ask?: string | undefined }): Forgotten | undefined {
  const { bot, elsewhere = [] } = named, { memories, facts, sources, others } = lookFor(db, named), kept = new Set(o.keep?.map(key))
  if (!memories.length && !elsewhere.length && !sources.length && !facts.some((f) => f.length)) return undefined // nobody said what
  const lines = could<{ message: string; nr: number; text: string }>(db, `SELECT g.message, g.nr, g.text FROM given g JOIN messages m ON m.id = g.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")}`, "g.text", facts, bot), says = about(db, facts, lines.map((l) => l.text), Infinity)
  type Used = { message: string; chat: string; created: number; text: string; part?: number; input?: string; result?: string }
  const used = could<Used>(db, `SELECT m.id AS message, m.chat, m.created, p.nr AS part, p.text, coalesce(p.input, '') AS input, coalesce(p.result, '') AS result FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")} AND NOT (m.state = 'writing' AND p.result IS NULL)`, "(p.text || char(10) || coalesce(p.input, '') || char(10) || coalesce(p.result, ''))", facts, bot)
  // Nor does what a model showed of its thinking, or what stands in place of the older steps of an answer.
  used.push(...could<Used>(db, `SELECT m.id AS message, m.chat, m.created, t.text FROM thoughts t JOIN messages m ON m.id = t.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")}`, "t.text", facts, bot), ...could<Used>(db, `SELECT m.id AS message, m.chat, m.created, x.text FROM shorter x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")}`, "x.text", facts, bot))
  const holds = used.map(() => false), marked = (of: (u: Used) => string[], enough?: Enough): Used[] => {
    const each = used.flatMap((u, i) => of(u).flatMap((text) => (text ? [{ i, text }] : []))), has = saidIn(db, facts, each.map((x) => x.text), enough)
    return each.flatMap(({ i }, n) => { if (!has[n]) return []; holds[i] = true; return [used[i]!] })
  }
  marked((u) => [u.text])
  // What it was asked and what it gave can say it together.
  const ofTool = (u: Used) => { const input = toldIn(u.input ?? ""), result = u.result ?? ""; return input.length + result.length < short ? [`${input}\n${result}`] : [input, result] }, clear = marked(ofTool, half), enough = unlessOrdinary(db, bot, clear.map((u) => ({ message: u.message, part: u.part! })))
  marked(ofTool, enough)
  // What went along of a file that says it. The file can still be read, by who asks for it.
  const told = could<{ message: string; nr: number; name: string; long: string; text: string }>(db, `SELECT x.message, x.nr, x.name, l.id AS long, x.told AS text FROM message_files x JOIN messages m ON m.id = x.message JOIN chats c ON c.id = m.chat JOIN long l ON l.id = (SELECT id FROM long WHERE file = x.file AND bot IN ${botsOf} ORDER BY bot <> c.bot LIMIT 1) WHERE ${ofBot("c")}`, "x.told", facts, bot), tellsIt = new Set(placesIn(db, facts, told.map((x, i) => ({ id: String(i), text: x.text }))).map((p) => Number(p.message)))
  // The message that asked for it can name it in fewer words.
  const last = o.asked === undefined ? [] : placesIn(db, facts, db.prepare("SELECT id, text FROM messages WHERE chat = ?1 AND sender = 'person' AND created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND state <> 'writing'), -1)").all({ 1: o.asked }) as { id: string; text: string }[], 1)
  // A task has a title beside what it is to do, which goes with it.
  const titled = could<{ message: string; title: string; text: string }>(db, `SELECT m.id AS message, c.title, m.text FROM chats c JOIN messages m ON m.chat = c.id AND m.sender = 'fenir' AND m.card ->> 'kind' = 'goal' WHERE ${ofBot("c")} AND c.kind = 'task'`, "c.title", facts, bot), inTitle = about(db, facts, titled.map((x) => x.title)), titles = titled.filter((_, i) => inTitle[i]).map(({ message, text }) => ({ message, start: 0, length: text.length }))
  // A reminder still comes, since the person asked for that. No model gets what it says.
  const reminders = could<{ id: string; words: string; job: string | null; was: string | null; wants: string | null; agreed: string | null }>(db, "SELECT id, words, job, was, wants, agreed FROM schedules s WHERE s.bot = ?", "(s.words || coalesce(s.was, '') || coalesce(s.wants, '') || coalesce(s.agreed, '') || coalesce(s.job, ''))", facts, bot)
  const reminded = reminders.filter((r) => about(db, facts, [{ words: r.words, job: r.job && JSON.parse(r.job) }, r.was && JSON.parse(r.was), r.agreed && JSON.parse(r.agreed), r.wants && JSON.parse(r.wants).set].flatMap(toldBy)).includes(true)).map((r) => r.id) // also what it said before, or would say
  const came = db.prepare("SELECT m.id AS message, m.text FROM comings c JOIN messages m ON m.id = c.message WHERE c.schedule IN (SELECT value FROM json_each(?))").all(JSON.stringify(reminded)).map((m) => ({ message: m.message as string, start: 0, length: (m.text as string).length }))
  // What it was to do with a result stays with that result, also after its schedule was changed. So does the command that found something.
  const results = could<{ message: string; act: string; text: string }>(db, "SELECT m.id AS message, coalesce(m.card ->> 'act', m.card ->> 'command') AS act, m.text FROM messages m JOIN chats c ON c.id = m.chat WHERE c.bot = ? AND m.sender = 'fenir' AND m.card ->> 'kind' IN ('result', 'found')", "coalesce(m.card ->> 'act', m.card ->> 'command')", facts, bot), inAct = about(db, facts, results.map((r) => r.act)), acts = results.filter((_, i) => inAct[i]).map(({ message, text }) => ({ message, start: 0, length: text.length }))
  // What the bot means to come back to can say it in its own words.
  const follows = followsIn(db, bot, (texts) => about(db, facts, texts))
  // Nobody knows yet what these will say.
  const writing = db.prepare(`SELECT m.id, m.chat ${inBot} AND m.state = 'writing'`).all(bot) as { id: string; chat: string }[]
  const skills = forgetIn(db, bot, facts), saves = forgetCards(db, bot, facts)
  if (![skills, saves, memories, elsewhere, sources, others, last, titles, acts, reminded, follows.whole, follows.notes, writing.filter((m) => m.chat !== o.asked)].some((x) => x.length) && !says.includes(true) && !holds.includes(true) && !tellsIt.size) return undefined
  const id = randomUUID(), gone = JSON.stringify([...memories, ...elsewhere].map((m) => m.id)), places = [...sources, ...others.filter((p) => !kept.has(key(p))), ...last, ...titles, ...acts, ...came, ...writing.map((m) => ({ message: m.id, start: 0, length: whole }))]

  // From the first message on that has it or was given it, an answer can have it in thoughts that nobody sees. What its tools gave goes only where it is about it.
  const first = new Map<string, number>(), since = (m: { chat: string; created: number }) => { if (m.created < (first.get(m.chat) ?? Infinity)) first.set(m.chat, m.created) }
  const where = db.prepare("SELECT chat, created FROM messages WHERE id = ?"), hiding = once(places), hidden = JSON.stringify([...new Set(hiding.map((p) => p.message))])
  for (const m of JSON.parse(hidden) as string[]) since(where.get(m) as { chat: string; created: number })
  db.prepare("INSERT INTO forgets (id, bot, at) VALUES (?, ?, ?)").run(id, bot, o.at)
  hide(db, id, hiding)
  const taken = hiddenFollows(db, bot, id, follows)
  const given = [
    ...db.prepare("SELECT message, nr FROM given WHERE memory IN (SELECT value FROM json_each(?1)) OR passage IN (SELECT value FROM json_each(?2))").all(gone, hidden) as { message: string; nr: number }[],
    ...lines.filter((_, i) => says[i]),
  ]
  for (const [i, x] of told.entries()) if (tellsIt.has(i)) { since(where.get(x.message) as { chat: string; created: number }); db.prepare("UPDATE message_files SET told = ?, went = NULL, whole = NULL WHERE message = ? AND nr = ?").run(emptied(x.name, x.long), x.message, x.nr) }
  for (const answer of hiding.filter((p) => p.length !== whole)) for (const m of hidePictures(db, id, answer.message, (chat, created) => given.some((g) => { const w = where.get(g.message) as { chat: string; created: number }; return w.chat === chat && w.created < created }))) since(m)
  for (const g of given) { since(where.get(g.message) as { chat: string; created: number }); db.prepare("DELETE FROM given WHERE message = ? AND nr = ?").run(g.message, g.nr) }
  for (const [i, is] of holds.entries()) if (is) since(used[i]!)
  // An answer's own words can be ordinary ones too. Then what its tools gave isn't about this because of them. An answer to what said it is.
  const textOf = db.prepare("SELECT text FROM messages WHERE id = ?"), inOthers = new Set(others.map(key)), some = hiding.filter((p) => inOthers.has(key(p))), sure = saidIn(db, facts, some.map((p) => (textOf.get(p.message)!.text as string).slice(p.start, p.start + p.length)), enough), replies = new Set(answersTo(db, [...sources, ...some.filter((_, i) => sure[i])]).map((p) => p.message)), ordinary = new Set(some.filter((p, i) => !sure[i] && !replies.has(p.message)).map(key))
  const gotIt = answeredWith(db, given.map((g) => g.message)) // they can have used it in other words
  const answersWith = new Set([...hiding.filter((p) => !ordinary.has(key(p))).map((p) => p.message), ...gotIt]), parts = used.filter((u, i) => holds[i] && u.part !== undefined) as { message: string; part: number }[]
  // What a search gave names it by its code, whatever it says, in any chat.
  const codes = new Set([...[...memories, ...elsewhere].map((m) => codeOf("m", m.id)), ...[...hiding, ...parts].map((p) => codeOf("p", p.message))])
  for (const p of db.prepare("SELECT p.message, p.nr, p.result, m.chat, m.created FROM parts p JOIN messages m ON m.id = p.message JOIN chats c ON c.id = m.chat WHERE c.bot = ? AND p.name IN ('search_memory', 'remember') AND p.result IS NOT NULL").all(bot) as { message: string; nr: number; result: string; chat: string; created: number }[]) {
    if (p.result.match(/\b[mp]-[A-Za-z0-9-]{1,8}/g)?.some((c) => codes.has(c))) { since(p); parts.push({ message: p.message, part: p.nr }) }
  }
  for (const [chat, created] of first) dropThoughts(db, chat, created, { messages: answersWith, parts })

  // What the person agreed to is in their own text, which only they change. The card that asked them goes.
  const asked = could<Suggestion>(db, "SELECT * FROM suggestions s WHERE s.bot = ?", "(s.line || char(10) || coalesce(s.replaces, ''))", facts, bot), of = about(db, facts, asked.map((x) => `${x.line}\n${x.replaces ?? ""}`))
  const suggestions = [...new Map(asked.filter((_, i) => of[i]).map((x) => [x.id, x])).values()]
  for (const x of suggestions) db.prepare("DELETE FROM suggestions WHERE id = ?").run(x.id)

  // What the bot wanted to save or forget goes too if it names this. It couldn't be done any more anyway.
  if (o.ask !== undefined) forgotten(db, o.ask, o.at)
  const wanted = asksOf(db, bot), tells = about(db, facts, wanted.map((w) => [w.text ?? "", w.applies ?? "", ...(w.elsewhere ?? [])].join("\n"))), touched = new Set([...JSON.parse(gone), ...JSON.parse(hidden)] as string[])
  const cards = wanted.filter((w, i) => tells[i] || [...w.memories ?? [], ...w.messages ?? []].some((x) => touched.has(x))).map((w) => w.id)
  for (const card of cards) db.prepare("DELETE FROM asks WHERE id = ?").run(card)

  // A page or a search that has it goes whole. The person's files stay, and only they change those.
  // So does what the person sees of it.
  const onWeb = db.prepare(`SELECT w.nr, w.message, w.kind, w.long, coalesce(w.text, '') || char(10) || coalesce(w.address, '') AS text FROM web w JOIN messages m ON m.id = w.message JOIN chats c ON c.id = m.chat WHERE ${ofBot("c")}`).all(bot) as { nr: number; message: string; kind: string; long: string | null; text: string }[], tellsWeb = saidIn(db, facts, onWeb.map((w) => w.text))
  const goes = new Set([...longWith(db, facts, bot, false).map((p) => p.id), ...onWeb.flatMap((w, i) => (tellsWeb[i] ? w.long ?? [] : []))]), webGoes = onWeb.filter((w, i) => tellsWeb[i] || (w.long !== null && goes.has(w.long)))
  for (const page of goes) db.prepare("DELETE FROM long WHERE id = ?").run(page)

  for (const w of webGoes) db.prepare(w.kind === "search" ? "UPDATE web SET text = NULL WHERE nr = ?" : "DELETE FROM web WHERE nr = ?").run(w.nr)

  // The beginning and the end that are kept with a command itself go too. A whole output that is still on its way isn't taken any more.
  const ends = "((c.output ->> 'head') || char(10) || (c.output ->> 'tail'))", printed = could<Said>(db, `SELECT c.id, ${ends} AS text FROM commands c JOIN chats h ON h.id = c.chat WHERE c.output IS NOT NULL AND ${ofBot("h")}`, ends, facts, bot), prints = saidIn(db, facts, printed.map((p) => p.text), enough)
  for (const [i, p] of printed.entries()) if (prints[i]) db.prepare("UPDATE commands SET output = NULL, whole = iif(whole = 'shown', 'lost', whole) WHERE id = ?").run(p.id)
  const lost = db.prepare(`UPDATE commands SET whole = 'lost' WHERE whole = 'coming' AND chat IN (SELECT id FROM chats h WHERE ${ofBot("h")}) RETURNING id`).all(bot).map((c) => c.id as string)

  db.prepare("INSERT INTO schedule_forgets (schedule, forget) SELECT value, ? FROM json_each(?)").run(id, JSON.stringify(reminded))
  // And the command itself. One that waits to be sent, or could be sent again, loses it once it has ended.
  const ran = could<Said>(db, `SELECT c.id, c.command ->> 'command' AS text FROM commands c JOIN chats h ON h.id = c.chat WHERE c.command ->> 'command' IS NOT NULL AND ${ofBot("h")}`, "c.command", facts, bot), names = about(db, facts, ran.map((c) => c.text)), had = ran.filter((_, i) => names[i])
  for (const c of had) db.prepare("UPDATE commands SET goes = 1, command = iif(state = 'settled', json_set(command, '$.command', NULL), command) WHERE id = ?").run(c.id)
  // And what was asked about it, once it is answered.
  const questions = could<Said>(db, `SELECT x.id, x.value || char(10) || coalesce(x.later ->> 'command', '') AS text FROM approvals x JOIN messages m ON m.id = x.message JOIN chats h ON h.id = m.chat WHERE ${ofBot("h")}`, "(x.value || coalesce(x.later, ''))", facts, bot), asks = about(db, facts, questions.map((q) => q.text)), settled = questions.filter((_, i) => asks[i])
  for (const q of settled) { db.prepare("UPDATE approvals SET goes = 1 WHERE id = ?").run(q.id); emptyAnswered(db, q.id) }
  // And what it was always allowed that has it, also what another one was for its work.
  const always = could<Said & { bot: string }>(db, "SELECT g.rowid AS id, g.bot, g.value AS text FROM allowed g WHERE ? IN (g.bot, g.giver)", "g.value", facts, bot), allows = about(db, facts, always.map((g) => g.text))
  for (const [i, g] of always.entries()) if (allows[i]) {
    db.prepare("DELETE FROM allowed WHERE rowid = ?").run(g.id)
    db.prepare("UPDATE bots SET n = ? WHERE id = ?").run(nextN(db), g.bot) // apps show what it may do
  }
  drop(db, id, memories)
  for (const m of elsewhere) db.prepare("INSERT INTO forgotten (id, forget) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET forget = excluded.forget, undone = 0").run(m.id, id) // so that it isn't used, even if the other memory still has it
  db.prepare("UPDATE bots SET forgot = forgot + 1 WHERE id = ?").run(bot)
  showAgain(db, ...memories.map((m) => m.id), ...suggestions.map((x) => x.id as string), ...cards, ...saves, ...webGoes.map((w) => w.message), ...printed.filter((_, i) => prints[i]).map((p) => p.id), ...goes, ...lost, ...had.map((c) => c.id), ...settled.map((q) => q.id)) // apps have the text of these
  return { id, facts, memories, suggestions, elsewhere, follows: taken, skills, asked: o.asked }
}

/** The answers to these messages, also one that isn't finished. */
function answeredWith(db: Db, messages: string[]): string[] {
  const after = db.prepare(`SELECT a.id FROM messages m JOIN messages a ON a.chat = m.chat AND a.sender = 'model' AND a.created > m.created WHERE m.id = ?
    AND NOT EXISTS (SELECT 1 FROM messages p WHERE p.chat = m.chat AND p.sender = 'person' AND p.created < a.created AND p.created > (SELECT min(created) FROM messages WHERE chat = m.chat AND sender = 'model' AND created > m.created))`)
  return [...new Set(messages)].flatMap((m) => after.all(m).map((a) => a.id as string))
}

/**
 * What models thought from there on, all that tools gave in answers that are about it, and by itself what one tool gave. Without `only` nobody knows which they
 * are, so all go. So they do in a task that was given it, since all of that is about it.
 */
function dropThoughts(db: Db, chat: string, created: number, only?: { messages: Set<string>; parts: { message: string; part: number }[] }): void {
  const since = "message IN (SELECT id FROM messages WHERE chat = ? AND created >= ?)", goal = only && db.prepare("SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat WHERE m.chat = ? AND c.kind = 'task' ORDER BY m.created LIMIT 1").get(chat)?.id as string | undefined
  const all = db.prepare(`SELECT DISTINCT message FROM parts WHERE ${since}`).all(chat, created).map((p) => p.message as string), gone = !only || (goal !== undefined && only.messages.has(goal)) ? all : all.filter((m) => only.messages.has(m))
  const here = new Set(all), some = (only?.parts ?? []).filter((p) => here.has(p.message))
  // Apps show that there were steps.
  const had = new Set([...gone, ...some.map((p) => p.message), ...db.prepare(`SELECT DISTINCT message FROM thoughts WHERE ${since}`).all(chat, created).map((t) => t.message as string)])
  for (const m of had) db.prepare("UPDATE messages SET n = ? WHERE id = ?").run(nextN(db), m)
  if (had.size) touch(db, chat)
  for (const m of gone) db.prepare("DELETE FROM parts WHERE message = ?").run(m)
  for (const p of some) db.prepare("DELETE FROM parts WHERE message = ? AND nr = ?").run(p.message, p.part)
  // What a provider wants back holds thoughts too, and what a model put in short is in its own words.
  for (const kind of ["thoughts", "shorter"]) db.prepare(`DELETE FROM ${kind} WHERE ${since}`).run(chat, created)
  db.prepare(`UPDATE parts SET kept = NULL WHERE kept IS NOT NULL AND ${since}`).run(chat, created)
  db.prepare("UPDATE messages SET kept = NULL WHERE chat = ? AND created >= ? AND kept IS NOT NULL").run(chat, created)
  dropSummaries(db, chat, created)
}

/**
 * Nobody can look for it in a picture or in sound. But if an answer says it, it may be from one, so those go to no model any more:
 * the ones that the answer was about, and all before it too if nothing else in the chat had said it by then.
 * The same picture in another of the bot's chats goes with it. `given`: whether a memory of it was. Gives the messages that they came with.
 */
const shown = (x: string) => `(${x}.seen = 1 OR EXISTS (SELECT 1 FROM files WHERE id = ${x}.file AND (type LIKE 'audio/%' OR type LIKE 'video/%')))`
function hidePictures(db: Db, forget: string, answer: string, given: (chat: string, created: number) => boolean = () => false): { chat: string; created: number }[] {
  const a = db.prepare("SELECT chat, created FROM messages WHERE id = ? AND sender = 'model'").get(answer) as { chat: string; created: number } | undefined
  if (!a) return []
  const known = given(a.chat, a.created) || db.prepare("SELECT 1 FROM hidden h JOIN messages p ON p.id = h.message WHERE h.forget = ? AND p.chat = ? AND p.sender = 'person' AND p.created < ? LIMIT 1").get(forget, a.chat, a.created) !== undefined
  const all = db.prepare(`SELECT y.message, y.nr, n.chat, n.created FROM message_files y JOIN messages n ON n.id = y.message JOIN chats c ON c.id = n.chat
    WHERE ${shown("y")} AND (SELECT bot FROM forgets WHERE id = ?4) IN ${botsOf} AND y.file IN (SELECT x.file FROM messages m JOIN message_files x ON x.message = m.id WHERE m.chat = ?1 AND ${shown("x")} AND m.created < ?2
    AND (?3 = 0 OR m.created > coalesce((SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'model' AND created < (SELECT max(created) FROM messages WHERE chat = ?1 AND sender = 'person' AND created < ?2)), -1)))`).all({ 1: a.chat, 2: a.created, 3: Number(known), 4: forget }) as { message: string; nr: number; chat: string; created: number }[]
  for (const x of all) db.prepare("INSERT INTO unseen (message, nr, forget) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(x.message, x.nr, forget)
  return all
}

function hide(db: Db, forget: string, places: Place[]): void {
  const add = db.prepare("INSERT INTO hidden (message, start, length, forget) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
  for (const p of places) add.run(p.message, p.start, p.length, forget)
}

/** An answer has ended, so what it says is known. Of one whose forget the server doesn't know any more, all stays hidden. In the caller's transaction. */
export function ended(db: Db, message: string, forgets: (id: string) => Forgotten | undefined = () => undefined): void {
  for (const { forget } of db.prepare("SELECT forget FROM hidden WHERE message = ? AND length = ?").all(message, whole)) {
    const f = forgets(forget as string), m = db.prepare("SELECT id, text, chat, created FROM messages WHERE id = ?").get(message) as Said & { chat: string; created: number } | undefined
    if (!m) continue
    const bot = db.prepare("SELECT bot FROM forgets WHERE id = ?").get(forget as string)!.bot as string // one that handed this over can have forgotten it
    const pictures = () => {
      const all = hidePictures(db, forget as string, message)
      for (const { chat, created } of all) dropThoughts(db, chat, created)
      if (all.length) db.prepare("UPDATE bots SET forgot = forgot + 1 WHERE id = ?").run(bot) // for what is being written with one of them
    }
    if (!f) { pictures(); hiddenFollows(db, bot, forget as string, undefined, true); continue }
    db.prepare("DELETE FROM hidden WHERE message = ? AND forget = ?").run(message, f.id)
    // It was about this, so one word is enough. As in answersTo, all of it goes if it answers what said it, but for the reply to the request itself.
    const said = new Set(db.prepare("SELECT message FROM hidden WHERE forget = ?").all(f.id).map((r) => r.message)), answers = m.chat !== f.asked && m.text !== "" && askedBefore(db, m.chat, m.created).some((id) => said.has(id))
    const places = answers ? [{ message, start: 0, length: m.text.length }] : placesIn(db, f.facts, [m], 1)
    hide(db, f.id, places)
    if (places.length) pictures()
    if (places.length) f.follows.push(...hiddenFollows(db, bot, f.id)) // what it meant to come back to, while nobody knew what it says
    showAgain(db, f.id) // it says how many places are hidden
  }
}

/** A summary is in a model's words, and each builds on the one before. So those whose model could read this message go, also if it is behind their end, and the chat gets a new one. */
export function dropSummaries(db: Db, chat: string, created: number): void {
  if (db.prepare("DELETE FROM summaries WHERE chat = ? AND (upto >= ? OR created >= ?)").run(chat, created, created).changes) touch(db, chat)
}

/** What another memory had that comes back. What a later forget is about too stays forgotten, and comes back with that one. */
export function staysGone(db: Db, f: Forgotten, later: Forgotten[]): { back: MemoryRow[]; gone: [MemoryRow, Forgotten][] } {
  const gone = new Map<MemoryRow, Forgotten>()
  for (const l of later) for (const [i, is] of about(db, l.facts, f.elsewhere.map((m) => `${m.text}\n${m.applies ?? ""}`), Infinity).entries()) if (is && !gone.has(f.elsewhere[i]!)) gone.set(f.elsewhere[i]!, l)
  return { back: f.elsewhere.filter((m) => !gone.has(m)), gone: [...gone] }
}
/**
 * Only what this forget hid. In the caller's transaction. `later`: those since then. What one of them is about too
 * stays forgotten, and comes back with that one. Gives what to do once this is saved.
 */
export function takeBack(db: Db, bot: string, f: Forgotten, later: Forgotten[]): () => void {
  const goes = new Map<string, Forgotten>(), goesOn: [Forgotten, Suggestion][] = []
  for (const l of later) {
    const is = about(db, l.facts, f.memories.map((m) => `${m.text}\n${m.applies ?? ""}`), Infinity), of = about(db, l.facts, f.suggestions.map((x) => `${x.line}\n${x.replaces ?? ""}`))
    for (const [i, m] of f.memories.entries()) if (is[i] && !goes.has(m.id)) goes.set(m.id, l)
    for (const [i, x] of f.suggestions.entries()) if (of[i] && !goesOn.some(([, y]) => y === x)) goesOn.push([l, x])
  }
  // One that was replaced can't come back without what is in its place.
  for (let n = -1; n !== goes.size;) { n = goes.size; for (const m of f.memories) if (!goes.has(m.id) && m.replaced_by !== null && goes.has(m.replaced_by)) goes.set(m.id, goes.get(m.replaced_by)!) }
  for (const [m, l] of goes) db.prepare("UPDATE forgotten SET forget = ? WHERE id = ?").run(l.id, m)
  const memories = f.memories.filter((m) => !goes.has(m.id)), suggestions = f.suggestions.filter((x) => !goesOn.some(([, y]) => y === x))
  const back = db.prepare("SELECT m.chat, min(m.created) AS created FROM hidden h JOIN messages m ON m.id = h.message WHERE h.forget = ? GROUP BY m.chat").all(f.id) as { chat: string; created: number }[]
  for (const { chat, created } of back) dropSummaries(db, chat, created) // those made since lack it
  db.prepare("DELETE FROM hidden WHERE forget = ?").run(f.id)
  db.prepare("DELETE FROM unseen WHERE forget = ?").run(f.id)
  db.prepare("DELETE FROM schedule_forgets WHERE forget = ?").run(f.id)
  const there = db.prepare("SELECT 1 FROM chats WHERE id = ?"), free = db.prepare("SELECT 1 FROM memories WHERE nr = ?")
  const add = db.prepare("INSERT INTO memories (nr, id, bot, text, basis, chat, message, quote, created, about, applies, replaced_by, replaced, change, change_chat, joined, matters, serious, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
  for (const m of memories) {
    const from = m.chat !== null && there.get(m.chat) ? [m.chat, m.message, m.quote] : [null, null, null], changed = m.change_chat === null || there.get(m.change_chat) ? [m.change, m.change_chat] : [null, null]
    db.prepare("DELETE FROM forgotten WHERE id = ?").run(m.id)
    add.run(free.get(m.nr) ? null : m.nr, m.id, bot, m.text, m.basis, ...from as [string | null, string | null, string | null], m.created, m.about, m.applies, m.replaced_by, m.replaced, ...changed as [string | null, string | null], m.joined, m.matters, m.serious, m.source)
  }
  const goesOnWith = putBack(db, f.follows, later.map((l) => ({ id: l.id, says: (texts) => about(db, l.facts, texts) })))
  const others = staysGone(db, f, later)
  for (const m of others.back) db.prepare("DELETE FROM forgotten WHERE id = ? AND forget = ?").run(m.id, f.id)
  for (const [m, l] of others.gone) db.prepare("UPDATE forgotten SET forget = ? WHERE id = ?").run(l.id, m.id)
  for (const x of suggestions) if (there.get(x.chat)) db.prepare("INSERT INTO suggestions (id, bot, chat, field, line, replaces, answer) VALUES (?, ?, ?, ?, ?, ?, ?)").run(x.id, x.bot, x.chat, x.field, x.line, x.replaces, x.answer)
  restore(db, f.skills)
  for (const l of later) l.skills.push(...forgetIn(db, bot, l.facts)) // it comes back with that one
  db.prepare("UPDATE forgets SET undone = 1 WHERE id = ?").run(f.id)
  notAlike(db, bot)
  showAgain(db, f.id, ...f.memories.map((m) => m.id), ...f.suggestions.map((x) => x.id as string))
  db.prepare("UPDATE bots SET forgot = forgot + 1 WHERE id = ?").run(bot)
  return () => {
    for (const m of f.memories) goes.get(m.id)?.memories.push(m)
    for (const [l, x] of goesOn) l.suggestions.push(x)
    for (const [m, l] of others.gone) l.elsewhere.push(m)
    for (const [i, x] of goesOnWith) later[i]!.follows.push(x)
  }
}

/** How many places a forget hides. */
export const countOf = (db: Db, forget: string): number => Number(db.prepare("SELECT count(*) AS n FROM hidden WHERE forget = ?").get(forget)!.n)
