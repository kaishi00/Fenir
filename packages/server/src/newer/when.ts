// When Fenir may update itself: only if the owner turned that on, within the hours they chose, and never into running work.
import { bad, integer, object, text } from "@fenir/protocol"
import { clockIn } from "../schedules/times.ts"
import { isIdle, type Work } from "./work.ts"

/**
 * What the owner chose. `from`, `to`: as a clock in `zone` shows it. `to` can be on the next day, and if both are the same, it is all day.
 * `soon`: it doesn't start so many minutes before something that comes by itself. `copies`, `aside`: for how many days the copy from before
 * an update stays, and what was set aside when Fenir went back. Null: until the next one, and for good. People delete things, and those are still in there.
 */
export type Hours = { alone: boolean; from: string; to: string; zone: string; soon: number; copies: number | null; aside: number | null }
export const atFirst: Hours = { alone: false, from: "03:00", to: "05:00", zone: "UTC", soon: 15, copies: 7, aside: 30 }

export function parseHours(x: unknown): Hours {
  const h = object(x, "hours"), zone = text(h.zone, "zone"), clock = (c: unknown, what: string) => { const t = text(c, what); return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : bad(what) }
  try { new Intl.DateTimeFormat("en", { timeZone: zone }) } catch { bad("zone") }
  const days = (x: unknown, what: string) => (x === null ? null : integer(x, what, 1, 36_500))
  return { alone: typeof h.alone === "boolean" ? h.alone : bad("alone"), from: clock(h.from, "from"), to: clock(h.to, "to"), zone, soon: integer(h.soon, "soon", 0, 1440), copies: days(h.copies, "copies"), aside: days(h.aside, "aside") }
}
export function inHours({ from, to, zone }: Pick<Hours, "from" | "to" | "zone">, now: number): boolean {
  const at = clockIn(now, zone).slice(11)
  return from < to ? from <= at && at < to : at >= from || at < to
}

/** "go", or what it waits for. */
export type May = "go" | "off" | "hours" | "work" | "soon"
/** `asked`: the owner pressed Update, so only the work counts. */
export function mayStart(work: Work, now: number, hours: Hours, asked = false): May {
  if (!asked && !hours.alone) return "off"
  if (!asked && !inHours(hours, now)) return "hours"
  if (!isIdle(work)) return "work"
  // Something that comes so soon would be late, or be cut off.
  return work.next !== null && work.next < now + hours.soon * 60_000 ? "soon" : "go"
}
