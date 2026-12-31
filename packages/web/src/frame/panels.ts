// How wide the panels are, and whether the list is collapsed. Each device keeps its own.
import { useSyncExternalStore } from "react"
import { kept, store } from "../store.ts"

/** `list`, `about` and `browser`: 0 for the normal width. `open`: whether something stands beside a chat, and `shows` says what. */
export type Panels = { list: number; collapsed: boolean; about: number; browser: number; open: boolean; shows: "about" | "browser" }
export const narrowest = 208, strip = 88
export const widest = () => Math.max(narrowest, Math.min(420, innerWidth - 560))
const normal = () => (innerWidth <= 1080 ? 220 : 252)

function read(): Panels {
  try {
    const x = JSON.parse(kept.get("fenir.panels")!)
    return { list: Number.isFinite(x.list) ? x.list : 0, collapsed: x.collapsed === true, about: Number.isFinite(x.about) ? x.about : 0, browser: Number.isFinite(x.browser) ? x.browser : 0, open: false, shows: "about" }
  } catch { return { list: 0, collapsed: false, about: 0, browser: 0, open: false, shows: "about" } }
}
export const panels = store<Panels>(read())
export const widthOf = (p: Panels) => (p.collapsed ? strip : Math.max(narrowest, Math.min(p.list || normal(), widest())))
export const aboutLeast = 260
/** A page needs more room than what is known about a bot. */
export const aboutMost = () => { const p = panels.get(), room = innerWidth - widthOf(p) - 380; return Math.max(aboutLeast, p.shows === "browser" ? Math.min(1300, room) : Math.min(520, room - 40)) }
export const aboutWidth = (p: Panels) => Math.max(aboutLeast, Math.min(p.shows === "browser" ? p.browser || Math.round((innerWidth - widthOf(p)) * 0.58) : p.about || 340, aboutMost()))
const watch = (of: (p: Panels) => number) => useSyncExternalStore((f) => { addEventListener("resize", f); const off = panels.on(f); return () => { removeEventListener("resize", f); off() } }, () => of(panels.get()))
export const useAboutWidth = () => watch(aboutWidth)
/** The width now, which also depends on how wide the window is. */
export const useListWidth = () => watch(widthOf)

export function resize(p: Partial<Panels>, keep = true): void {
  panels.set({ ...panels.get(), ...p })
  if (keep) kept.set("fenir.panels", JSON.stringify(panels.get()))
}
/** To this width. Much narrower than it can be collapses the list. */
export function dragTo(width: number): void {
  if (width < narrowest - 70) resize({ collapsed: true }, false)
  else resize({ collapsed: false, list: Math.round(Math.max(narrowest, Math.min(width, widest()))) }, false)
}
