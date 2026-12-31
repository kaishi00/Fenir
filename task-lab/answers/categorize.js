export const categorize = (transactions, rules) => transactions.map((t) => {
  if (t.kind === "transfer") return { ...t, category: null }
  if (t.category !== null && t.category !== undefined) return { ...t }
  const fit = rules.filter((r) => t.payee.toLowerCase().includes(r.match.toLowerCase())).sort((a, b) => b.match.length - a.match.length)[0]
  return { ...t, category: fit ? fit.category : "other" }
})
