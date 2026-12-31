export function merge(known, fresh) {
  const key = (t) => JSON.stringify([t.date, t.payee.toLowerCase(), t.cents, t.kind]), n = new Map(), out = known.map((t) => ({ ...t })), ids = new Set(known.map((t) => t.id))
  for (const t of known) n.set(key(t), (n.get(key(t)) ?? 0) + 1)
  for (const t of fresh) {
    const k = key(t), left = n.get(k) ?? 0
    if (left > 0) { n.set(k, left - 1); continue }
    let id = t.id
    for (let i = 1; ids.has(id); i++) id = `${t.date}-${i}`
    ids.add(id); out.push({ ...t, id })
  }
  const no = (t) => Number(t.id.slice(t.id.lastIndexOf("-") + 1))
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : no(a) - no(b)))
}
