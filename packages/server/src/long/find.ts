// Finds the pieces of one long text that say the most about some words. The
// index for it is made anew each time, in a thread of its own, and only in
// memory. Kept on disk, its words would take 28 ms for each piece to delete for
// good, 15 seconds for a million tokens. Made anew, that much takes half a
// second, and a usual page a few milliseconds.
import { best } from "../memory/rank.ts"
import { around, insideOf, matchesIn } from "../memory/search.ts"
import { looksFor, wordsOf } from "../memory/words.ts"
import { openEmpty, type Db } from "../storage.ts"
import { fits } from "./pieces.ts"

/** `bytes`: how much all that is found may take. */
export type Asked = { long: string; words: string; bytes: number; /** Only on these. */ pages?: number[] }
export type Found = { at: number; heading: string | null; page: number | null; text: string }
/** How many pieces it takes something from, and what is said around each, in bytes. */
const mostPieces = 5, aroundEach = 250, leastOfEach = 400

export function find(db: Db, { long, words, bytes, pages }: Asked): Found[] {
  const index = openEmpty()
  try {
    index.exec("CREATE VIRTUAL TABLE words USING fts5(text, tokenize='porter unicode61 remove_diacritics 2')")
    const pieces = db.prepare("SELECT at, heading, page, text FROM pieces WHERE long = ?1 AND (?2 IS NULL OR page IN (SELECT value FROM json_each(?2))) ORDER BY at").all({ 1: long, 2: pages ? JSON.stringify(pages) : null }) as Found[], by = new Map(pieces.map((p) => [p.at, p])), put = index.prepare("INSERT INTO words (rowid, text) VALUES (?, ?)")
    index.exec("BEGIN")
    for (const p of pieces) put.run(p.at, p.text)
    index.exec("COMMIT")
    const matching = index.prepare("SELECT rowid AS nr FROM words WHERE words MATCH ?"), holding = index.prepare("SELECT rowid AS nr FROM words WHERE text LIKE ?"), matches: string[] = [], inside: string[] = []
    const of = wordsOf(words), asked = of.length ? of : words.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [] // someone can look for "who"
    const having = new Map<string, number[]>()
    for (const word of asked) for (const look of looksFor(word)) {
      const rows = ("match" in look ? matching.all(look.match) : look.inside.flatMap((like) => holding.all(like))).map((r) => r.nr as number)
      if (!rows.length) continue
      having.set(JSON.stringify(look), rows)
      if ("match" in look) matches.push(look.match)
      else inside.push(word)
      break
    }
    let found = best(words, pieces.length, (look) => having.get(JSON.stringify(look)) ?? [])
    // A word that is all over the text says little about where to look, but it is there.
    if (!found.length) found = [...new Set([...having.values()].flat())]
    const some = found.slice(0, Math.min(mostPieces, Math.max(1, Math.floor(bytes / (aroundEach + leastOfEach))))), each = Math.floor(bytes / some.length) - aroundEach, places = matchesIn(index, "words", matches)
    return some.map((nr) => {
      const p = by.get(nr)!, size = Buffer.byteLength(p.text)
      if (size <= each) return p
      const text = around(p.text, [...places(nr, p.text), ...insideOf(p.text, inside)], Math.max(1, Math.floor(p.text.length * each / size) - 6))
      return { ...p, text: text.slice(0, fits(text, each)) }
    })
  } finally { index.close() }
}
