// What models took, in words. The provider's own counts, our estimates and what nobody knows stay apart, and none of
// them is ever added to another.
import { inputParts, type Part, type Spent, type Totals } from "@fenir/protocol"

export const number = (n: number) => n.toLocaleString("en-US")
const nobody = (): Totals => ({ final: { input: 0, output: 0, cached: null }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } })
/** Each kind with its own. */
export function together(all: { totals: Totals }[]): Totals {
  const sum = nobody()
  for (const { totals: t } of all) {
    for (const k of ["final", "estimated"] as const) {
      sum[k].input += t[k].input
      sum[k].output += t[k].output
      if (t[k].cached !== null) sum[k].cached = (sum[k].cached ?? 0) + t[k].cached
    }
    sum.unknown.requests += t.unknown.requests
    sum.unknown.input += t.unknown.input
  }
  return sum
}
export const both = (t: { input: number; output: number }) => t.input + t.output
export const counted = (t: Totals) => (both(t.final) ? number(both(t.final)) : "None")
export const estimated = (t: Totals) => (both(t.estimated) ? `At least about ${number(both(t.estimated))}` : "None")
export const unknown = (t: Totals) => (t.unknown.requests ? `${number(t.unknown.requests)} ${t.unknown.requests === 1 ? "request" : "requests"}, about ${number(t.unknown.input)} sent` : "None")

/** Of what the providers counted: how much was reused of the input whose provider said so, how much of the output was thinking, and what the input was made of. */
export type Makeup = { told: number; reused: number; thought: number; split: number; parts: Record<Part, number> }
export function makeupOf(all: Spent[]): Makeup {
  const sum: Makeup = { told: 0, reused: 0, thought: 0, split: 0, parts: Object.fromEntries(inputParts.map((p) => [p, 0])) as Record<Part, number> }
  for (const { totals, made } of all) {
    sum.told += made.told
    sum.reused += totals.final.cached ?? 0
    sum.thought += made.thought
    sum.split += made.split
    for (const p of inputParts) sum.parts[p] += made.parts[p] ?? 0
  }
  return sum
}
/** Never rounded to nothing, or to all if it isn't. */
export const percent = (n: number, of: number) => (n >= of ? "100%" : n / of < 0.01 ? "under 1%" : `${Math.min(99, Math.round(n / of * 100))}%`)
/** Of all that was sent. Where only some requests say it, that is the least it can be. */
export function reused({ told, reused: n }: Makeup, { final: { input } }: Totals): string {
  if (told >= input) return n ? `${percent(n, input)} reused` : told ? "Nothing reused" : "Reuse not known"
  if (!n) return "Reuse not known"
  const least = Math.floor(n * 100 / input)
  return least ? `at least ${least}% reused` : "Some reused"
}
/** An estimate, so only its first three digits. */
export const about = (n: number) => { const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 2); return `about ${number(Math.max(1, Math.round(n / unit) * unit))}` }
