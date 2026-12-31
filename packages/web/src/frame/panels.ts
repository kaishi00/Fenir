// How wide the panels are, and whether the list is collapsed. Each device keeps its own.
import { useSyncExternalStore } from "react"
import { app, chatIn } from "../chats/state.ts"
import { place } from "../places.ts"
import { kept, store } from "../store.ts"

/** `list`, `about`, `browser` and `changes`: 0 for the normal width. `open`: what stands beside a chat: what is known about it, its bot's tasks, its bot's browser, or what a task changed. */
export type Panels = { list: number; /** The person opened it where it had folded for a panel. That holds until the panel is closed or another opens. */ held?: boolean; collapsed: boolean; about: number; browser: number; changes: number; open: "" | "profile" | "tasks" | "browser" | "changes" }
export const narrowest = 208, strip = 88
export const widest = () => Math.max(narrowest, innerWidth - 560)
const normal = () => (innerWidth <= 1080 ? 220 : 252)

function read(): Panels {
  try {
    const x = JSON.parse(kept.get("fenir.panels")!)
    return { list: Number.isFinite(x.list) ? x.list : 0, collapsed: x.collapsed === true, about: Number.isFinite(x.about) ? x.about : 0, browser: Number.isFinite(x.browser) ? x.browser : 0, changes: Number.isFinite(x.changes) ? x.changes : 0, open: "" }
  } catch { return { list: 0, collapsed: false, about: 0, browser: 0, changes: 0, open: "" } }
}
export const panels = store<Panels>(read())
export const aboutLeast = 260
/** Which width counts for what is open. */
export const widthFor = (open: Panels["open"]) => (open === "browser" || open === "changes" ? open : "about")
/** A chat needs so much. With a panel beside it the panel gives way first, and then the list folds, until there is room again. */
const chatLeast = 340
/** Whether the panel is there now. It stays open for the next chat while another page is shown. */
export function beside(p: Panels): boolean {
  const now = place.get(), a = app.get(), chat = now.id === "chat" ? chatIn(a, now.chat) : undefined
  return !!p.open && !!chat && (p.open !== "browser" || !!a.data.bots[chat.bot]?.browser) && (p.open !== "changes" || !!chat.task?.code)
}
const wide = (p: Panels) => Math.max(narrowest, Math.min(p.list || normal(), widest()))
export const widthOf = (p: Panels) => (p.collapsed || (!p.held && beside(p) && innerWidth - wide(p) - aboutLeast < chatLeast) ? strip : wide(p))
/** As wide as the chat leaves room for. */
export const aboutMost = () => Math.max(aboutLeast, innerWidth - widthOf(panels.get()) - chatLeast)
export const aboutWidth = (p: Panels) => Math.max(aboutLeast, Math.min(p[widthFor(p.open)] || (widthFor(p.open) === "about" ? 340 : Math.round((innerWidth - widthOf(p)) * 0.58)), aboutMost()))
const watch = (of: (p: Panels) => number) => useSyncExternalStore((f) => { addEventListener("resize", f); const off = panels.on(f); return () => { removeEventListener("resize", f); off() } }, () => of(panels.get()))
export const useAboutWidth = () => watch(aboutWidth)
/** The width now, which also depends on how wide the window is. */
export const useListWidth = () => watch(widthOf)

export function resize(p: Partial<Panels>, keep = true): void {
  panels.set({ ...panels.get(), ...(p.open === undefined ? {} : { held: false }), ...p })
  if (keep) kept.set("fenir.panels", JSON.stringify(panels.get()))
}
/** What opens the list, as wide as it was or this wide, also where it folded or would fold by itself. */
const opens = (list = panels.get().list): Partial<Panels> => { const p = { ...panels.get(), collapsed: false, list }; return { collapsed: false, list, held: p.held || widthOf(p) === strip } }
export const openList = (list?: number) => resize(opens(list))
export const turnList = () => (widthOf(panels.get()) === strip ? openList() : resize({ collapsed: true, held: false }))
/** The panel, to this width. Much narrower than it can be closes it, and then it opens again as wide as it was. */
export function dragPanel(width: number, before: Panels): void {
  const p = panels.get(), of = widthFor(p.open)
  if (width < aboutLeast - 90) resize({ open: "", [of]: before[of] }, false)
  else if (p.open) resize({ [of]: Math.round(Math.max(aboutLeast, Math.min(width, aboutMost()))) }, false)
}
/** To this width. Much narrower than it can be collapses the list. */
export function dragTo(width: number): void {
  if (width >= narrowest - 70) resize(opens(Math.round(Math.max(narrowest, Math.min(width, widest())))), false)
  else if (widthOf(panels.get()) !== strip) resize({ collapsed: true, held: false }, false)
}
