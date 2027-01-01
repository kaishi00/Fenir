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
/**
 * How near a text has to be to something forgotten to be about the same thing, when they share a word. In 28 pairs all
 * 14 that belonged together were at 0.42 or nearer, and 8 of the 14 others weren't, such as smoking and the smoke alarm.
 */
export const sameFrom = 0.41
/** How much the first places of a list count against its later ones. */
const evenly = 60

const inUse = "FROM meanings v JOIN memories m ON m.nr = v.nr WHERE m.bot = ? AND m.replaced_by IS NULL AND v.model = ?"

/** A plain loop, which takes a tenth of the time of `reduce`. A person can have thousands to compare. */
export function likeness(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!
  return sum
}

export const hasMeanings = (db: Db, bot: string): boolean => db.prepare(`SELECT 1 ${inUse} LIMIT 1`).get(bot, model) !== undefined

/** Their numbers, the nearest first. */
export function near(db: Db, bot: string, vector: Float32Array, most = mostNear): number[] {
  const found: { nr: number; like: number }[] = []
  for (const r of db.prepare(`SELECT v.nr, v.vector ${inUse}`).iterate(bot, model)) {
    const v = new Float32Array(new Uint8Array(r.vector as Uint8Array).buffer)
    const like = likeness(vector, v)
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
  db.prepare("SELECT nr, id, text || coalesce('. ' || applies, '') || coalesce('. ' || nullif(matters, ''), '') AS text FROM memories m WHERE replaced_by IS NULL AND nr NOT IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM meanings WHERE nr = m.nr AND model = ?) ORDER BY nr DESC LIMIT 1").get(JSON.stringify(but), model) as Unmeant | undefined
/** Unless it was forgotten meanwhile. */
export function keepMeaning(db: Db, { nr, id }: Unmeant, vector: Float32Array): void {
  db.prepare("INSERT OR REPLACE INTO meanings (nr, model, vector) SELECT nr, ?, ? FROM memories WHERE nr = ? AND id = ?").run(model, new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength), nr, id)
}

/**
 * How near a message has to be to what a memory limits. The serious ones count from further away, since leaving one out
 * is worse than one too many. Chosen on one set of requests and checked on others, see docs/stage-3-results.md.
 */
const from = { serious: 0.16, other: 0.23 }
/** The same for a short message together with the one before it, which says more, and more that has nothing to do with this one. */
const fromBefore = { serious: 0.2, other: 0.27 }
/** What a message means: all of it, and its last sentence. `before`: with the one before it, if it is too short to say what it is about. */
export type Meant = { own: Float32Array[]; before?: Float32Array | undefined }
/**
 * What limits an answer to a message, though that doesn't mention it. The serious ones first, then the nearest. While
 * nobody can tell what the message or a serious one is about, that one counts.
 */
export function limiting(db: Db, bot: string, meant: Meant | undefined): { nr: number; serious: boolean }[] {
  const all = db.prepare("SELECT m.nr, m.serious, m.matters <> '' AS says, v.vector FROM memories m LEFT JOIN meanings v ON v.nr = m.nr AND v.model = ? WHERE m.bot = ? AND m.replaced_by IS NULL AND (m.matters <> '' OR m.serious = 1)").all(model, bot)
  return all.flatMap((r) => {
    const own = r.vector && new Float32Array(new Uint8Array(r.vector as Uint8Array).buffer), serious = r.serious === 1, kind = serious ? "serious" : "other"
    if (!own || !r.says || !meant?.own.length) return serious ? [{ nr: r.nr as number, serious, like: 1 }] : []
    const like = Math.max(...meant.own.map((v) => likeness(v, own))), beside = meant.before ? likeness(meant.before, own) : -1
    return like >= from[kind] || beside >= fromBefore[kind] ? [{ nr: r.nr as number, serious, like: Math.max(like, beside) }] : []
  }).sort((a, b) => Number(b.serious) - Number(a.serious) || b.like - a.like).map(({ nr, serious }) => ({ nr, serious }))
}
