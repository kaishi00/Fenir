// Which skills have to do with a text, without asking a model: by what they mean
// and by their words.
import { likeness, together } from "../memory/near.ts"
import { best } from "../memory/rank.ts"
import type { Db } from "../storage.ts"

export type Findable = { id: string; name: string; description: string; vector?: Float32Array | undefined }

/**
 * How much nearer than the others one has to be to go along with a message, and how many do at most. How near one is says what a
 * message is about, not whether the person wants anything done: "Their bike has a flat tyre" is near a skill for bicycles. So this is
 * strict, and most of the time a model finds the skill in its list or with the tool. Tried with scripts/stage3/skills-find.ts: at 0.3 some skill
 * goes along for nothing with 4 in 100 messages with 40 skills and with 11 in 100 with 200, and the right one with 6 to 8 of 40
 * requests. At 0.225 it is 19 and 37 in 100, for 16 to 20 of 40.
 */
const standsOut = 0.3, mostNamed = 2
/** With few skills their average says little, so it counts as if there were this many more that are as near as any skill is to any message. */
const more = 10, usual = 0.07

/** The skills that a message is so much nearer to than to the rest that it should name them, by their IDs, the nearest first. */
export function fitting(all: { id: string; vector: Float32Array }[], vector: Float32Array, limit = standsOut): string[] {
  const near = all.map((s) => ({ id: s.id, like: likeness(vector, s.vector) })), average = (near.reduce((n, x) => n + x.like, 0) + more * usual) / (near.length + more)
  return near.filter((x) => x.like - average > limit).sort((a, b) => b.like - a.like).slice(0, mostNamed).map((x) => x.id)
}

const nearFrom = 0.18, mostNear = 5
/** What a search for a text finds, the best first. */
export function closest(db: Db, all: Findable[], text: string, vector?: Float32Array): Findable[] {
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.skill_words USING fts5(text, content='', detail=none, tokenize='porter unicode61 remove_diacritics 2')")
  const texts = all.map((s) => `${s.name.replaceAll("-", " ")} ${s.description}`.normalize("NFC")), low = texts.map((t) => t.toLowerCase())
  const put = db.prepare("INSERT INTO temp.skill_words (rowid, text) VALUES (?, ?)"), matching = db.prepare("SELECT rowid AS nr FROM temp.skill_words WHERE skill_words MATCH ?")
  let words: number[]
  try {
    for (const [i, t] of texts.entries()) put.run(i, t)
    words = best(text, all.length, (look) => ("match" in look ? matching.all(look.match).map((r) => r.nr as number) : low.flatMap((t, i) => (look.inside.some((x) => t.includes(x.slice(1, -1).toLowerCase())) ? [i] : []))))
  } finally { db.exec("INSERT INTO temp.skill_words (skill_words) VALUES ('delete-all')") }
  const near = vector ? all.flatMap((s, i) => (s.vector ? [{ i, like: likeness(vector, s.vector) }] : [])).filter((x) => x.like >= nearFrom).sort((a, b) => b.like - a.like).slice(0, mostNear).map((x) => x.i) : []
  return together(words.slice(0, 100), near).map((i) => all[i]!)
}
