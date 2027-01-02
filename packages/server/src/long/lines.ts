// Finds words in what a command printed, and gives the lines that have them with
// a little around each, as grep does: one piece of an output can be hundreds of
// lines, and someone who looks for one needs only that.
import type { Gap } from "@fenir/protocol"
import type { Db } from "../storage.ts"
import { ranked, type Found } from "./find.ts"

/** `lines`: the ID of the output. `bytes`: how much all that is found may take. `from`: the place that is shown first, counted from 1. */
export type AskedLines = { lines: string; words: string; bytes: number; from: number }
/** `exact`: how many places have just these words, one after the other. With none, `text` has the closest lines, and `without` the words that are nowhere in it. `next`: the first place after them that isn't shown. */
export type FoundLines = { exact: number; shown: number; next?: number; without: string[]; text: string }

/** What one search gives at most, in bytes, and of that: the longest line that is shown whole, what is shown of a longer one on each side, and the lines around it on each side. */
const most = 3000, wholeLine = 1 / 3, ofLine = 1 / 12, aroundLine = 1 / 10
/** Kept free for what is said above it: how many places there are, and how to go on. */
const aboveIt = 300
const linesAround = 2, closestInPiece = 2

/** The last of these that isn't after `at`. */
function lastUpTo(starts: number[], at: number): number {
  let low = 0, high = starts.length - 1
  while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid]! <= at) low = mid; else high = mid - 1 }
  return low
}
/** The words as they stand, in capitals or not, on one line. Quotes around all of them are how someone says that. */
function exactly(words: string): RegExp {
  const all = words.normalize("NFC").trim(), inner = /^(["'`])(.*\S.*)\1$|^“(.*\S.*)”$/su.exec(all)
  return new RegExp((inner?.[2] ?? inner?.[3] ?? all).trim().split(/\s+/).map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("[^\\S\\n]+"), "giu")
}

export function findLines(db: Db, { lines: long, words, bytes, from }: AskedLines): FoundLines {
  const pieces = db.prepare("SELECT at, heading, page, text FROM pieces WHERE long = ? ORDER BY at").all(long) as Found[], text = pieces.map((p) => p.text).join("")
  const begins: number[] = [], starts = [0]
  let size = 0
  for (const p of pieces) { begins.push(size); size += p.text.length }
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1)
  if (starts.length > 1 && starts.at(-1) === text.length) starts.pop() // what ends the last line begins no other
  const endOf = (line: number) => (line + 1 < starts.length ? starts[line + 1]! - 1 : text.length - (text.endsWith("\n") ? 1 : 0)), pieceOf = (at: number) => lastUpTo(begins, at) + 1

  // Lines are counted as the command printed them, also after what wasn't kept. Where nobody knows how many lines that were, they are counted from there.
  const saved = db.prepare("SELECT gap FROM long WHERE id = ?").get(long)?.gap as string | null | undefined, gap = saved ? JSON.parse(saved) as Gap : undefined, mark = "[…]"
  const at = !gap ? -1 : gap.from === undefined ? starts.findIndex((start, i) => text.slice(start, endOf(i)) === mark) : gap.from - 1, hole = at >= 0 && at < starts.length && text.slice(starts[at], endOf(at)) === mark ? at : Infinity
  const nr = (line: number) => (line <= hole ? `${line + 1}` : gap!.from === undefined || gap!.to === undefined ? `after what is missing, ${line - hole}` : `${line + 1 + gap!.to - gap!.from}`)

  const room = Math.min(most, Math.max(0, bytes - aboveIt))
  type Part = { from: number; to: number; first: number; last: number; has: Set<number> }
  const parts: Part[] = []
  /** The room that is left after a stretch. One with more characters than that has more bytes too, and isn't measured: it can be many MB. */
  const after = (left: number, a: number, b: number) => (b - a > left ? -1 : left - Buffer.byteLength(text.slice(a, b)))
  /** What is shown of a place. */
  function partOf(at: number, end: number): Part {
    const line = lastUpTo(starts, at), start = starts[line]!, stop = endOf(line), whole = Buffer.byteLength(text.slice(start, Math.min(stop, start + room))) <= room * wholeLine && stop - start < room
    let a = whole ? start : Math.max(start, at - Math.floor(room * ofLine)), b = whole ? stop : Math.min(stop, end + Math.floor(room * ofLine))
    if (a > start && /[\udc00-\udfff]/.test(text[a]!)) a++
    if (b < stop && /[\ud800-\udbff]/.test(text[b - 1]!)) b--
    if (a === start) for (let i = 1, left = room * aroundLine; i <= linesAround && i <= line && (left = after(left, starts[line - i]!, a)) >= 0; i++) a = starts[line - i]!
    if (b === stop) for (let i = 1, left = room * aroundLine; i <= linesAround && line + i < starts.length && (left = after(left, b, endOf(line + i))) >= 0; i++) b = endOf(line + i)
    return { from: a, to: b, first: at, last: end - 1, has: new Set([line]) }
  }
  /** False if there is no room for it, in what is really shown. The first one is always there. */
  function add(at: number, end: number): boolean {
    const p = partOf(at, end), last = parts.at(-1), joins = last !== undefined && p.from >= last.from && p.from <= last.to + 1, whole = joins ? { from: last.from, to: Math.max(last.to, p.to), first: last.first, last: p.last, has: last.has.union(p.has) } : p
    if (joins) parts.pop()
    parts.push(whole)
    if (!last || (joins && whole.to === last.to) || Buffer.byteLength(shown()) <= room) return true
    parts.pop()
    if (joins) parts.push(last)
    return false
  }
  function shown(): string {
    let under = ""
    return parts.map((p) => {
      const [one, other] = [pieceOf(p.first), pieceOf(p.last)], top = one === other ? `[piece ${one} of ${pieces.length}]\n` : `[pieces ${one} to ${other} of ${pieces.length}]\n`, all: string[] = []
      for (let line = lastUpTo(starts, p.from); line < starts.length && starts[line]! <= p.to; line++) {
        const start = starts[line]!, a = Math.max(start, p.from), b = Math.min(endOf(line), p.to)
        all.push(`${nr(line)}${a > start ? `, from character ${a - start + 1}` : ""}${p.has.has(line) ? ":" : "-"} ${a > start ? "…" : ""}${text.slice(a, b)}${b < endOf(line) ? "…" : ""}`)
      }
      const said = `${top === under ? "--\n" : top}${all.join("\n")}`
      under = top
      return said
    }).join("\n")
  }

  const look = exactly(words)
  let exact = 0, count = 0, next: number | undefined
  for (const m of text.matchAll(look)) {
    if (lastUpTo(starts, m.index) === hole) continue // Fenir's own line
    if (++exact < from || next !== undefined) continue
    if (add(m.index, m.index + m[0].length)) count++
    else next = exact
  }
  if (exact) return { exact, shown: count, ...(next === undefined ? {} : { next }), without: [], text: shown() }

  const { found, places, without, close } = ranked(pieces, words)
  try {
    for (const at of found) {
      const p = pieces[at - 1]!, begin = begins[at - 1]!, all = places(at, p.text), often = new Map<string, number>(), lines = new Map<number, Map<string, number>>()
      for (const { at: x, w } of all) {
        often.set(w, (often.get(w) ?? 0) + 1)
        const line = lastUpTo(starts, begin + x), has = lines.get(line) ?? new Map<string, number>()
        if (!has.has(w)) has.set(w, begin + x)
        lines.set(line, has)
      }
      // A word that is on every line says little about which one is meant.
      const says = (has: Map<string, number>) => has.keys().reduce((n, w) => n + 1 / often.get(w)!, 0)
      const some = [...lines.values()].map((has) => ({ n: says(has), at: [...has].sort(([a], [b]) => often.get(a)! - often.get(b)!)[0]![1] })).sort((a, b) => b.n - a.n || a.at - b.at)
      for (const x of some.filter((x) => x.n > some[0]!.n / 2).slice(0, closestInPiece).sort((a, b) => a.at - b.at)) if (add(x.at, x.at + 1)) count++
    }
  } finally { close() }
  return { exact: 0, shown: count, without, text: shown() }
}
