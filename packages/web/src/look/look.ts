// The look each person picked. It stays on this device, and nobody else sees it.
import { kept, store } from "../store.ts"
import { colorsOf, firstLook, paint, readLook, type Look } from "./schemes.ts"

export const look = store<Look>(firstLook)
/** The two colors that the moving mark is drawn in, and undefined for Fenir's own. */
export const inkOf = (l: Look) => (l.scheme === "Fenir" ? undefined : { turn: colorsOf(l).turn, work: colorsOf(l).work })

const light = matchMedia("(prefers-color-scheme: light)")
export const isLight = (l: Look) => l.brightness === "light" || (l.brightness === "auto" && light.matches)

let owner = ""
/** Puts on this person's look, or Fenir's own if nobody is signed in. */
export function wear(person: string | undefined): void {
  owner = person ?? ""
  look.set(owner ? readLook(kept.get(`fenir.look.${owner}`)) : firstLook)
  put()
}
export function change(next: Look): void {
  if (owner) kept.set(`fenir.look.${owner}`, JSON.stringify(next))
  look.set(next)
  put()
}

function put(): void {
  const l = look.get(), root = document.documentElement, own = l.scheme === "Fenir"
  const colors = { light: own ? {} : paint(colorsOf(l), true), dark: own ? {} : paint(colorsOf(l), false) }
  root.dataset.brightness = isLight(l) ? "light" : "dark"
  root.dataset.corners = l.corners
  for (const name of Object.keys(paint(colorsOf(l), false))) root.style.removeProperty(name)
  for (const [name, value] of Object.entries(isLight(l) ? colors.light : colors.dark)) root.style.setProperty(name, value)
  // For early.js, the next time Fenir is opened here.
  if (owner) kept.set("fenir.paint", JSON.stringify({ brightness: l.brightness, corners: l.corners, ...colors }))
  else kept.drop("fenir.paint")
}
light.addEventListener("change", put)
