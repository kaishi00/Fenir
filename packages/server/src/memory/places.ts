// Where else a fact was said: the sentences that share its words.
import type { Db } from "../storage.ts"
import { loose, quoted } from "./quotes.ts"
import { looksFor, wordsOf } from "./words.ts"

export type Place = { message: string; start: number; length: number }
/** The words of a fact that say what it is about. */
export type Fact = string[]

/** What memories are put in, which says nothing about what they are about. */
const phrasing = new Set("like likes liked love loves prefer prefers preferred hate hates use uses used want wants live lives lived person user own owns".split(" "))
export function factOf(text: string): Fact {
  // "invoice" and "invoices" are one word, so that one of them in a text doesn't count as two.
  const words = wordsOf(text), all = words.filter((w) => !words.some((x) => x.length > 2 && w !== x && w.startsWith(x) && /^(?:e?s|e?d|ing)$/.test(w.slice(x.length)))), some = all.filter((w) => !phrasing.has(w))
  return some.length ? some : all
}
/** A sentence is about a fact if it has two of its words, or the only one. */
const needed = (fact: Fact, least: number) => Math.min(least, fact.length)

const between = new Intl.Segmenter("und", { granularity: "sentence" })
/** `lead`: the line that begins the list it is in, such as "Allergic to:". */
type Sentence = { start: number; length: number; text: string; lead?: string }
const inList = /^\s*(?:[-*•–]|\d+[.)])\s/
/** A line ends one too, as in a list. */
function sentencesOf(text: string): Sentence[] {
  const found: Sentence[] = []
  let lead: string | undefined
  for (const line of text.matchAll(/[^\r\n]+/g)) {
    const whole = line[0].trim(), item = inList.test(line[0])
    if (!whole) continue
    for (const s of between.segment(line[0])) {
      const part = s.segment.trim()
      if (part) found.push({ start: line.index + s.index + s.segment.indexOf(part), length: part.length, text: part, ...(item && lead ? { lead } : {}) })
    }
    if (!item) lead = /[:：]\**$/.test(whole) ? whole : undefined
  }
  return found
}

export const sentences = (text: string): string[] => sentencesOf(text).map((s) => s.text)

/** The first letters of each word, for a quick look at what can't have it. */
const startOf = (word: string) => (/^[\x00-\x7f]*$/.test(word) ? word.slice(0, 3) : word.normalize("NFD").replace(/\p{M}/gu, "").slice(0, 3))
/** A condition for texts that could be about one of the facts. `column` is ours. SQLite's LIKE knows only the letters from a to z, so a word or a text with others has to be let through. */
export function couldBe(facts: Fact[], column: string, least = 2): { sql: string; values: string[] } {
  const values: string[] = []
  const each = facts.filter((f) => f.length).map((f) => `${f.map((w) => { const s = startOf(w); return /^[a-z0-9]+$/.test(s) && s === w.slice(0, s.length) ? (values.push(`%${s}%`), `(${column} LIKE ?)`) : "1" }).join(" + ")} >= ${needed(f, least)}`)
  return { sql: each.length ? `(${each.join(" OR ")} OR length(${column}) <> octet_length(${column}))` : "0", values }
}

/** Without accents and capitals. */
export const plain = (text: string) => (/^[\x00-\x7f]*$/.test(text) ? text : text.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase()
/** The same for a text that is here, and closer: a word has to begin like that, or a longer one has it inside. It costs little, and lets few through. */
function quick(facts: Fact[], least: number): (text: string) => boolean {
  const known = new Map<string, RegExp>()
  const of = (word: string) => {
    const w = plain(word), it = known.get(word) ?? new RegExp(`(?<![\\p{L}\\p{N}])${plain(startOf(word))}${[...w].length > 4 || looksFor(word).every((look) => "inside" in look) ? `|${w}` : ""}`, "u")
    known.set(word, it)
    return it
  }
  const all = facts.filter((f) => f.length).map((f) => ({ words: f.map(of), need: needed(f, least) }))
  return (text) => {
    const low = plain(text)
    return all.some(({ words, need }) => { let left = need; return words.some((w) => w.test(low) && --left <= 0) })
  }
}

/** Whether the words that a text has of a fact say enough together. */
export type Enough = (fact: Fact, has: string[]) => boolean
/** For each text, whether it is about one of the facts. Words count in the forms that the index knows, and inside longer ones. */
export function about(db: Db, facts: Fact[], texts: string[], least = 2, enough?: Enough): boolean[] {
  const found = texts.map(() => false), could = quick(facts, least), some = [...texts.keys()].filter((i) => could(texts[i]!))
  if (!some.length) return found
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.sentences USING fts5(text, content='', detail=none, tokenize='porter unicode61 remove_diacritics 2')")
  const put = db.prepare("INSERT INTO temp.sentences (rowid, text) VALUES (?, ?)"), matching = db.prepare("SELECT rowid AS nr FROM temp.sentences WHERE sentences MATCH ?")
  try {
    for (const i of some) put.run(i, texts[i]!.normalize("NFC"))
    const low = new Map(some.map((i) => [i, texts[i]!.normalize("NFC").toLowerCase()])), known = new Map<string, Set<number>>()
    const having = (word: string): Set<number> => {
      let all = known.get(word)
      if (!all) known.set(word, all = new Set(looksFor(word).flatMap((look) => ("match" in look ? matching.all(look.match).map((r) => r.nr as number) : [...low].flatMap(([i, t]) => (t.includes(word) ? [i] : []))))))
      return all
    }
    for (const fact of facts) {
      if (!fact.length) continue
      const words = fact.map(having), need = needed(fact, least)
      for (const i of some) if (!found[i]) { const has = fact.filter((_, n) => words[n]!.has(i)); found[i] = has.length >= need && (enough?.(fact, has) ?? true) }
    }
    return found
  } finally { db.exec("INSERT INTO temp.sentences (sentences) VALUES ('delete-all')") }
}

/** The sentences of these messages that are about one of the facts. */
export function placesIn(db: Db, facts: Fact[], messages: { id: string; text: string }[], least = 2, enough?: Enough): Place[] {
  const could = quick(facts, least), all = messages.filter((m) => could(m.text)).flatMap((m) => sentencesOf(m.text).map((s) => ({ message: m.id, ...s }))), is = about(db, facts, all.map((s) => (s.lead ? `${s.lead} ${s.text}` : s.text)), least, enough)
  return all.flatMap(({ message, start, length }, i) => (is[i] ? [{ message, start, length }] : []))
}

/** What a tool was given, as lines: each name with what it stands for. */
export function toldIn(input: string): string {
  const lines: string[] = [], add = (x: unknown, name: string): void => {
    if (Array.isArray(x)) for (const y of x) add(y, name)
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) add(y, k)
    else if (x !== null && x !== undefined) lines.push(`${name}${name ? ": " : ""}${x}`)
  }
  try { add(JSON.parse(input), "") } catch { return input }
  return lines.join("\n")
}
/** A text up to here is about one thing, so that its words count together wherever they are. */
export const short = 300
/**
 * For each text, whether any of its sentences or lines is about one of the facts. In a long output any two words of a fact
 * are somewhere, such as "first" and "month", and say nothing together.
 */
export function saidIn(db: Db, facts: Fact[], texts: string[], enough?: Enough): boolean[] {
  const small = about(db, facts, texts.map((t) => (t.length <= short ? t : "")), 2, enough), has = new Set(placesIn(db, facts, texts.flatMap((text, i) => (small[i] || text.length <= short ? [] : [{ id: `${i}`, text }])), 2, enough).map((p) => p.message))
  return texts.map((_, i) => small[i]! || has.has(`${i}`))
}

/** With fewer results than that, nobody can tell which words are ordinary in them. Words that are together in more of them than that by chance say nothing together. */
const fewest = 20, byChance = 1 / 8
/** At least half of a fact says what it is, however ordinary its words are. */
export const half: Enough = (fact, has) => has.length * 2 >= fact.length
/**
 * Whether the words that a line of what a tool gave has of a fact say enough. In a project about bookings, "booking" and "end" are in most results, and
 * a line with both isn't about when a booking ends. Words count as ordinary by the results in the index, without `clear`: those that are surely about it.
 */
export function unlessOrdinary(db: Db, bot: string, clear: { message: string; part: number }[]): Enough {
  const mine = "FROM result_places i JOIN messages m ON m.id = i.message JOIN chats c ON c.id = m.chat WHERE c.bot = ?1 AND i.message || ' ' || i.part NOT IN (SELECT value FROM json_each(?2))", without = JSON.stringify(clear.map((p) => `${p.message} ${p.part}`))
  const all = Number(db.prepare(`SELECT count(DISTINCT i.message || ' ' || i.part) AS n ${mine}`).get(bot, without)!.n), known = new Map<string, number>()
  if (all < fewest) return () => true
  /** In how many of them a word is, in each way in which `about` finds it. */
  const share = (word: string): number => {
    const had = known.get(word)
    if (had !== undefined) return had
    const ways = looksFor(word).flatMap((l) => ("match" in l ? [{ sql: "SELECT rowid FROM result_words WHERE result_words MATCH ?", value: l.match }] : l.inside.map((value) => ({ sql: "SELECT rowid FROM result_words WHERE text LIKE ?", value }))))
    const is = Number(db.prepare(`SELECT count(DISTINCT i.message || ' ' || i.part) AS n ${mine} AND i.nr IN (${ways.map((w, i) => w.sql.replace("?", `?${i + 3}`)).join(" UNION ")})`).get(bot, without, ...ways.map((w) => w.value))!.n) / all
    known.set(word, is)
    return is
  }
  return (fact, has) => half(fact, has) || has.reduce((n, w) => n * share(w), 1) <= byChance
}

/** The sentences that a quote is in. */
export function placeOf(message: string, text: string, quote: string): Place | undefined {
  if (!quoted(text, quote)) return undefined
  const all = sentencesOf(text), whole = (from: number, to: number) => text.slice(all[from]!.start, all[to]!.start + all[to]!.length), has = (from: number, to: number) => loose(whole(from, to)).includes(loose(quote))
  if (!has(0, all.length - 1)) return undefined
  let to = 0, from = 0
  while (!has(0, to)) to++
  from = to
  while (!has(from, to)) from--
  return { message, start: all[from]!.start, length: whole(from, to).length }
}

/** What many memories have that share nothing else. */
const common = new Set("called their plays play has have goes go every new".split(" "))
/** Whether a text, made plain, may name this: quick, and lets few others through. */
export function couldName(word: string): (low: string) => boolean {
  const w = plain(word), it = new RegExp(`(?<![\\p{L}\\p{N}])${[...w].slice(0, 4).join("")}|${w}`, "u")
  return (low) => it.test(low)
}
/** Which of these texts name the same thing as one of the facts. A longer word can begin with it, as German "Tanzkurs" does with "Tanzen". */
export function naming(db: Db, facts: Fact[], texts: string[]): boolean[] {
  const names = [...new Set(facts.flat())].filter((w) => !common.has(w) && !/^\d+(?:st|nd|rd|th)?$/.test(w)), is = about(db, names.map((w) => [w]), texts, 1)
  const alike = (a: string, b: string) => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n >= 4 && n * 2 >= Math.max(a.length, b.length) }
  return texts.map((t, i) => is[i]! || wordsOf(t).some((w) => !common.has(w) && !phrasing.has(w) && names.some((n) => alike(n, w))))
}
