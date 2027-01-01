// Days and times, as people say them in their language.
import { localeNow, say } from "../words.ts"

const day = (at: number) => new Date(at).setHours(0, 0, 0, 0)
export const sameDay = (a: number, b: number): boolean => day(a) === day(b)
/** Today, Yesterday, Monday, December 14. `short`: Dec 14. */
export function dayOf(at: number, short = false, now = Date.now()): string {
  const days = Math.round((day(now) - day(at)) / 86_400_000), d = new Date(at)
  if (days <= 0) return say("Today", "the day, on its own")
  if (days === 1) return say("Yesterday", "the day, on its own")
  if (days < 7) return d.toLocaleDateString(localeNow(), { weekday: "long" })
  return d.toLocaleDateString(localeNow(), { month: short ? "short" : "long", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })
}
export const timeOf = (at: number): string => new Date(at).toLocaleTimeString(localeNow(), { hour: "numeric", minute: "2-digit" })
/** Also for a day that is still to come: Friday, January 2. */
export const dateOf = (at: number): string => new Date(at).toLocaleDateString(localeNow(), { weekday: "long", month: "long", day: "numeric" })
/** As a clock in that time zone shows it: Friday, January 8 at 3:00 PM. */
export const momentIn = (at: number, zone: string): string => new Date(at).toLocaleString(localeNow(), { timeZone: zone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })
export const timeIn = (at: number, zone: string): string => new Date(at).toLocaleTimeString(localeNow(), { timeZone: zone, hour: "numeric", minute: "2-digit" })
/** Today, Tomorrow, or Friday, January 8. */
export function comingDay(at: number, zone: string, now = Date.now()): string {
  const day = (t: number) => new Date(t).toLocaleDateString("en-CA", { timeZone: zone }), on = day(at), of = Date.parse(`${day(now)}T12:00Z`)
  if (on === day(now)) return say("Today", "the day, on its own")
  if (on === new Date(of + 86_400_000).toISOString().slice(0, 10)) return say("Tomorrow", "the day, on its own")
  return new Date(at).toLocaleDateString(localeNow(), { timeZone: zone, weekday: "long", month: "long", day: "numeric", ...(on.slice(0, 4) === day(now).slice(0, 4) ? {} : { year: "numeric" }) })
}
/** Where this device is. */
export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
/** New York time, for America/New_York. */
export const zoneName = (zone: string): string => zone === "UTC" ? zone : say("{place} time", { place: zone.split("/").at(-1)!.replaceAll("_", " ") })
