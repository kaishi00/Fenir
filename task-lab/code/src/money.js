// Helpers for money and for dates. All amounts are integer cents.

/** "-1.234,56" -> -123456. Undefined if it isn't an amount. */
export function readAmount(text) {
  const m = /^(-?)(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})$/.exec(text)
  return m ? (m[1] ? -1 : 1) * (Number(m[2].replaceAll(".", "")) * 100 + Number(m[3])) || 0 : undefined
}

/** -123456 -> "-1.234,56 €" */
export function euros(cents) {
  const n = Math.abs(cents), whole = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+$)/g, ".")
  return `${cents < 0 ? "-" : ""}${whole},${String(n % 100).padStart(2, "0")} €`
}

/** Whether a text is a real day, such as 2026-02-28. */
export function isDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === text
}

/** Orders transactions by date, then by id. Gives a new list. */
export const inOrder = (transactions) => transactions.toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
