// Reminders: when something comes, and how often. The server works out each moment.
import { bad, id, integer, list, object, oneOf, text } from "./parse.ts"

const units = ["minute", "day", "week", "month", "year"] as const, missings = ["once", "skip"] as const
const scheduleStates = ["proposed", "on", "paused", "over", "canceled", "declined"] as const, wanted = ["change", "cancel", "pause", "resume"] as const, cameStates = ["came", "skipped"] as const
/** At the least so many minutes are between two times. */
export const leastMinutes = 15
export const longestReminder = 500

/**
 * How often. `every`: 2 with "week" is every other week. `days`: on which days of the week, 1 for Monday, with "week". `nth`: with "month", the
 * first (1) to the fourth, or the last (-1), of the one day in `days`. `until`: the last day it can come, such as 2027-01-08.
 */
export type Repeat = { unit: (typeof units)[number]; every: number; days?: number[]; nth?: number; until?: string }
/** What a person or a bot sets. `at`: as a clock there shows it, such as 2027-01-08T15:00. `zone`: such as Europe/Lisbon. Null: the person's own, wherever that is by then. `missed`: what happens if Fenir was off. */
export type Planned = { words: string; at: string; zone: string | null; repeat: Repeat | null; missed: (typeof missings)[number] }
/**
 * `chat`: where it comes. `zone`: by which `at` goes now, and `own`: whether that is the person's own. `next`: when it comes next, also after it was put off. `version`: goes up with each change.
 * `state`: "proposed": it counts once the person agrees. `wants`: what a bot would like to do with it, which counts only then too, as in `set` for a change.
 * `undo`: a bot changed it, and that can be taken back. `last`: when it came last, or didn't since Fenir was off.
 */
export type Schedule = Omit<Planned, "zone"> & {
  id: string; bot: string; chat: string; zone: string; own: boolean; state: (typeof scheduleStates)[number]; version: number; next: number | null; undo: boolean
  wants: { what: (typeof wanted)[number]; set?: Planned } | null; last: Coming | null
}
/** One time that it came. `due`: when it was meant for. `more`: how many times before it were left out, since Fenir was off. `done`: when the person marked it so. */
export type Coming = { due: number; state: (typeof cameStates)[number]; more: number; done: number | null }
/** `own`: the person's time zone. `here`: that of the device they wrote from last, if it is another one and they haven't said yet that theirs stays. Null: not known. */
export type Zones = { own: string | null; here: string | null }

export const parseAt = (x: unknown): string => { const t = text(x, "at"); return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(t) ? t : bad("at") }
export function parseRepeat(x: unknown): Repeat | null {
  if (x === null || x === undefined) return null
  const r = object(x, "repeat"), unit = oneOf(r.unit, "unit", units), every = integer(r.every ?? 1, "every", 1, 1000)
  if (unit === "minute" && every < leastMinutes) return bad("every")
  const days = r.days === undefined ? [] : [...new Set(list(r.days, "days", (d) => integer(d, "days", 1, 7)))].sort(), nth = r.nth === undefined ? undefined : integer(r.nth, "nth", -1, 4)
  if (days.length && unit !== "week" && !(unit === "month" && nth !== undefined && days.length === 1)) return bad("days")
  if (nth !== undefined && (nth === 0 || unit !== "month" || days.length !== 1)) return bad("nth")
  const until = r.until === undefined ? undefined : text(r.until, "until")
  if (until !== undefined && !/^\d{4}-\d\d-\d\d$/.test(until)) return bad("until")
  return { unit, every, ...(days.length ? { days } : {}), ...(nth === undefined ? {} : { nth }), ...(until === undefined ? {} : { until }) }
}
export function parsePlanned(x: unknown): Planned {
  const s = object(x, "set")
  return { words: text(s.words, "words"), at: parseAt(s.at), zone: s.zone === null ? null : text(s.zone, "zone"), repeat: parseRepeat(s.repeat), missed: oneOf(s.missed, "missed", missings) }
}
const or = <T>(x: unknown, f: (x: unknown) => T): T | null => (x === null || x === undefined ? null : f(x))
export function parseComing(x: unknown): Coming {
  const c = object(x, "coming")
  return { due: integer(c.due, "due"), state: oneOf(c.state, "state", cameStates), more: integer(c.more, "more"), done: or(c.done, (d) => integer(d, "done")) }
}
export function parseSchedule(x: unknown): Schedule {
  const s = object(x, "schedule")
  return {
    ...parsePlanned(s), zone: text(s.zone, "zone"), id: id(s.id), bot: id(s.bot, "bot"), chat: id(s.chat, "chat"), own: s.own === true, state: oneOf(s.state, "state", scheduleStates), version: integer(s.version, "version"),
    next: or(s.next, (n) => integer(n, "next")), undo: s.undo === true, last: or(s.last, parseComing),
    wants: or(s.wants, (w) => { const o = object(w, "wants"); return { what: oneOf(o.what, "what", wanted), ...(o.set === undefined ? {} : { set: parsePlanned(o.set) }) } }),
  }
}
export const parseSchedules = (x: unknown): { schedules: Schedule[]; zone: Zones } => {
  const o = object(x, "answer"), z = object(o.zone, "zone")
  return { schedules: list(o.schedules, "schedules", parseSchedule), zone: { own: or(z.own, (t) => text(t, "own")), here: or(z.here, (t) => text(t, "here")) } }
}
