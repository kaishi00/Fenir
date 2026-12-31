import { euros } from "./money.js"
const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const even = (a, b) => { const q = Math.floor(a / b), r = 2 * (a - q * b); return r > b || (r === b && q % 2) ? q + 1 : q }
export function report(transactions, month) {
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: { code: "bad-month", at: null } }
  const [y, m] = month.split("-").map(Number), from = new Date(Date.UTC(y, m - 2, 25)).toISOString().slice(0, 10), to = `${month}-24`, days = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
  const all = transactions.filter((t) => t.kind !== "transfer" && t.date >= from && t.date <= to), title = `${names[m - 1]} ${y}`
  if (!all.length) return { ok: true, value: `${title}: nothing yet` }
  const by = {}; let spent = 0, came = 0
  for (const t of all) if (t.kind === "income") came += t.cents; else { spent -= t.cents; by[t.category ?? "other"] = (by[t.category ?? "other"] ?? 0) - t.cents }
  return { ok: true, value: [`${title}: ${euros(spent)} spent, ${euros(came)} came in`, `Per day: ${euros(even(spent, days))}`, ...Object.entries(by).filter(([, c]) => c > 0).sort(([a, x], [b, z]) => z - x || (a < b ? -1 : 1)).map(([c, x]) => `${c}: ${euros(x)}`)].join("\n") }
}
