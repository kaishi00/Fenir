// Which of a few texts share the most with a question. A word that fewer of
// them have says more.
import type { Source } from "@fenir/protocol"
import type { Db } from "../storage.ts"
import { near, together } from "./near.ts"
import { savedSource } from "./source.ts"
import { looksFor, wordsOf, type Look } from "./words.ts"

export type MemoryRow = {
  id: string; text: string; basis: "said" | "noticed"; chat: string | null; message: string | null; quote: string | null
  created: number; about: number | null; applies: string | null; source?: Source
}
export const columns = "id, text, basis, chat, message, quote, created, about, applies, source"
export type Kept = Omit<MemoryRow, "source"> & { nr: number; source: string | null }
export const rowOf = ({ nr: _, source, ...m }: Kept): MemoryRow => ({ ...m, ...(source === null ? {} : { source: savedSource(source) }) })

/** The numbers of those that have to do with a text, the best first. `all`: how many there are. `having`: which of them have a word. */
export function best(text: string, all: number, having: (look: Look) => number[]): number[] {
  if (!all) return []
  const counted = new Set<string>(), seen = new Map<number, { score: number; words: number; rare: boolean }>()
  for (const word of wordsOf(text)) {
    let rows: number[] = []
    for (const look of looksFor(word)) if ((rows = [...new Set(having(look))]).length) break
    const says = Math.log(1 + (all - rows.length + 0.5) / (rows.length + 0.5)), rare = rows.length <= Math.max(5, all / 10)
    // "like" and "likes" are one word to the index, so they don't count as two.
    const same = rows.join()
    if (!rare && counted.has(same)) continue
    counted.add(same)
    for (const nr of rows) {
      const s = seen.get(nr) ?? { score: 0, words: 0, rare: false }
      seen.set(nr, { score: s.score + says, words: s.words + 1, rare: s.rare || rare })
    }
  }
  // One common word in both is no sign that they are about the same thing.
  return [...seen].filter(([, s]) => s.rare || s.words > 1).sort(([a, x], [b, y]) => y.score - x.score || b - a).map(([nr]) => nr)
}

/** What a bot has in use that shares words with a text, or with its `vector` that means much the same, the best first. `most`: how many by meaning. Counted in this bot's memory alone. */
export function ranked(db: Db, bot: string, text: string, vector?: Float32Array, most?: number): MemoryRow[] {
  const all = Number(db.prepare("SELECT count(*) AS n FROM memories WHERE bot = ? AND replaced_by IS NULL").get(bot)!.n)
  const matching = db.prepare("SELECT m.nr FROM memory_words w JOIN memories m ON m.nr = w.rowid WHERE memory_words MATCH ? AND m.bot = ? AND m.replaced_by IS NULL")
  const holding = db.prepare("SELECT nr FROM memories WHERE text LIKE ? AND bot = ? AND replaced_by IS NULL")
  const get = db.prepare(`SELECT nr, ${columns} FROM memories WHERE nr = ?`)
  const words = best(text, all, (look) => ("match" in look ? matching.all(look.match, bot) : look.inside.flatMap((like) => holding.all(like, bot))).map((r) => r.nr as number))
  return (vector ? together(words, near(db, bot, vector, most)) : words).slice(0, 100).map((nr) => rowOf(get.get(nr) as Kept))
}
