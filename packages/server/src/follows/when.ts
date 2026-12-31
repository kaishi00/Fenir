// When something is looked at again. It knows no database and asks no model.
import { Refused } from "../commands.ts"
import { dateIn, momentOf } from "../schedules/times.ts"

export const hourMs = 3_600_000, dayMs = 24 * hourMs
/** What has only a day comes up then. */
const morning = 9
/** Without a date it is looked at after so many days, each counted from the look before. */
const rests = [3, 7, 30]

export type Times = { earliest: number | null; exact: boolean; latest: number | null }

/** `at` and `until`: a day, or a time on it, as a clock in `zone` shows it. */
export function timesOf({ at, until }: { at?: string | undefined; until?: string | undefined }, zone: string, now: number): Times {
  const earliest = at === undefined ? null : momentOf(at, zone, morning)
  const start = until === undefined ? null : momentOf(until, zone, 0), latest = start === null || until!.includes("T") ? start : momentOf(Temporal.PlainDate.from(until!).add({ days: 1 }).toString(), zone, 0) - 1
  if (latest !== null && latest <= now) throw new Refused("The last moment at which it would help has passed.")
  if (latest !== null && earliest !== null && latest < earliest) throw new Refused("It can't help only until before the first look.")
  return { earliest, exact: at?.includes("T") ?? false, latest }
}

const morningOf = (ms: number, zone: string) => momentOf(dateIn(ms, zone), zone, morning)
/** In the morning of its last day, once. */
const lastLook = (latest: number | null, zone: string, now: number): number | null => { const at = latest === null ? null : morningOf(latest, zone); return at !== null && at > now ? at : null }
const sooner = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b))

/** The first look. An exact time is kept as it is. */
export function firstLook(t: Times, zone: string, now: number): number {
  if (t.earliest !== null) {
    const later = t.exact ? now : now + 3 * hourMs // "today", said in the afternoon, isn't at once
    return Math.max(t.earliest, t.earliest > now ? 0 : Math.min(later, t.latest ?? Infinity))
  }
  const last = lastLook(t.latest, zone, now)
  if (t.latest !== null && last === null) return Math.floor((now + t.latest) / 2)
  return sooner(morningOf(now + rests[0]! * dayMs, zone), last)!
}
/** The one after a look that settled nothing. `looks`: how many there were. `again`: when the bot wants to look. Null: only if it comes up again. */
export function nextLook(latest: number | null, looks: number, zone: string, now: number, again?: number): number | null {
  if (again !== undefined && again > now && again <= (latest ?? Infinity)) return again
  const days = rests[looks], rest = days === undefined ? null : morningOf(now + days * dayMs, zone)
  return sooner(rest !== null && rest <= (latest ?? Infinity) ? rest : null, lastLook(latest, zone, now))
}
