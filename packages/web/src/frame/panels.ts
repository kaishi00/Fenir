// How wide the panels are, and whether the list is collapsed. Each device keeps its own.
import { useSyncExternalStore } from "react"
import { kept, store } from "../store.ts"

/** `list`: 0 for the normal width. */
export type Panels = { list: number; collapsed: boolean }
export const narrowest = 208, strip = 88
export const widest = () => Math.max(narrowest, Math.min(420, innerWidth - 560))
const normal = () => (innerWidth <= 1080 ? 220 : 252)

function read(): Panels {
  try {
    const x = JSON.parse(kept.get("fenir.panels")!)
    return { list: Number.isFinite(x.list) ? x.list : 0, collapsed: x.collapsed === true }
  } catch { return { list: 0, collapsed: false } }
}
export const panels = store<Panels>(read())
export const widthOf = (p: Panels) => (p.collapsed ? strip : Math.max(narrowest, Math.min(p.list || normal(), widest())))
/** The width now, which also depends on how wide the window is. */
export const useListWidth = () => useSyncExternalStore((f) => { addEventListener("resize", f); const off = panels.on(f); return () => { removeEventListener("resize", f); off() } }, () => widthOf(panels.get()))

export function resize(p: Partial<Panels>, keep = true): void {
  panels.set({ ...panels.get(), ...p })
  if (keep) kept.set("fenir.panels", JSON.stringify(panels.get()))
}
/** To this width. Much narrower than it can be collapses the list. */
export function dragTo(width: number): void {
  if (width < narrowest - 70) resize({ collapsed: true }, false)
  else resize({ collapsed: false, list: Math.round(Math.max(narrowest, Math.min(width, widest()))) }, false)
}
