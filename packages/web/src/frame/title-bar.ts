// The color behind the system's buttons, where a page goes up to the top edge of its window (title-bar.css). It is that
// of whatever lies there: a bot's header, a panel, the plain page. Under a title bar it is the page's, light or dark.
import { look } from "../look/look.ts"
import { getting } from "../me.ts"
import { media } from "../store.ts"

type Overlay = EventTarget & { readonly visible: boolean; getTitlebarAreaRect(): DOMRect }
const overlay = (navigator as { windowControlsOverlay?: Overlay }).windowControlsOverlay
const app = (globalThis as { fenirApp?: { marks?(dark: boolean): void } }).fenirApp
const installed = media("(display-mode: standalone), (display-mode: window-controls-overlay)")
const clear = "rgba(0, 0, 0, 0)"

/** Nothing where only the veil of something open lies: then it stays as it was. */
function there(): string | undefined {
  if (!overlay?.visible) return getComputedStyle(document.body).backgroundColor
  const left = overlay.getTitlebarAreaRect().x > 0, x = left ? 1 : innerWidth - 2, y = 2
  for (let e = document.elementFromPoint(x, y); e; e = e.parentElement) {
    if (e instanceof HTMLDialogElement) { const r = e.getBoundingClientRect(); if (x < r.left || x > r.right || y < r.top) return undefined }
    const { backgroundColor } = getComputedStyle(e)
    if (backgroundColor !== clear) return backgroundColor
  }
  return getComputedStyle(document.body).backgroundColor
}
/** Whether dark signs can be read on it. Every color here is written as rgb. */
export function isPale(color: string): boolean {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map((n) => { const v = Number(n) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18
}

let last = "", until = 0, runs = false
function step(): void {
  const color = there()
  if (color && color !== last) {
    last = color
    let meta = document.querySelector<HTMLMetaElement>("meta[name=theme-color]")
    if (!meta) { meta = document.createElement("meta"); meta.name = "theme-color"; document.head.append(meta) }
    meta.content = color
    app?.marks?.(isPale(color))
  }
  runs = performance.now() < until
  if (runs) requestAnimationFrame(step)
}
/** Something there may have changed. Colors fade and panels slide, so it follows them for a moment. */
export function followTop(): void {
  if (!overlay?.visible && !installed.matches) return
  until = performance.now() + 700
  if (!runs) { runs = true; requestAnimationFrame(step) }
}
export function keepTop(): void {
  followTop()
  for (const s of [look, getting]) s.on(followTop)
  installed.on(followTop)
  overlay?.addEventListener("geometrychange", followTop)
  document.addEventListener("toggle", followTop, true) // a dialog that opens or closes, such as a picture over everything
}
