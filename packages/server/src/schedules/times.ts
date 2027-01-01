// Which moment a clock time is, and when something that repeats comes next. It knows no database.
// A clock time that a change to summer time leaves out counts as the one an hour later, and one that comes twice as the first.
import type { Repeat } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { timesAs } from "../days.ts"

const { Instant, PlainDate, PlainDateTime } = Temporal
type PlainDate = Temporal.PlainDate
/** `at`: as a clock in `zone` shows it, such as 2027-01-08T15:00. For what repeats, the first day it can come. */
export type When = { at: string; zone: string; repeat: Repeat | null }

const clock = (at: string): Temporal.PlainDateTime => { try { return PlainDateTime.from(at, { overflow: "reject" }) } catch { throw new Refused("There is no such date or time.") } }
const day = (text: string): PlainDate => { try { return PlainDate.from(text, { overflow: "reject" }) } catch { throw new Refused("There is no such date.") } }
export const dateIn = (ms: number, zone: string): string => Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate().toString()
/** As a clock there shows it, without the seconds. */
export const clockIn = (ms: number, zone: string): string => Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "minute" })

/** Which moment a day or a time on it is, such as 2027-01-08 or 2027-01-08T15:00. `hour`: the time of a day that has none. */
export const momentOf = (at: string, zone: string, hour: number): number =>
  (at.includes("T") ? clock(at) : day(at).toPlainDateTime({ hour })).toZonedDateTime(zone).epochMilliseconds

/** The days on which it comes, from one on. It has no end if there is no `until`. */
function* days(first: PlainDate, r: Repeat, from: PlainDate): Generator<PlainDate> {
  const since = PlainDate.compare(from, first) > 0 ? from : first
  /** How many whole steps of `every` are surely before that. */
  const steps = (unit: "days" | "weeks" | "months" | "years", start: PlainDate) => Math.max(0, Math.floor(start.until(since, { largestUnit: unit })[unit] / r.every) - 1)
  if (r.unit === "week") {
    const monday = first.subtract({ days: first.dayOfWeek - 1 })
    for (let k = steps("weeks", monday); ; k++) for (const d of r.days ?? [first.dayOfWeek]) { const x = monday.add({ weeks: k * r.every, days: d - 1 }); if (PlainDate.compare(x, since) >= 0) yield x }
  }
  const unit = ({ day: "days", month: "months", year: "years" } as const)[r.unit as "day" | "month" | "year"]
  for (let k = steps(unit, unit === "months" ? first.with({ day: 1 }) : first); ; k++) {
    // From the first each time, so that the 31st is the 31st again after a shorter month.
    let x = first.add({ [unit]: k * r.every })
    if (r.nth !== undefined) {
      const start = x.with({ day: 1 }), of = start.add({ days: (r.days![0]! - start.dayOfWeek + 7) % 7 })
      x = r.nth > 0 ? of.add({ weeks: r.nth - 1 }) : of.add({ weeks: of.day + 28 <= x.daysInMonth ? 4 : 3 })
    }
    if (PlainDate.compare(x, since) >= 0) yield x
  }
}

/** The first time after a moment. `last`: the day it came last, on which it doesn't come again, also not after a change of time zone. Undefined: never again. */
export function nextAfter({ at, zone, repeat }: When, after: number, last?: string | null): number | undefined {
  const first = clock(at), moment = (d: PlainDate) => d.toPlainDateTime(first.toPlainTime()).toZonedDateTime(zone).epochMilliseconds, start = moment(first.toPlainDate())
  if (!repeat) {
    if (last) return undefined
    const later = first.toZonedDateTime(zone, { disambiguation: "later" }).epochMilliseconds // the second time, if the first has passed
    return start > after ? start : later > after ? later : undefined
  }
  const end = repeat.until === undefined ? undefined : day(repeat.until)
  if (repeat.unit === "minute") {
    const step = repeat.every * 60_000, next = start > after ? start : start + (Math.floor((after - start) / step) + 1) * step
    return end && PlainDate.compare(day(dateIn(next, zone)), end) > 0 ? undefined : next
  }
  let from = day(dateIn(after, zone))
  if (last && PlainDate.compare(day(last), from) >= 0) from = day(last).add({ days: 1 })
  for (const d of days(first.toPlainDate(), repeat, from)) {
    if (end && PlainDate.compare(d, end) > 0) return undefined
    if (d.year > 9000) return undefined
    const ms = moment(d)
    if (ms > after) return ms
  }
  return undefined
}

/** The last time that is not after `now`, beginning with one that was due, and how many come before it. */
export function lastBy(w: When, due: number, now: number): { due: number; before: number } {
  if (w.repeat?.unit === "minute") {
    const step = w.repeat.every * 60_000, all = Math.floor((now - due) / step), end = nextAfter(w, due + (all - 1) * step)
    if (all <= 0 || end !== undefined) return { due: due + Math.max(0, all) * step, before: Math.max(0, all) }
  }
  let before = 0
  for (let next; (next = nextAfter(w, due, dateIn(due, w.zone))) !== undefined && next <= now; before++) due = next
  return { due, before }
}

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const moments = timesAs("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })
/** For models, which write to the person in their own language. */
export const momentInWords = (ms: number, zone: string): string => `${moments(zone, ms).replace(/[\u202f\u00a0]/g, " ")} (${zone})`
export function repeatInWords(r: Repeat): string {
  const often = r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`
  const on = r.nth !== undefined ? ` on the ${r.nth < 0 ? "last" : ["first", "second", "third", "fourth"][r.nth - 1]} ${weekdays[r.days![0]! - 1]}` : r.days ? ` on ${r.days.map((d) => weekdays[d - 1]).join(", ")}` : ""
  return `${often}${on}${r.until === undefined ? "" : ` until ${r.until}`}`
}
