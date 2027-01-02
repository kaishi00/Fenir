// The look each person picked. It stays on this device, and nobody else sees it.
import { kept, media, store } from "../store.ts"
import { colorsOf, firstLook, paint, readLook, type Look } from "./schemes.ts"
import { wearSize } from "./size.ts"

export const look = store<Look>(firstLook)

const light = media("(prefers-color-scheme: light)")
export const isLight = (l: Look) => l.brightness === "light" || (l.brightness === "auto" && light.matches)
/** The two colors that the moving mark is drawn in, and undefined for Fenir's own. */
export function inkOf(l: Look): { turn: string; work: string } | undefined {
  const c = colorsOf(l)
  return l.scheme === "Fenir" ? undefined : { turn: (isLight(l) && c.turnInLight) || c.turn, work: c.work }
}

let owner = ""
/** Puts on this person's look, or Fenir's own if nobody is signed in. */
export function wear(person: string | undefined): void {
  if (owner === (person ?? "") && owner) return // it is on already, also where it couldn't be saved
  owner = person ?? ""
  look.set(owner ? readLook(kept.get(`fenir.look.${owner}`)) : firstLook)
  put()
  wearSize(owner)
}
export function change(next: Look): void {
  if (owner) kept.set(`fenir.look.${owner}`, JSON.stringify(next))
  look.set(next)
  put()
}

function put(): void {
  const l = look.get(), root = document.documentElement, own = l.scheme === "Fenir"
  const colors = { light: own ? {} : paint(colorsOf(l), true), dark: own ? {} : paint(colorsOf(l), false) }
  const brightness = isLight(l) ? "light" : "dark", turned = root.dataset.brightness !== brightness
  // From dark to light at once: halfway, words and page would have the same color.
  if (turned) root.dataset.turned = ""
  root.dataset.brightness = brightness
  root.dataset.corners = l.corners
  for (const name of Object.keys(paint(colorsOf(l), false))) root.style.removeProperty(name)
  for (const [name, value] of Object.entries(isLight(l) ? colors.light : colors.dark)) root.style.setProperty(name, value)
  if (turned) { getComputedStyle(root).getPropertyValue("--bg"); delete root.dataset.turned }
  // For early.js, the next time Fenir is opened here.
  if (owner) kept.set("fenir.paint", JSON.stringify({ brightness: l.brightness, corners: l.corners, ...colors }))
  else kept.drop("fenir.paint")
}
light.on(() => { look.set({ ...look.get() }); put() }) // the pictures of the schemes and the mark follow too
