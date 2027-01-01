// How wide the panels are, and whether the list is collapsed. Each device keeps its own.
import { useSyncExternalStore } from "react"
import { kept, store } from "../store.ts"

/** `list`, `about` and `browser`: 0 for the normal width. `open`: what stands beside a chat: what is known about it, its bot's tasks, or its bot's browser. */
export type Panels = { list: number; collapsed: boolean; about: number; browser: number; open: "" | "profile" | "tasks" | "browser" }
export const narrowest = 208, strip = 88
export const widest = () => Math.max(narrowest, innerWidth - 560)
const normal = () => (innerWidth <= 1080 ? 220 : 252)

function read(): Panels {
  try {
    const x = JSON.parse(kept.get("fenir.panels")!)
    return { list: Number.isFinite(x.list) ? x.list : 0, collapsed: x.collapsed === true, about: Number.isFinite(x.about) ? x.about : 0, browser: Number.isFinite(x.browser) ? x.browser : 0, open: "" }
  } catch { return { list: 0, collapsed: false, about: 0, browser: 0, open: "" } }
}
export const panels = store<Panels>(read())
export const aboutLeast = 260
/** A chat needs so much. With a panel beside it the panel gives way first, and then the list folds, until there is room again. */
const chatLeast = 340
const wide = (p: Panels) => Math.max(narrowest, Math.min(p.list || normal(), widest()))
export const widthOf = (p: Panels) => (p.collapsed || (p.open && innerWidth - wide(p) - aboutLeast < chatLeast) ? strip : wide(p))
/** As wide as the chat leaves room for. */
export const aboutMost = () => Math.max(aboutLeast, innerWidth - widthOf(panels.get()) - chatLeast)
export const aboutWidth = (p: Panels) => Math.max(aboutLeast, Math.min(p.open === "browser" ? p.browser || Math.round((innerWidth - widthOf(p)) * 0.58) : p.about || 340, aboutMost()))
const watch = (of: (p: Panels) => number) => useSyncExternalStore((f) => { addEventListener("resize", f); const off = panels.on(f); return () => { removeEventListener("resize", f); off() } }, () => of(panels.get()))
export const useAboutWidth = () => watch(aboutWidth)
/** The width now, which also depends on how wide the window is. */
export const useListWidth = () => watch(widthOf)

export function resize(p: Partial<Panels>, keep = true): void {
  panels.set({ ...panels.get(), ...p })
  if (keep) kept.set("fenir.panels", JSON.stringify(panels.get()))
}
/** The panel, to this width. Much narrower than it can be closes it. */
export function dragPanel(width: number): void {
  const p = panels.get(), of = p.open === "browser" ? "browser" : "about"
  if (width < aboutLeast - 90) resize({ open: "" }, false)
  else if (p.open) resize({ [of]: Math.round(Math.max(aboutLeast, Math.min(width, aboutMost()))) }, false)
}
/** To this width. Much narrower than it can be collapses the list. */
export function dragTo(width: number): void {
  if (width < narrowest - 70) resize({ collapsed: true }, false)
  else resize({ collapsed: false, list: Math.round(Math.max(narrowest, Math.min(width, widest()))) }, false)
}
