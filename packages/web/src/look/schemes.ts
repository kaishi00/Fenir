// A color scheme is three colors. All the others are worked out from those, and kept readable.
import { contrast, hex, lch, readable } from "./color.ts"

/** `turn`: what is yours to press or waits for you. `work`: Fenir at work. */
export type Colors = { back: string; turn: string; work: string }
export type Corners = "cut" | "round" | "square"
export type Look = { scheme: string; own: Colors; brightness: "auto" | "dark" | "light"; corners: Corners }

export const schemes: Record<string, Colors & { turnInLight?: string }> = {
  Fenir: { back: "#080b14", turn: "#9982ff", work: "#55caff" },
  Ember: { back: "#15100c", turn: "#ffb35c", work: "#f57f9f" },
  Moss: { back: "#0a120e", turn: "#cfe36a", work: "#58d3b0" },
  Rosé: { back: "#140c13", turn: "#ff9ac4", work: "#9fb0ff" },
  Graphite: { back: "#0e0f11", turn: "#f0f1f4", work: "#8fa6c4", turnInLight: "#3a4150" },
}
export const ownScheme = "Yours"
export const firstLook: Look = { scheme: "Fenir", own: { back: "#0b1216", turn: "#ffc46b", work: "#6fd6e8" }, brightness: "auto", corners: "cut" }

export const colorsOf = (look: Look): Colors & { turnInLight?: string } => (look.scheme === ownScheme ? look.own : (schemes[look.scheme] ?? schemes.Fenir!))

/** How far apart two colors look. */
export function between(a: string, b: string): number {
  const [x, y] = [a, b].map((color) => { const [l, s, h] = lch(color); return [l, s * Math.cos((h * Math.PI) / 180), s * Math.sin((h * Math.PI) / 180)] }) as [number[], number[]]
  return Math.hypot(...x.map((v, i) => v - y[i]!))
}
/** Amber, or what is next to it where a scheme's own colors look like that. */
const broken = ["#ffb454", "#efe769", "#c9e265", "#ff8f7e"]

/** The values for colors.css. */
export function paint(c: Colors & { turnInLight?: string }, light: boolean): Record<string, string> {
  const [, tint, hue] = lch(c.back), k = Math.min(tint, 0.035), of = (l: number, more: number) => hex(l, k * more, hue)
  const base = light
    ? { "--bg": of(0.972, 0.35), "--raised": of(0.938, 0.6), "--raised-more": of(0.898, 0.9), "--edge": of(0.815, 1.3), "--ink": of(0.19, 1.2), "--muted": of(0.44, 1.6) }
    : { "--bg": of(0.155, 0.8), "--raised": of(0.21, 1.2), "--raised-more": of(0.268, 1.6), "--edge": of(0.37, 2.1), "--ink": of(0.955, 0.4), "--muted": of(0.735, 1.3) }
  const way = light ? "darker" : "lighter", bg = base["--bg"], under = base["--raised-more"]
  const turnFrom = (light && c.turnInLight) || c.turn, [tl, tc, th] = lch(turnFrom), [wl, wc, wh] = lch(c.work)
  // Buttons may be pale on a light page, since what is on them is what has to be read.
  const turn = readable(turnFrom, bg, light ? 1.6 : 4.5, way), work = readable(c.work, bg, light ? 1.6 : 4.5, way)
  const on = (color: string) => {
    const dark = contrast(color, "#080b14"), white = contrast(color, "#ffffff")
    if (Math.max(dark, white) >= 4.5) return dark >= white ? "#080b14" : "#ffffff"
    return contrast(color, "#000000") >= 4.5 ? "#000000" : "#ffffff" // a color in the middle, where only black is enough
  }
  // Away from the color of the words on it, so that it is as readable under the pointer.
  const hover = hex(lch(turn)[0] + (on(turn) === "#ffffff" ? -0.06 : 0.06), lch(turn)[1] * 0.85, th)
  const turnText = readable(hex(tl + (light ? -0.12 : 0.06), tc, th), under, 4.5, way), workText = readable(hex(wl + (light ? -0.2 : 0.02), wc, wh), under, 4.5, way)
  const far = (color: string) => Math.min(between(color, turnText), between(color, workText)), wrong = broken.map((color) => readable(color, under, 4.5, way))
  return {
    ...base,
    "--turn": turn, "--turn-hover": hover, "--on-turn": on(turn), "--turn-text": turnText,
    "--work": work, "--on-work": on(work), "--work-text": workText,
    "--broken-text": wrong.find((color) => far(color) >= 0.08) ?? wrong.reduce((a, b) => (far(b) > far(a) ? b : a)),
    "--turn-1": hex(tl - 0.13, tc * 1.05, th - 8), "--turn-2": turnFrom, "--turn-3": hex(tl + 0.09, tc * 0.7, th + 6),
    "--work-1": hex(wl - 0.16, wc * 1.1, wh + 14), "--work-2": c.work, "--work-3": hex(wl + 0.1, wc * 0.7, wh - 8),
    "--field": light ? "#ffffff" : base["--raised"], "--menu": light ? "#ffffff" : base["--raised-more"], "--menu-pick": light ? base["--raised"] : base["--edge"],
  }
}

/** True if the two colors with a meaning can hardly be told apart. */
export function alike(c: Colors): boolean {
  return between(c.turn, c.work) < 0.09
}

const isColor = (x: unknown): x is string => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x)
const isColors = (x: any): x is Colors => isColor(x?.back) && isColor(x?.turn) && isColor(x?.work)
/** What was saved here, or Fenir's own look where it can't be read. */
export function readLook(saved: string | null): Look {
  let x: any
  try { x = JSON.parse(saved ?? "null") } catch { /* as if there were none */ }
  return {
    scheme: x?.scheme === ownScheme || (typeof x?.scheme === "string" && Object.hasOwn(schemes, x.scheme)) ? x.scheme : firstLook.scheme,
    own: isColors(x?.own) ? { back: x.own.back, turn: x.own.turn, work: x.own.work } : firstLook.own,
    brightness: ["auto", "dark", "light"].includes(x?.brightness) ? x.brightness : firstLook.brightness,
    corners: ["cut", "round", "square"].includes(x?.corners) ? x.corners : firstLook.corners,
  }
}

/** A scheme as a short text that people can send each other. */
export function asText(look: Look): string {
  const { back, turn, work } = colorsOf(look)
  return JSON.stringify({ background: back, yourTurn: turn, working: work, corners: look.corners }, null, 1)
}
export function fromText(text: string, look: Look): Look | undefined {
  let x: any
  try { x = JSON.parse(text) } catch { return undefined }
  const own = { back: x?.background, turn: x?.yourTurn, work: x?.working }
  if (!isColors(own)) return undefined
  // One of Fenir's own comes back as that one, with what it has besides the three colors.
  const known = Object.keys(schemes).find((name) => (Object.keys(own) as (keyof Colors)[]).every((k) => schemes[name]![k] === own[k].toLowerCase()))
  return { ...look, ...(known ? { scheme: known } : { scheme: ownScheme, own }), corners: ["cut", "round", "square"].includes(x.corners) ? x.corners : look.corners }
}
