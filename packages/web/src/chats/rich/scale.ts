// The arithmetic of a chart: where its lines and numbers stand.
/** Round numbers from below the least to above the most. */
export function ticks(least: number, most: number, about = 4): number[] {
  // Too close for a line between them, or for a number to say so.
  if (most - least <= Math.max(Math.abs(least), Math.abs(most)) * 1e-9) { least = Math.min(0, least); most = Math.max(0, most) || 1 }
  const rough = (most - least) / about, power = 10 ** Math.floor(Math.log10(rough)), step = power * ([1, 2, 2.5, 5, 10].find((n) => n * power >= rough * 0.999) ?? 10)
  const from = Math.floor(least / step + 1e-9), to = Math.ceil(most / step - 1e-9)
  return Array.from({ length: to - from + 1 }, (_, i) => Number(((from + i) * step).toPrecision(12)))
}
/** Bars begin at nothing. Lines do too, unless all of theirs is far from it. */
export function range(all: number[], bars: boolean): [number, number] {
  const least = Math.min(...all), most = Math.max(...all)
  if (bars || (least >= 0 && least < most * 0.6)) return [Math.min(0, least), Math.max(0, most)]
  return most <= 0 && most > least * 0.6 ? [least, 0] : [least, most]
}
/** Every digit of it. */
export const exact = (n: number) => n.toLocaleString("en-US", { maximumSignificantDigits: 15 })
const shown = (n: number) => n.toLocaleString("en-US", Math.abs(n) >= 1 || n === 0 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 3 })
export { shown as number }
/** Beside the lines, where all of them are short or none is. */
export const short = (n: number, most: number) => (most >= 10_000 ? n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 2 }) : shown(n))
/** Every how many names one can stand, so that none covers the next. */
export const every = (widest: number, room: number) => Math.max(1, Math.ceil((widest + 12) / room))
/** With what it is in, where that is written. */
export const inUnit = (n: number, unit: string, number = shown) => (!unit ? number(n) : /^\p{Sc}$/u.test(unit) ? `${n < 0 ? "-" : ""}${unit}${number(Math.abs(n))}` : unit === "%" ? `${number(n)}%` : `${number(n)} ${unit}`)
