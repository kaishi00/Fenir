import { isDay } from "./money.js"
const add = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const bad = (code, at) => ({ ok: false, error: { code, at } })
export function nextDates(rule, from, n) {
  const r = rule ?? {}, day = (x) => typeof x === "string" && isDay(x)
  if (!Number.isInteger(r.every) || r.every < 1) return bad("bad-rule", "every")
  if (r.unit !== "week" && r.unit !== "month") return bad("bad-rule", "unit")
  if (!day(r.start)) return bad("bad-rule", "start")
  if (r.day !== undefined && !(Number.isInteger(r.day) && r.day >= 1 && r.day <= 31)) return bad("bad-rule", "day")
  if (r.workday !== undefined && r.workday !== "before" && r.workday !== "after") return bad("bad-rule", "workday")
  if (r.free !== undefined && !(Array.isArray(r.free) && r.free.every(day))) return bad("bad-rule", "free")
  if (!day(from)) return bad("bad-from", null)
  if (!Number.isInteger(n) || n < 0) return bad("bad-count", null)
  const free = new Set(r.free ?? []), off = (d) => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) || free.has(d), out = [], [y, m, d0] = r.start.split("-").map(Number)
  for (let i = 0; out.length < n; i += r.every) {
    let d
    if (r.unit === "week") d = add(r.start, 7 * i)
    else { const k = y * 12 + m - 1 + i, last = new Date(Date.UTC(Math.floor(k / 12), (k % 12) + 1, 0)).getUTCDate(); d = `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}-${String(Math.min(last, r.day ?? d0)).padStart(2, "0")}`; if (d < r.start) continue }
    if (r.workday) while (off(d)) d = add(d, r.workday === "before" ? -1 : 1)
    if (d >= from && d >= r.start) out.push(d)
  }
  return { ok: true, value: out }
}
