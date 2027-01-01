/** The strongest color of a picture, made light enough for dark words, as "#rrggbb". The phone app finds it the same way (BotColor.swift). `rgba`: of 32 by 32 pixels. */
export function strongest(rgba: ArrayLike<number>): string {
  const hues = Array.from({ length: 18 }, () => ({ weight: 0, hue: 0, strength: 0 }))
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue
    const r = rgba[i]! / 255, g = rgba[i + 1]! / 255, b = rgba[i + 2]! / 255, most = Math.max(r, g, b), spread = most - Math.min(r, g, b)
    if (spread < .08) continue
    const hue = ((most === r ? (g - b) / spread + 6 : most === g ? (b - r) / spread + 2 : (r - g) / spread + 4) % 6) * 60, weight = spread * spread * (.3 + most), h = hues[Math.floor(hue / 20) % 18]!
    h.weight += weight
    h.hue += weight * hue
    h.strength += (weight * spread) / most
  }
  const top = hues.reduce((a, b) => (b.weight > a.weight ? b : a))
  if (top.weight < 4) return "#c3cbe0" // black and white, or nearly
  const hue = top.hue / top.weight, strong = Math.min(.86, Math.max(.42, top.strength / top.weight)), light = .72
  const part = (n: number) => { const k = (n + hue / 30) % 12; return Math.round((light - strong * (1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0") }
  return `#${part(0)}${part(8)}${part(4)}`
}
