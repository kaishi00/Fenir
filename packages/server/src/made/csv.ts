// Rows of cells in the way that people send them around: with commas, with
// semicolons or with tabs between them.

const between = [",", ";", "\t"] as const
/** A cell and where it begins in the text, after its quote if it has one. */
type Cell = { text: string; at: number }

/** `formulas`: a formula without quotes goes on to its last bracket, since a comma in it is part of it. */
function* rowsBy(text: string, by: string, formulas = false): Generator<Cell[]> {
  let row: Cell[] = [], at = 0
  while (at <= text.length) {
    let end: number, value: string, from = at
    if (text[at] === '"') {
      from = end = at + 1
      while (end < text.length && !(text[end] === '"' && text[end + 1] !== '"')) end += text[end] === '"' ? 2 : 1
      value = text.slice(from, end).replaceAll('""', '"')
      end = Math.min(end + 1, text.length)
      const rest = end
      while (end < text.length && text[end] !== by && text[end] !== "\n") end++
      value += text.slice(rest, end).trimEnd()
    } else {
      let open = 0, quoted = false
      const long = formulas && text[at] === "="
      for (end = at; end < text.length && text[end] !== "\n" && (text[end] !== by || (long && (open > 0 || quoted))); end++) {
        if (text[end] === '"') quoted = !quoted
        else if (!quoted) open += text[end] === "(" ? 1 : text[end] === ")" ? -1 : 0
      }
      value = text.slice(at, end)
    }
    row.push({ text: value, at: from })
    if (text[end] !== by) { yield row; row = [] }
    if (end >= text.length) return
    at = end + 1
  }
}
/** What stands between the cells: what the first row has the most of. */
const betweenIn = (text: string): string => { const line = text.replace(/(^|[,;\t\n])"(?:[^"]|"")*"/g, "$1").split("\n", 1)[0]!; return between.map((b) => ({ b, n: line.split(b).length })).reduce((x, y) => (y.n > x.n ? y : x)).b }
export const rowsIn = (text: string): string[][] => [...rowsBy(text, betweenIn(text), true)].map((r) => r.map((c) => c.text))

/** Also with a currency, a percent sign or gaps, and a dash alone, which says that there is nothing. */
const number = /^[-+]?\s?(?:[A-Z]{3}|\p{Sc})?\s?\d[\d.,'’ \u00a0\u202f]*(?:[eE][-+]?\d+)?\s?(?:%|[A-Z]{3}|\p{Sc})?$|^[-–—]+$/u
/** What a program would run when it opens the file gets an apostrophe in front, so that it stays text. Whichever of the three a program takes to stand between cells. */
export function harmless(text: string): { text: string; marked: number } {
  const places = new Set<number>()
  for (const by of between) if (text.includes(by) || by === ",") for (const row of rowsBy(text, by)) for (const c of row) if (/^[=+\-@]/.test(c.text) && !number.test(c.text.trim())) places.add(c.at)
  let done = "", last = 0
  for (const at of [...places].sort((a, b) => a - b)) { done += `${text.slice(last, at)}'`; last = at }
  return { text: done + text.slice(last), marked: places.size }
}
