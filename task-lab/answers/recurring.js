const monthOf = (d) => { let [y, m, day] = d.split("-").map(Number); if (day >= 25 && ++m > 12) { m = 1; y++ } return y * 12 + m - 1 }
const name = (n) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`
export function recurring(transactions) {
  const by = new Map()
  for (const t of transactions) if (t.kind === "payment") by.set(t.payee.toLowerCase(), [...(by.get(t.payee.toLowerCase()) ?? []), t])
  const out = []
  for (const all of by.values()) {
    const months = new Map()
    for (const t of all.toSorted((a, b) => (a.date < b.date ? -1 : 1))) months.set(monthOf(t.date), [...(months.get(monthOf(t.date)) ?? []), t])
    let run = [], best
    for (const m of [...months.keys()].sort((a, b) => a - b)) {
      const one = months.get(m)
      if (one.length !== 1) { run = []; continue }
      const goes = run.length && run.at(-1).m === m - 1 && Math.abs(one[0].cents - run[0].t.cents) * 10 <= Math.abs(run[0].t.cents)
      run = goes ? [...run, { m, t: one[0] }] : [{ m, t: one[0] }]
      if (run.length >= 3) best = run
    }
    if (best) out.push({ payee: best.at(-1).t.payee, cents: best.at(-1).t.cents, months: best.map((x) => name(x.m)) })
  }
  return out.sort((a, b) => (a.payee < b.payee ? -1 : 1))
}
