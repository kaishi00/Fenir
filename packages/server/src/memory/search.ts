// Looks through a bot's old messages. With years of them that takes a moment, so
// it happens in a thread of its own, worker.ts.
import type { Db } from "../storage.ts"
import { openThreads } from "../threads.ts"
import { looksFor, wordsOf } from "./words.ts"

/** `part` and `used`: what a tool gave in that answer, and which one with what. */
export type Passage = { chat: string; message: string; from: "person" | "model"; created: number; day?: string | null; text: string; part?: number; used?: string }
/** `here`: the chat it is for, and from when on its messages are sent anyway. */
export type Here = { chat: string; start: number }
export type Asked = { bot: string; words: string[]; here?: Here | undefined }

/** The best of each of the best chats, then the best of all that are left, and the newest of those that fit well, since a later one can have changed the others. */
const mostChats = 5, mostBest = 6, mostNewest = 2, longest = 420
/** How much the best messages of a chat count for it, the best first. Tried with scripts/stage3/words.ts. */
const counts = [1, 0.7, 0.5, 0.3]
/** What has at least such a part of the score of the best one fits well, however many say what was true before. */
const fitsWell = 0.5
/** What a tool gave counts a little less than what was said about it. */
const ofTools = 0.9

/** Only what is in an index, since that holds what a model may read. The bot is given by the server. */
const where = "JOIN messages m ON m.id = i.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?2 AND c.kind <> 'task' AND m.sender <> 'fenir' "
const sent = "m.chat = ?3 AND m.created >= ?4"
const indexes = [
  { index: "message_words", from: `message_words w JOIN indexed i ON i.nr = w.rowid ${where} AND NOT (${sent})` },
  // The older steps of a long answer are sent in short, so what those gave isn't there any more.
  { index: "result_words", from: `result_words w JOIN result_places i ON i.nr = w.rowid ${where} AND NOT (${sent} AND i.part > coalesce((SELECT upto FROM shorter WHERE message = m.id), 0))` },
]
type Score = { nr: number; chat: string; message: string; created: number; score: number; tool: boolean }

/** The best passages, the most important first. */
export function passagesOf(db: Db, bot: string, words: string[], here: Here = { chat: "", start: 0 }): Passage[] {
  const shown = new Map<Score, () => Passage>(), sets = indexes.map(({ index, from }, tool) => scored(db, index, from, { 2: bot, 3: here.chat, 4: here.start }, words, tool === 1))
  const [said = 0, gave = 0] = sets.map((s) => Math.max(0, ...s.all.map((x) => x.score)))
  // The two indexes count words each for itself, so the best of one is as good as the best of the other.
  if (said && gave) for (const x of sets[1]!.all) x.score *= (ofTools * said) / gave
  for (const s of sets) for (const x of s.all) shown.set(x, () => s.show(x))
  const all = [...shown.keys()].sort((a, b) => b.score - a.score), chats = [...Map.groupBy(all, (s) => s.chat).values()].map((of) => ({ of, score: counts.reduce((n, count, i) => n + count * (of[i]?.score ?? 0), 0) })).sort((a, b) => b.score - a.score)
  const some = new Set(chats.slice(0, mostChats).map(({ of }) => of[0]!)), newer = all.filter((s) => s.score >= fitsWell * all[0]!.score).sort((a, b) => b.created - a.created), times = new Map<string, number>()
  const count = (s: Score) => { if (s.tool) times.set(s.message, (times.get(s.message) ?? 0) + 1) }
  for (const s of some) count(s)
  const add = (s: Score) => { if (!some.has(s) && !(s.tool && times.get(s.message)! >= 2)) { some.add(s); count(s) } } // one long output has many pieces
  for (const s of all) { if (some.size >= mostBest) break; add(s) }
  const before = some.size
  for (const s of newer) { if (some.size >= before + mostNewest) break; add(s) }
  // If not all fit, the best one and the newest are there.
  const rest = [...some], newest = newer.filter((s) => some.has(s)).slice(0, mostNewest)
  return [...new Set([...rest.slice(0, 1), ...newest, ...rest])].map((s) => shown.get(s)!())
}

/** What one index has of the words, and how a passage of it is shown. */
function scored(db: Db, index: string, from: string, whose: Record<number, string | number>, words: string[], tool: boolean) {
  const any = db.prepare(`SELECT 1 FROM ${from} AND ${index} MATCH ?1 LIMIT 1`), matches: string[] = [], inside: { word: string; like: string[] }[] = []
  for (const word of words) for (const look of looksFor(word)) {
    if ("inside" in look) inside.push({ word, like: look.inside })
    else if (any.get({ 1: look.match, ...whose })) { matches.push(look.match); break }
  }
  const scores = new Map<number, Score>()
  const put = (r: Record<string, unknown>, score: number) => scores.set(r.nr as number, { nr: r.nr as number, chat: r.chat as string, message: r.message as string, created: r.created as number, tool, score: score + (scores.get(r.nr as number)?.score ?? 0) })
  if (matches.length) for (const r of db.prepare(`SELECT i.nr, m.chat, m.id AS message, m.created, bm25(${index}) AS score FROM ${from} AND ${index} MATCH ?1 ORDER BY score LIMIT 2000`).all({ 1: matches.join(" OR "), ...whose })) put(r, -Number(r.score))
  // These aren't words of the index, so all of the bot's texts there are read once.
  if (inside.length) {
    const likes = inside.flatMap((x) => x.like), given = Object.fromEntries(likes.map((x, i) => [i + 5, x]))
    const has = inside.map((x) => `(${x.like.map((l) => `w.text LIKE ?${likes.indexOf(l) + 5}`).join(" OR ")})`)
    for (const r of db.prepare(`SELECT i.nr, m.chat, m.id AS message, m.created, ${has.join(" + ")} AS words FROM ${from} AND (${has.join(" OR ")}) ORDER BY words DESC, m.created DESC LIMIT 200`).all({ ...whose, ...given })) put(r, 5 * Number(r.words))
  }
  const get = db.prepare(`SELECT m.id AS message, m.chat, m.sender AS "from", m.created, (SELECT day FROM messages WHERE chat = m.chat AND created <= m.created AND day IS NOT NULL ORDER BY created DESC LIMIT 1) AS day, w.text${tool ? ", i.part" : ""} FROM ${tool ? "result_places" : "indexed"} i JOIN messages m ON m.id = i.message JOIN ${index} w ON w.rowid = i.nr WHERE i.nr = ?`)
  const places = matchesIn(db, index, matches)
  const show = ({ nr }: Score): Passage => {
    const p = get.get(nr) as Passage, head = tool ? p.text.indexOf("\n") + 1 : 0, text = p.text.slice(head)
    const at = text.length <= longest ? [] : [...places(nr, p.text), ...insideOf(p.text, inside.map((x) => x.word))].flatMap((x) => (x.at >= head ? [{ ...x, at: x.at - head }] : []))
    return { ...p, text: text.length <= longest ? text : around(text, at, longest), ...(tool ? { used: p.text.slice(0, head - 1) } : {}) }
  }
  return { all: [...scores.values()], show }
}

/** Where an index has a match in one of its texts, which can be another form of the word. */
export function matchesIn(db: Db, index: string, matches: string[]): (nr: number, text: string) => Place[] {
  const marked = db.prepare(`SELECT highlight(${index}, 0, ?3, '') AS text FROM ${index} WHERE ${index} MATCH ?1 AND rowid = ?2`)
  return (nr, text) => {
    let mark = "\u0001"
    for (let i = 0; text.includes(mark); i++) mark = `\u0001${i}\u0002`
    return matches.flatMap((w) => {
      let at = 0
      const parts = String(marked.get({ 1: w, 2: nr, 3: mark })?.text ?? "").split(mark).slice(0, -1)
      return parts.map((part) => ({ at: at += part.length, w })).slice(0, 50)
    })
  }
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

export type Place = { at: number; w: string }
/** Where words are inside others. Without accents and capitals. `places`: where each of these letters is in the text. */
export function insideOf(text: string, words: string[]): Place[] {
  if (!words.length) return []
  let low = "", from = 0
  const places: number[] = []
  for (const letter of text) {
    const as = plain(letter)
    low += as
    for (let i = 0; i < as.length; i++) places.push(from)
    from += letter.length
  }
  return words.flatMap((w) => {
    const found: Place[] = [], part = plain(w)
    for (let i = low.indexOf(part); i >= 0 && found.length < 50; i = low.indexOf(part, i + 1)) found.push({ at: places[i]!, w })
    return found
  })
}
/** What a text says about a question, in at most so many letters. */
export const excerpt = (text: string, question: string, longest: number): string => (text.length <= longest ? text : around(text, insideOf(text, wordsOf(question)), longest))

/** The part of a long message that has the most of the words. */
export function around(text: string, at: Place[], longest: number): string {
  let start = 0, most = 0
  for (const { at: from } of at) {
    const n = new Set(at.filter((x) => x.at >= from && x.at < from + longest - 100).map((x) => x.w)).size
    if (n > most) { most = n; start = Math.max(0, from - 80) }
  }
  start = Math.min(start, text.length - longest)
  const cut = text.slice(start, start + longest).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "")
  return `${start ? "…" : ""}${cut}${start + longest < text.length ? "…" : ""}`
}

/** Each person's database has a thread of its own, see threads.ts. */
export function openSearch(rest?: number) {
  const threads = openThreads<Asked, Passage[]>(new URL("./worker.ts", import.meta.url), rest)
  return { passages: (file: string, bot: string, words: string[], here?: Here): Promise<Passage[]> => threads.ask(file, { bot, words, here }), close: threads.close }
}
