/** A cell as a number, whatever stands around it, such as "$1,200" or "12 %". */
function asNumber(words: string): number | undefined {
  const m = /^[^\d\w+\-−.]*([+\-−]?)[^\d\w.]*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*[^\d]{0,12}$/.exec(words.trim())
  return m ? Number(m[2]!.replaceAll(",", "")) * (m[1] === "-" || m[1] === "−" ? -1 : 1) : undefined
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
