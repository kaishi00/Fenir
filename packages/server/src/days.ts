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
/** Such as 2026-12-30. */
export const dayIn = (zone: string, at: number): string => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
const long = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", year: "numeric", month: "long", day: "numeric" })
/** Such as Wednesday, December 30, 2026. */
export const inWords = (day: string): string => long.format(Date.parse(day))
