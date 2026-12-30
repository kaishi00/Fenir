// A chart that a bot wrote into an answer, as a block of code named `chart`: the numbers and which kind. Every app
// draws it in its own way, and shows what the bot wrote if it can't.
export const charts = ["line", "bar", "share", "points"] as const
export type Chart = {
  kind: (typeof charts)[number]
  title: string
  /** What the numbers are in, such as "mm". Empty if there is nothing to say. */
  unit: string
  /** Under each number. For `points` these are numbers too. */
  x: (string | number)[]
  /** As many numbers as `x`. Null where there is none. `share` has one of them. */
  series: { name: string; y: (number | null)[] }[]
}
/** Beyond these, no app can place it on an axis. */
const isNumber = (x: unknown): x is number => typeof x === "number" && Math.abs(x) <= 1e15 && (x === 0 || Math.abs(x) >= 1e-15)
const words = (x: unknown) => (typeof x === "string" ? x.trim().slice(0, 200) : "")

/** Undefined if it isn't one, or has more than a chart can show. */
export function readChart(text: string): Chart | undefined {
  let c: any
  try { c = JSON.parse(text) } catch { return undefined }
  if (!charts.includes(c?.kind) || !Array.isArray(c.x) || !Array.isArray(c.series)) return undefined
  const { kind, x } = c as Chart, series: Chart["series"] = c.series.map((s: any) => ({ name: words(s?.name), y: s?.y }))
  if (!x.length || x.length > 1000 || !x.every((v) => isNumber(v) || (kind !== "points" && typeof v === "string"))) return undefined
  if (!series.length || series.length > (kind === "share" ? 1 : 8) || !series.every((s) => Array.isArray(s.y) && s.y.length === x.length && s.y.every((y) => y === null || isNumber(y)) && s.y.some((y) => y !== null))) return undefined
  // A part of a whole can't be less than nothing.
  if (kind === "share" && (x.length > 8 || series[0]!.y.some((y) => y !== null && y < 0) || !series[0]!.y.some((y) => y))) return undefined
  return { kind, title: words(c.title), unit: words(c.unit), x, series }
}

const drawings = new Map([["chart", "Chart"], ["mermaid", "Diagram"]])
/** For a preview: a chart or a diagram as that word alone. Blocks begin and end here as they do where they are drawn. */
export function nameDrawings(text: string): string {
  const all: string[] = []
  let open: string | undefined, drawn = false
  for (const line of text.split("\n")) {
    const [, fence, name] = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(line) ?? []
    if (open === undefined) {
      const is = fence && drawings.get(name!.toLowerCase())
      if (fence) { open = fence; drawn = !!is }
      all.push(is || line)
    } else {
      const ends = fence?.startsWith(open) && line.trim() === fence
      if (!drawn) all.push(line)
      if (ends) { open = undefined; drawn = false }
    }
  }
  return all.join("\n")
}
