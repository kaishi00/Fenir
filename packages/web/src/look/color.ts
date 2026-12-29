// The arithmetic behind the color schemes, in OKLCH: lightness, how strong the color is, and its hue in degrees.
export type Lch = [light: number, strong: number, hue: number]

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

export function lch(hex: string): Lch {
  const [r, g, b] = channels(hex).map(linear) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(x, y), ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360]
}

function rgb([light, strong, hue]: Lch): number[] {
  const x = strong * Math.cos((hue * Math.PI) / 180), y = strong * Math.sin((hue * Math.PI) / 180)
  const l = (light + 0.3963377774 * x + 0.2158037573 * y) ** 3, m = (light - 0.1055613458 * x - 0.0638541728 * y) ** 3, s = (light - 0.0894841775 * x - 1.291485548 * y) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
}

/** The color, or the strongest one like it that a screen can show. */
export function hex(light: number, strong: number, hue: number): string {
  const l = Math.min(1, Math.max(0, light))
  let c = strong, v = rgb([l, c, hue])
  while (c > 0.002 && v.some((x) => x < -0.002 || x > 1.002)) v = rgb([l, (c *= 0.94), hue])
  return `#${v.map((x) => Math.round(255 * gamma(Math.min(1, Math.max(0, x)))).toString(16).padStart(2, "0")).join("")}`
}

export function contrast(a: string, b: string): number {
  const [x, y] = [a, b].map((c) => { const [r, g, u] = channels(c).map(linear) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * u + 0.05 }) as [number, number]
  return x > y ? x / y : y / x
}

/** The same color, made as much lighter or darker as it takes to have this contrast on `on`. */
export function readable(color: string, on: string, least: number, way: "lighter" | "darker"): string {
  const [light, strong, hue] = lch(color)
  let now = color
  for (let i = 1; i <= 60 && contrast(now, on) < least; i++) now = hex(light + (way === "lighter" ? 0.015 : -0.015) * i, strong, hue)
  return now
}
