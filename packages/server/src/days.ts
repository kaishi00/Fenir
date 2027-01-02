// Days as a person counts them, which depends on where they are.
import { bad } from "@fenir/protocol"
import type { Db } from "./storage.ts"

/** What an app says about where it is, such as Europe/Berlin. */
export function parseZone(v: unknown): string {
  if (v === undefined || v === null) return "UTC"
  if (typeof v !== "string") return bad("zone")
  try { new Intl.DateTimeFormat("en", { timeZone: v }) } catch { return bad("zone") }
  return v
}
/** Where the person is, as far as is known: where they wrote from last, or their own zone. */
export const zoneNow = (db: Db): string => (db.prepare("SELECT coalesce(here, own) AS zone FROM clock").get()!.zone as string | null) ?? "UTC"
/** Writes times of any zone. Making a format takes far longer than using it, and a request has a time for each message. */
export function timesAs(locale: string, how: Intl.DateTimeFormatOptions): (zone: string, at: number) => string {
  const made = new Map<string, Intl.DateTimeFormat>()
  return (zone, at) => made.getOrInsertComputed(zone.toLowerCase(), () => new Intl.DateTimeFormat(locale, { ...how, timeZone: zone })).format(at)
}
/** Such as 2026-12-30. */
export const dayIn = timesAs("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" })
const long = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" })
/** Such as Wednesday, December 30, 2026. */
export const inWords = (day: string): string => long.format(Date.parse(day))

/** How long something took, in the largest unit that says enough. */
export const span = (ms: number): string => { const m = Math.max(1, Math.round(ms / 60_000)), [n, unit] = m < 120 ? [m, "minute"] : m < 48 * 60 ? [Math.round(m / 60), "hour"] : [Math.round(m / 1440), "day"]; return `${n} ${unit}${n === 1 ? "" : "s"}` }
