// Looks through a bot's old messages. With years of them that takes a moment, so
// it happens in a thread of its own, worker.ts.
import { Worker } from "node:worker_threads"
import type { Db } from "../storage.ts"
import { looksFor, wordsOf } from "./words.ts"

export type Passage = { chat: string; message: string; from: "person" | "model"; created: number; day?: string | null; text: string }
export type Asked = { nr: number; file: string; bot: string; words: string[] }
export type Answered = { nr: number; passages: Passage[] } | { nr: number; failed: string }

const mostChats = 5, eachChat = 2, longest = 600
/** After this long without a search, a thread ends. */
const restMs = 60_000
/** How much the best messages of a chat count for it, the best first. Tried with scripts/stage3/words.ts. */
const counts = [1, 0.7, 0.5, 0.3]

/** Only what is in the index, since that holds what a model may read. The bot is given by the server. */
const from = "message_words w JOIN indexed i ON i.nr = w.rowid JOIN messages m ON m.id = i.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?2"

/** The best passages, of a few chats. */
export function passagesOf(db: Db, bot: string, words: string[]): Passage[] {
  const any = db.prepare(`SELECT 1 FROM ${from} AND message_words MATCH ?1 LIMIT 1`), matches: string[] = [], inside: { word: string; like: string[] }[] = []
  for (const word of words) for (const look of looksFor(word)) {
    if ("inside" in look) inside.push({ word, like: look.inside })
    else if (any.get({ 1: look.match, 2: bot })) { matches.push(look.match); break }
  }
  const scores = new Map<number, { chat: string; score: number }>()
  const put = (r: Record<string, unknown>, score: number) => scores.set(r.nr as number, { chat: r.chat as string, score: score + (scores.get(r.nr as number)?.score ?? 0) })
  if (matches.length) for (const r of db.prepare(`SELECT i.nr, m.chat, bm25(message_words) AS score FROM ${from} AND message_words MATCH ?1 ORDER BY score LIMIT 200`).all({ 1: matches.join(" OR "), 2: bot })) put(r, -Number(r.score))
  // These aren't words of the index, so all of the bot's texts there are read once.
  if (inside.length) {
    const likes = inside.flatMap((x) => x.like), given = Object.fromEntries(likes.map((x, i) => [i + 3, x]))
    const has = inside.map((x) => `(${x.like.map((l) => `w.text LIKE ?${likes.indexOf(l) + 3}`).join(" OR ")})`)
    for (const r of db.prepare(`SELECT i.nr, m.chat, ${has.join(" + ")} AS words FROM ${from} AND (${has.join(" OR ")}) ORDER BY words DESC, m.created DESC LIMIT 200`).all({ 2: bot, ...given })) put(r, 5 * Number(r.words))
  }
  const chats = Map.groupBy([...scores].sort(([, a], [, b]) => b.score - a.score), ([, s]) => s.chat)
  const best = [...chats.values()].map((all) => ({ all, score: counts.reduce((n, count, i) => n + count * (all[i]?.[1].score ?? 0), 0) })).sort((a, b) => b.score - a.score).slice(0, mostChats)
  const get = db.prepare("SELECT m.id AS message, m.chat, m.sender AS \"from\", m.created, (SELECT day FROM messages WHERE chat = m.chat AND created <= m.created AND day IS NOT NULL ORDER BY created DESC LIMIT 1) AS day, w.text FROM indexed i JOIN messages m ON m.id = i.message JOIN message_words w ON w.rowid = i.nr WHERE i.nr = ?")
  const marked = db.prepare("SELECT highlight(message_words, 0, ?3, '') AS text FROM message_words WHERE message_words MATCH ?1 AND rowid = ?2")
  /** Where the index has a match, which can be another form of the word. */
  function places(nr: number, text: string): Place[] {
    let mark = "\u0001"
    for (let i = 0; text.includes(mark); i++) mark = `\u0001${i}\u0002`
    return matches.flatMap((w) => {
      let at = 0
      const parts = String(marked.get({ 1: w, 2: nr, 3: mark })?.text ?? "").split(mark).slice(0, -1)
      return parts.map((part) => ({ at: at += part.length, w })).slice(0, 50)
    })
  }
  return best.flatMap(({ all }) => all.slice(0, eachChat)).map(([nr]) => { const p = get.get(nr) as Passage; return { ...p, text: p.text.length <= longest ? p.text : around(p.text, [...places(nr, p.text), ...insideOf(p.text, inside.map((x) => x.word))], longest) } })
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

type Place = { at: number; w: string }
/** Where words are inside others. Without accents and capitals. `places`: where each of these letters is in the text. */
function insideOf(text: string, words: string[]): Place[] {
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
function around(text: string, at: Place[], longest: number): string {
  let start = 0, most = 0
  for (const { at: from } of at) {
    const n = new Set(at.filter((x) => x.at >= from && x.at < from + longest - 100).map((x) => x.w)).size
    if (n > most) { most = n; start = Math.max(0, from - 80) }
  }
  start = Math.min(start, text.length - longest)
  const cut = text.slice(start, start + longest).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, "")
  return `${start ? "…" : ""}${cut}${start + longest < text.length ? "…" : ""}`
}

/** A thread that looks through one database. It starts with the first search, and again if it broke. */
function thread(restMs: number) {
  const waiting = new Map<number, PromiseWithResolvers<Passage[]>>()
  let worker: Worker | undefined, last = 0, resting: NodeJS.Timeout | undefined, ending: Promise<unknown> | undefined

  function start(): Worker {
    const w = new Worker(new URL("./worker.ts", import.meta.url))
    const over = (why: Error) => {
      if (worker !== w) return
      worker = undefined
      clearTimeout(resting)
      for (const p of waiting.values()) p.reject(why)
      waiting.clear()
    }
    w.on("message", (a: Answered) => {
      const p = waiting.get(a.nr)
      waiting.delete(a.nr)
      if (!waiting.size) {
        w.unref() // so that it doesn't keep a program from ending
        resting = setTimeout(() => {
          worker = undefined // a search that comes before it has ended starts another
          ending = w.terminate()
        }, restMs).unref()
      }
      if ("failed" in a) p?.reject(new Error(`A search failed: ${a.failed}`))
      else p?.resolve(a.passages)
    })
    w.on("error", over)
    w.on("exit", () => over(new Error("The search ended early")))
    return w
  }
  return {
    ask(asked: Omit<Asked, "nr">): Promise<Passage[]> {
      const p = Promise.withResolvers<Passage[]>(), nr = ++last
      clearTimeout(resting)
      worker ??= start()
      worker.ref()
      waiting.set(nr, p)
      worker.postMessage({ nr, ...asked } satisfies Asked)
      return p.promise
    },
    end: async (): Promise<void> => { await Promise.all([ending, worker?.terminate()]) },
  }
}

/** The way there from the server. Each person's database has a thread of its own, so that nobody waits for another's search. */
export function openSearch(rest = restMs) {
  const threads = new Map<string, ReturnType<typeof thread>>()
  return {
    passages(file: string, bot: string, words: string[]): Promise<Passage[]> {
      const t = threads.get(file) ?? thread(rest)
      threads.set(file, t)
      return t.ask({ file, bot, words })
    },
    async close(): Promise<void> { await Promise.all(Array.from(threads.values(), (t) => t.end())) },
  }
}
