// Days and times, as people say them.
const day = (at: number) => new Date(at).setHours(0, 0, 0, 0)
export const sameDay = (a: number, b: number): boolean => day(a) === day(b)
/** Today, Yesterday, Monday, December 14. `short`: Dec 14. */
export function dayOf(at: number, short = false, now = Date.now()): string {
  const days = Math.round((day(now) - day(at)) / 86_400_000), d = new Date(at)
  if (days <= 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 7) return d.toLocaleDateString("en-US", { weekday: "long" })
  return d.toLocaleDateString("en-US", { month: short ? "short" : "long", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) })
}
export const timeOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
/** Also for a day that is still to come: Friday, January 2. */
export const dateOf = (at: number): string => new Date(at).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
