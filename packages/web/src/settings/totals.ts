// What models took, in words. The provider's own counts, our estimates and what nobody knows stay apart, and none of
// them is ever added to another.
import type { Totals } from "@fenir/protocol"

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
