import { isDay, readAmount } from "./money.js"
const kinds = { Lastschrift: "payment", Kartenzahlung: "payment", Gehalt: "income", Gutschrift: "refund", Umbuchung: "transfer" }
export function parseStatement(text) {
  const bad = (code, at) => ({ ok: false, error: { code, at } })
  if (typeof text !== "string") return bad("bad-header", 1)
  const lines = text.split(/\r?\n/), n = {}, all = []
  if (lines[0] !== "Date;Text;Amount;Type") return bad("bad-header", 1)
  for (const [i, line] of lines.entries()) {
    if (!i || !line.trim()) continue
    const f = line.split(";"), m = /^(\d\d)\.(\d\d)\.(\d{4})$/.exec(f[0]), date = m && `${m[3]}-${m[2]}-${m[1]}`, cents = readAmount((f[2] ?? "").trim()), kind = Object.hasOwn(kinds, (f[3] ?? "").trim()) ? kinds[f[3].trim()] : undefined
    if (f.length !== 4 || !date || !isDay(date) || cents === undefined || !kind) return bad("bad-line", i + 1)
    n[date] = (n[date] ?? 0) + 1
    all.push({ id: `${date}-${n[date]}`, date, payee: f[1].trim().replace(/\s+/g, " "), cents, kind, category: null })
  }
  return { ok: true, value: all.toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)) }
}
