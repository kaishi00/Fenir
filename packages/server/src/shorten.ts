// What a model gets of a long text that a command printed: fixed rules, no model. The same output always gives the
// same text. A small one stays as it is. Of a longer one its first lines say how much is shown, with which code to
// read on, and whether that is needed or what was left out only repeats what is here. Tried in the context measurements.
import { notKept, type Gap } from "@fenir/protocol"

const bytes = (s: string) => Buffer.byteLength(s), num = (n: number) => n.toLocaleString("en-US")
/** Without colors, and of a line that was written over again and again, as progress is, only how it ended. */
const plain = (text: string): string[] => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "").split("\n").map((l) => { const line = l.replace(/\r+$/, ""); return line.slice(line.lastIndexOf("\r") + 1).trimEnd() })
const bad = /\b(errors?|err!|fail(ed|ure|ures|s)?|fatal|panic(ked)?|exception|traceback|assert(ion)?\w*|denied|refused|cannot|can't|could not|undefined reference|warning|not ok|differs|mismatch|missing|killed|segfault|timed? ?out)\b|\b[A-Z]\w*(Error|Exception)\b|✖|✗|npm ERR/i
const mild = /\b(0 (errors?|fail(ed|ures?)?|warnings?)|recovered|retry|warn(ing)?)\b/i
/** A line without its names and numbers, so that those of one kind are the same. */
const shape = (l: string): string => l.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "S").replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{4,}\b/gi, "#").replace(/\d+/g, "#").replace(/#[#.:,\-_TZ ]*/g, "#").replace(/[█▏▎▍▌▋▊▉#=>\-.]{4,}/g, "=").replace(/\b(GET|POST|PUT|PATCH|DELETE)\b/g, "M").trim()
const longestLine = 400
function cutLine(l: string): string {
  if (l.length <= longestLine) return l
  const from = Math.max(0, Math.min((bad.exec(l)?.index ?? 0) - 100, l.length - longestLine))
  return `${from ? "…" : ""}${l.slice(from, from + longestLine).toWellFormed()}… [line of ${l.length} characters]`
}

/** `code`: what reads the rest. `gap`: what of the output nobody has any more. `text` has no line for it. */
export function shorten(text: string, o: { code: string; gap?: Gap | undefined; most?: number }): string {
  const { code, gap, most = 8000 } = o
  if (!gap && bytes(text) <= most) return text
  const lines = plain(text)
  while (lines.length && !lines.at(-1)) lines.pop()
  const all = lines.join("\n"), missing = gap?.from !== undefined && gap.to !== undefined ? gap.to - gap.from + 1 : 0, before = gap?.from === undefined ? Infinity : gap.from - 1
  if (!gap && bytes(all) + 60 <= most) return `Complete, without colors and overwritten progress.\n${all}`

  const room = most - 620, count = new Map<string, number>(), shapes = lines.map(shape), keep = new Set<number>(), seen = new Map<string, number>()
  for (const s of shapes) count.set(s, (count.get(s) ?? 0) + 1)
  const often = (i: number) => count.get(shapes[i]!)!
  let used = 0
  const take = (i: number, upTo: number): boolean => {
    if (i < 0 || i >= lines.length || keep.has(i)) return true
    const size = bytes(cutLine(lines[i]!)) + 15
    if (used + size > upTo) return false
    keep.add(i)
    used += size
    return true
  }
  for (let i = 0; i < 5; i++) take(i, room * 0.1)
  for (let i = lines.length - 1; i >= lines.length - 25; i--) if (!take(i, room * 0.4)) break
  // What says that something went wrong, the rarest first, each kind twice at most, with what follows it.
  const errors = lines.flatMap((l, i) => (bad.test(l) ? [i] : [])), isMild = new Map(errors.map((i) => [i, Number(mild.test(lines[i]!))]))
  for (const i of errors.toSorted((a, b) => isMild.get(a)! - isMild.get(b)! || often(a) - often(b) || a - b)) {
    const n = seen.get(shapes[i]!) ?? 0
    if (n >= 2) continue
    seen.set(shapes[i]!, n + 1)
    if (take(i, room * 0.85)) for (let j = 1; j <= 3 && /^\s/.test(lines[i + j] ?? ""); j++) take(i + j, room * 0.85)
  }
  // Then lines of a kind that hardly occurs, and what is left goes on from the beginning.
  if (lines.length > 200) for (const [i, s] of shapes.entries()) if (s && often(i) <= 2) take(i, room * 0.95)
  for (let i = 0; i < lines.length; i++) if (often(i) < 5 && !take(i, room)) break

  // What the reader has to know: is something left out that is unlike all that is shown?
  const cut = [...keep].filter((i) => lines[i]!.length > longestLine).length, kinds = new Set([...keep].map((i) => shapes[i]))
  const out = lines.flatMap((l, i) => (l && !keep.has(i) ? [i] : [])), other = out.filter((i) => !kinds.has(shapes[i])), otherBad = other.filter((i) => bad.test(lines[i]!)).length, shownBad = errors.filter((i) => keep.has(i)).length
  const of = `${num(shownBad)} of ${num(errors.length)} lines that look like an error or warning are shown`
  const about = !errors.length ? "No line looks like an error or warning." : otherBad ? `${of}, and ${num(otherBad)} of the others are unlike them.` : shownBad === errors.length ? `Every line that looks like an error or warning is shown (${num(shownBad)}).` : `${of}. The others only repeat these with other numbers or names.`
  const head = [
    `Shortened: ${num(keep.size)} of ${num(lines.length + missing)} lines are shown. Code for the rest: ${code}.`, ...(gap ? [notKept(gap)] : []), `${gap ? "In the part that was kept: " : ""}${about}`,
    gap ? "Read on only for a detail that you miss here, and don't take what isn't here as proof that it never happened."
      : other.length > lines.length * 0.05 || otherBad || cut ? `${num(other.length)} left-out lines are unlike any shown${cut ? `, and ${num(cut)} long ${cut === 1 ? "line is" : "lines are"} cut` : ""}. If your answer isn't here, look for it with read.`
        : `${other.length ? `Only ${num(other.length)} left-out lines are unlike those shown` : "The left-out lines only repeat those shown, with other numbers or names"}. Read on only for a detail that you miss here.`,
  ].join("\n")
  let shown = "", last = -1
  /** Says what is left out between two lines, and where the part that nobody has would be. */
  const hole = (from: number, to: number) => {
    if (gap && from <= before && before <= to) {
      if (before > from) shown += `\n[… ${num(before - from)} lines]`
      shown += `\n[… ${num(missing)} lines NOT KEPT]`
      from = before
    }
    if (to > from) shown += `\n[… ${num(to - from)} lines]`
  }
  for (const i of [...keep].sort((a, b) => a - b)) { hole(last + 1, i); shown += `\n${cutLine(lines[i]!)}`; last = i }
  hole(last + 1, lines.length)
  return head + shown
}
