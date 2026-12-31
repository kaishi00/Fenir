const inMonth = (d, month) => { let [y, m, day] = d.split("-").map(Number); if (day >= 25 && ++m > 12) { m = 1; y++ } return `${y}-${String(m).padStart(2, "0")}` === month }
const even = (a, b) => { const q = Math.floor(a / b), r = 2 * (a - q * b); return r > b || (r === b && q % 2) ? q + 1 : q }
const isMonth = (m) => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)
export function budget(transactions, limits, month) {
  if (!isMonth(month)) return { ok: false, error: { code: "bad-month", at: null } }
  for (const c of Object.keys(limits)) if (!Number.isInteger(limits[c]) || limits[c] <= 0) return { ok: false, error: { code: "bad-limit", at: c } }
  const spent = {}
  for (const c of Object.keys(limits)) spent[c] = 0
  for (const t of transactions) if ((t.kind === "payment" || t.kind === "refund") && inMonth(t.date, month)) spent[t.category ?? "other"] = (spent[t.category ?? "other"] ?? 0) - t.cents
  return { ok: true, value: Object.keys(spent).sort().map((category) => { const limit = limits[category] ?? null, s = spent[category] || 0; return { category, spent: s, limit, percent: limit === null ? null : even(s * 100, limit), over: limit !== null && s > limit } }) }
}
