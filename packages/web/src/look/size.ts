// How large everything is, how large the words are, and how wide a chat gets. Each person has their own, and it stays on
// this device, since a large screen and a small one want different sizes.
//
// All of it is made larger by CSS's zoom on the root. What a browser then tells of a place on the screen (a rect, the
// pointer, the window) is in the screen's pixels, and what a style is given is in the app's. So whatever turns one into
// the other goes through rectOf, pointOf and room here, and a style divides vw and vh by --zoom. test/size.test.ts
// finds what doesn't.
import { kept, media, store } from "../store.ts"

export type Width = "narrow" | "room" | "full"
/** `all` and `text` in percent. */
export type Size = { all: number; text: number; chat: Width }
export const allSizes = [80, 90, 100, 110, 125, 150, 175, 200, 250, 300], textSizes = [80, 90, 100, 110, 125, 150, 175, 200]
export const firstSize: Size = { all: 100, text: 100, chat: "room" }
export const size = store<Size>(firstSize)

/** What was saved here, and the usual for what can't be read. */
export function readSize(saved: string | null): Size {
  let x: any
  try { x = JSON.parse(saved ?? "null") } catch { /* as if there were none */ }
  return { all: allSizes.includes(x?.all) ? x.all : 100, text: textSizes.includes(x?.text) ? x.text : 100, chat: ["narrow", "room", "full"].includes(x?.chat) ? x.chat : "room" }
}
/** As large as it can be in a window this wide. More than that, and a computer would get the page of a phone without its styles, or a phone one that doesn't fit. early.js does the same. */
export const fitting = (all: number, wide: number): number => Math.min(all / 100, Math.max(1, wide / (wide <= 760 ? 320 : 761)))

const narrow = media("(max-width: 760px)")
let zoom = 1, owner = ""
export const zoomNow = (): number => zoom
/** How many of what the browser tells are one of the app's. Older browsers tell it in the app's own. */
let told = 1
/** The window, in the app's pixels. */
export const room = (): { width: number; height: number } => ({ width: innerWidth / zoom, height: innerHeight / zoom })
/** Where it is in the window, in the app's pixels. */
export function rectOf(e: Element): DOMRect {
  const r = e.getBoundingClientRect()
  return told === 1 ? r : new DOMRect(r.x / told, r.y / told, r.width / told, r.height / told)
}
export const pointOf = (e: { clientX: number; clientY: number }): { x: number; y: number } => ({ x: e.clientX / told, y: e.clientY / told })

function put(): void {
  const { all, text, chat } = size.get(), root = document.documentElement, next = fitting(all, narrow.matches ? Math.min(innerWidth, 760) : Math.max(innerWidth, 761)), same = next === zoom
  zoom = next
  // The style is left alone where nothing was chosen, so that the browser's own size of text counts.
  root.style.setProperty("--zoom", `${zoom}`)
  root.style.zoom = zoom === 1 ? "" : `${zoom}`
  root.style.fontSize = text === 100 ? "" : `${text}%`
  root.dataset.chat = chat
  told = zoom === 1 || !root.offsetWidth || Math.abs(root.getBoundingClientRect().width / root.offsetWidth - 1) < 0.01 ? 1 : zoom
  if (!same) dispatchEvent(new Event("resize")) // there is more room now, or less
}
/** Puts on this person's sizes, or the usual ones if nobody is signed in. */
export function wearSize(person: string): void {
  owner = person
  size.set(person ? readSize(kept.get(`fenir.size.${person}`)) : firstSize)
  saved()
}
export function resizeTo(part: Partial<Size>): void {
  size.set({ ...size.get(), ...part })
  if (owner) kept.set(`fenir.size.${owner}`, JSON.stringify(size.get()))
  saved()
}
function saved(): void {
  put()
  // For early.js, the next time Fenir is opened here.
  if (owner) kept.set("fenir.sized", JSON.stringify(size.get()))
  else kept.drop("fenir.sized")
}
addEventListener("resize", () => { if (size.get().all !== 100) put() })
