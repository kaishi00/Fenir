export function settle(balances) {
  for (const [k, v] of Object.entries(balances)) if (!Number.isInteger(v)) return { ok: false, error: { code: "bad-balance", at: k } }
  const p = Object.entries(balances).filter(([, v]) => v), n = p.length, full = (1 << n) - 1, sum = new Array(full + 1).fill(0), best = new Array(full + 1).fill(0), via = new Array(full + 1).fill(-1)
  if (p.reduce((s, [, v]) => s + v, 0)) return { ok: false, error: { code: "not-even", at: null } }
  for (let m = 1; m <= full; m++) { const i = 31 - Math.clz32(m & -m); sum[m] = sum[m & (m - 1)] + p[i][1]; best[m] = -1; for (let j = 0; j < n; j++) if (m & (1 << j)) { const b = best[m ^ (1 << j)]; if (b > best[m]) { best[m] = b; via[m] = j } } if (!sum[m]) best[m]++ }
  const out = []; let group = []
  for (let m = full; m; m ^= 1 << via[m]) { group.push([...p[via[m]]]); if (!sum[m ^ (1 << via[m])]) { const a = group.filter((x) => x[1] < 0), b = group.filter((x) => x[1] > 0); while (a.length && b.length) { const c = Math.min(-a[0][1], b[0][1]); out.push({ from: a[0][0], to: b[0][0], cents: c }); a[0][1] += c; b[0][1] -= c; if (!a[0][1]) a.shift(); if (!b[0][1]) b.shift() } group = [] } }
  return { ok: true, value: out.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1)) }
}
