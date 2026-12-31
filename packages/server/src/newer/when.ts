// When Fenir may update itself: only if the owner turned that on, within the hours they chose, and never into running work.
import { bad, object, text } from "@fenir/protocol"
import { clockIn } from "../schedules/times.ts"
import { isIdle, type Work } from "./work.ts"

/** `from`, `to`: as a clock in `zone` shows it. `to` can be on the next day, and if both are the same, it is all day. */
export type Hours = { alone: boolean; from: string; to: string; zone: string }
export const atFirst: Hours = { alone: false, from: "03:00", to: "05:00", zone: "UTC" }

export function parseHours(x: unknown): Hours {
  const h = object(x, "hours"), zone = text(h.zone, "zone"), clock = (c: unknown, what: string) => { const t = text(c, what); return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : bad(what) }
  try { new Intl.DateTimeFormat("en", { timeZone: zone }) } catch { bad("zone") }
  return { alone: typeof h.alone === "boolean" ? h.alone : bad("alone"), from: clock(h.from, "from"), to: clock(h.to, "to"), zone }
}
export function inHours({ from, to, zone }: Hours, now: number): boolean {
  const at = clockIn(now, zone).slice(11)
  return from < to ? from <= at && at < to : at >= from || at < to
}

/** Something that comes by itself so soon would be late, or be cut off. */
export const soonMs = 15 * 60_000
/** "go", or what it waits for. */
export type May = "go" | "off" | "hours" | "work" | "soon"
/** The person pressing Update asks only about the work: `hours` is left out then. */
export function mayStart(work: Work, now: number, hours?: Hours): May {
  if (hours && !hours.alone) return "off"
  if (hours && !inHours(hours, now)) return "hours"
  if (!isIdle(work)) return "work"
  return work.next !== null && work.next < now + soonMs ? "soon" : "go"
}
