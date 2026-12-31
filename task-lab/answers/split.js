export function split(cents, weights) {
  const bad = (code, at) => ({ ok: false, error: { code, at } })
  if (!Number.isInteger(cents)) return bad("bad-amount", null)
  if (!Array.isArray(weights) || !weights.length) return bad("bad-weights", null)
  const i = weights.findIndex((w) => typeof w !== "number" || !Number.isFinite(w) || w < 0)
  if (i >= 0) return bad("bad-weights", i)
  const sum = weights.reduce((a, b) => a + b, 0), sign = cents < 0 ? -1 : 1, n = Math.abs(cents)
  if (!sum) return bad("bad-weights", null)
  const exact = weights.map((w) => (n * w) / sum), parts = exact.map(Math.floor)
  let left = n - parts.reduce((a, b) => a + b, 0)
  for (const { i } of exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => (Math.abs(b.r - a.r) < 1e-9 ? a.i - b.i : b.r - a.r))) if (left-- > 0) parts[i]++
  return { ok: true, value: parts.map((p) => p * sign || 0) }
}
