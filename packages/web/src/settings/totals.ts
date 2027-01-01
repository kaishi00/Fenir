// What models took, in words. The provider's own counts, our estimates and what nobody knows stay apart, and none of
// them is ever added to another.
import { inputParts, type Part, type Spent, type Totals } from "@fenir/protocol"
import { number, say } from "../words.ts"

export const inShort = (n: number) => number(n, { notation: "compact", maximumFractionDigits: 1 })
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
export const counted = (t: Totals) => (both(t.final) ? number(both(t.final)) : say("None", "how many tokens"))
export const estimated = (t: Totals) => (both(t.estimated) ? say("At least about {n, number}", { n: both(t.estimated) }) : say("None", "how many tokens"))
export const unknown = (t: Totals) => (t.unknown.requests ? say("{n, plural, one {# request, about {sent, number} sent} other {# requests, about {sent, number} sent}}", { n: t.unknown.requests, sent: t.unknown.input }) : say("None", "how many tokens"))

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
export const percent = (n: number, of: number) => (n < of && n / of < 0.01 ? say("under {share}", { share: share(0.01) }) : share(n >= of ? 1 : Math.min(0.99, Math.round(n / of * 100) / 100)))
const share = (n: number) => number(n, { style: "percent" })
/** Of all that was sent. Where only some requests say it, that is the least it can be. */
export function reused({ told, reused: n }: Makeup, { final: { input } }: Totals): string {
  if (told >= input) return n ? say("{share} reused", { share: percent(n, input) }) : told ? say("Nothing reused") : say("Reuse not known")
  if (!n) return say("Reuse not known")
  const least = Math.floor(n * 100 / input)
  return least ? say("at least {share} reused", { share: share(least / 100) }) : say("Some reused")
}
/** An estimate, so only its first three digits. */
export const about = (n: number) => { const unit = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n))) - 2); return say("about {n, number}", { n: Math.max(1, Math.round(n / unit) * unit) }) }
