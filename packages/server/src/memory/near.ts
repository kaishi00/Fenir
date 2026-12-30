// Memories that mean much the same as a text, though they share no word with it.
import type { Db } from "../storage.ts"
import { model } from "./model.ts"

/**
 * How many of them count at most, and how near they have to be. Tried with scripts/stage3/meaning.ts and this model:
 * needed ones are as far as 0.18, and unneeded ones are often nearer. So this only keeps some out of a message that is
 * about nothing remembered. With 5 a small memory finds more and a large one hardly does, and all of them cost tokens
 * in every message.
 */
const mostNear = 3, nearFrom = 0.18
/** For a search that the bot asks for itself. It costs tokens only then, and in a large memory what is needed is often the 4th to 9th. */
export const searchedNear = 10
/** How much the first places of a list count against its later ones. */
const evenly = 60

const inUse = "FROM meanings v JOIN memories m ON m.nr = v.nr WHERE m.bot = ? AND m.replaced_by IS NULL AND v.model = ?"

export const hasMeanings = (db: Db, bot: string): boolean => db.prepare(`SELECT 1 ${inUse} LIMIT 1`).get(bot, model) !== undefined

/** Their numbers, the nearest first. */
export function near(db: Db, bot: string, vector: Float32Array, most = mostNear): number[] {
  const found: { nr: number; like: number }[] = []
  for (const r of db.prepare(`SELECT v.nr, v.vector ${inUse}`).iterate(bot, model)) {
    const v = new Float32Array(new Uint8Array(r.vector as Uint8Array).buffer)
    let like = 0
    for (let i = 0; i < vector.length; i++) like += vector[i]! * v[i]!
    if (like >= nearFrom) found.push({ nr: r.nr as number, like })
  }
  return found.sort((a, b) => b.like - a.like).slice(0, most).map((f) => f.nr)
}

/** One list of two. What both have comes first. */
export function together(words: number[], near: number[]): number[] {
  const scores = new Map<number, number>()
  for (const list of [words, near]) for (const [i, nr] of list.entries()) scores.set(nr, (scores.get(nr) ?? 0) + 1 / (evenly + i))
  return [...scores].sort(([, a], [, b]) => b - a).map(([nr]) => nr)
}

type Unmeant = { nr: number; id: string; text: string }
/** The newest one that is in use and waits for its numbers. `but`: not these. */
export const unmeant = (db: Db, but: number[] = []): Unmeant | undefined =>
  db.prepare("SELECT nr, id, CASE WHEN applies IS NULL THEN text ELSE text || '. ' || applies END AS text FROM memories m WHERE replaced_by IS NULL AND nr NOT IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM meanings WHERE nr = m.nr AND model = ?) ORDER BY nr DESC LIMIT 1").get(JSON.stringify(but), model) as Unmeant | undefined
/** Unless it was forgotten meanwhile. */
export function keepMeaning(db: Db, { nr, id }: Unmeant, vector: Float32Array): void {
  db.prepare("INSERT OR REPLACE INTO meanings (nr, model, vector) SELECT nr, ?, ? FROM memories WHERE nr = ? AND id = ?").run(model, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), nr, id)
}
