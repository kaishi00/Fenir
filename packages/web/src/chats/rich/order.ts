/** "1,200.5" and "1.200,5" are the same. "1,25" has a comma for its point, and "1,250" is more than a thousand. */
const plainly = (n: string) => (/^\d{1,3}(\.\d{3})*,\d+$/.test(n) && !/^\d{1,3}(,\d{3})+$/.test(n) ? n.replaceAll(".", "").replace(",", ".") : /^\d{1,3}(\.\d{3}){2,}$/.test(n) ? n.replaceAll(".", "") : n.replaceAll(",", ""))
/** A cell as a number, whatever stands around it, such as "$1,200" or "12 %". */
function asNumber(words: string): number | undefined {
  const m = /^[^\d\w+\-−.]*([+\-−]?)[^\d\w.]*(\d[\d.,]*\d|\d|\.\d+)\s*[^\d]{0,12}$/.exec(words.trim())
  const n = m ? Number(plainly(m[2]!)) * (m[1] === "-" || m[1] === "−" ? -1 : 1) : NaN
  return Number.isNaN(n) ? undefined : n // two points are a date or a version
}
const alone = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
/** In which order the rows stand. By number if every cell has one, else as words. Empty ones are always last. */
export function order(cells: string[], down: boolean): number[] {
  const empty = (c: string) => /^[\s–—-]*$/.test(c), numbers = cells.map((c) => (empty(c) ? undefined : asNumber(c))), all = cells.every((c, i) => empty(c) || numbers[i] !== undefined)
  return cells.map((_, i) => i).sort((a, b) => {
    const x = empty(cells[a]!), y = empty(cells[b]!)
    if (x || y) return x && y ? a - b : x ? 1 : -1
    return (all ? numbers[a]! - numbers[b]! : alone.compare(cells[a]!, cells[b]!)) * (down ? -1 : 1) || a - b
  })
}
