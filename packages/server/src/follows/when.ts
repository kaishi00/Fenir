// When something is looked at again. It knows no database and asks no model.
import { Refused } from "../commands.ts"
import { dateIn, momentOf } from "../schedules/times.ts"

export const hourMs = 3_600_000, dayMs = 24 * hourMs
/** What has only a day comes up then. */
export const morning = 9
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

/** In the morning, so many days from then as a calendar counts them. */
export const morningOf = (ms: number, zone: string, days = 0) => momentOf(Temporal.PlainDate.from(dateIn(ms, zone)).add({ days }).toString(), zone, morning)
/** In the morning of its last day, or of the one before if it stops to help earlier than that. Once. */
function lastLook(latest: number | null, zone: string, now: number): number | null {
  if (latest === null) return null
  const same = morningOf(latest, zone), at = same < latest ? same : morningOf(latest, zone, -1)
  return at > now ? at : null
}
const sooner = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b))

/** The first look. An exact time is kept as it is. */
export function firstLook(t: Times, zone: string, now: number): number {
  if (t.earliest !== null) {
    const later = t.exact ? now : now + 3 * hourMs // "today", said in the afternoon, isn't at once
    return Math.max(t.earliest, t.earliest > now ? 0 : Math.min(later, t.latest ?? Infinity))
  }
  const last = lastLook(t.latest, zone, now)
  if (t.latest !== null && last === null) return Math.floor((now + t.latest) / 2)
  return sooner(morningOf(now, zone, rests[0]), last)!
}
/** The one after a look that settled nothing. `looks`: how many there were. `again`: when the bot wants to look. Null: only if it comes up again. */
export function nextLook(latest: number | null, looks: number, zone: string, now: number, again?: number): number | null {
  if (again !== undefined && again > now && again <= (latest ?? Infinity)) return again
  const days = rests[looks], rest = days === undefined ? null : morningOf(now, zone, days)
  return sooner(rest !== null && rest <= (latest ?? Infinity) ? rest : null, lastLook(latest, zone, now))
}
/** The next look, once it helps until another time. One that was set for another reason than the old last day stays if it still helps then. */
export function movedLook(f: Times & { next: number | null; looked: number | null; looks: number }, was: number | null, zone: string, now: number): number | null {
  if (f.next !== null && f.next !== lastLook(was, zone, Math.min(now, f.next - 1)) && f.next <= (f.latest ?? Infinity)) return f.next
  return f.looked === null ? firstLook(f, zone, now) : nextLook(f.latest, f.looks, zone, now)
}
