// How wide the panels are, and whether the list is collapsed. Each device keeps its own.
import { useSyncExternalStore } from "react"
import { app, chatIn } from "../chats/state.ts"
import { onPhone } from "../motion.ts"
import { forTab, go, linkTo, place } from "../places.ts"
import { noStep, watchSide } from "../steps.ts"
import { kept, store } from "../store.ts"
import { find, saveAlso, work } from "./tabs.ts"
import { room } from "../look/size.ts"

/** `list`, `about`, `browser`, `changes` and `beside`: 0 for the normal width. `open`: what stands beside a chat: what is known about it, its bot's tasks, its bot's browser, or what a task changed. Or one task, which stands beside any page, as do its changes where they took its place: then `task` says which. */
export type Panels = { list: number; /** The person opened it where it had folded for a panel or for several pages. That holds until there is another panel, or more or fewer pages. */ held?: boolean; collapsed: boolean; about: number; browser: number; changes: number; beside: number; open: "" | "profile" | "tasks" | "browser" | "changes" | "task"; task?: string | undefined }
export const narrowest = 208, strip = 88
export const widest = () => Math.max(narrowest, room().width - 560)
const normal = () => (room().width <= 1080 ? 220 : 252)

function read(): Panels {
  try {
    const x = JSON.parse(kept.get("fenir.panels")!)
    return { list: Number.isFinite(x.list) ? x.list : 0, collapsed: x.collapsed === true, about: Number.isFinite(x.about) ? x.about : 0, browser: Number.isFinite(x.browser) ? x.browser : 0, changes: Number.isFinite(x.changes) ? x.changes : 0, beside: Number.isFinite(x.beside) ? x.beside : 0, open: "" }
  } catch { return { list: 0, collapsed: false, about: 0, browser: 0, changes: 0, beside: 0, open: "" } }
}
export const panels = store<Panels>(read())
export const aboutLeast = 260
/** A chat needs so much. With a panel beside it the panel gives way first, and then the list folds, until there is room again. */
export const chatLeast = 340
const least = () => chatLeast * Math.min(2, work.get().panes.length) // more of them go sideways where they don't fit
/** Whether the panel is there now. One that belongs to a chat stays open for the next while another page is shown. */
export function beside(p: Panels): boolean {
  const now = place.get(), a = app.get(), chat = now.id === "chat" ? chatIn(a, now.chat) : undefined
  if (p.open === "task") return p.task !== undefined && !find({ id: "chat", chat: p.task })
  if (p.open === "changes") return !!(p.task === undefined ? chat : chatIn(a, p.task))?.task?.code
  return !!p.open && !!chat && (p.open !== "browser" || !!a.data.bots[chat.bot]?.browser)
}
const wide = (p: Panels) => Math.max(narrowest, Math.min(p.list || normal(), widest()))
export const widthOf = (p: Panels) => (p.collapsed || (!p.held && ((beside(p) && room().width - wide(p) - aboutLeast < least()) || (work.get().panes.length > 1 && room().width - wide(p) < least()))) ? strip : wide(p))
/** With several pages there can be no room left for the panel. Then it lies over them. */
export const lies = () => !onPhone() && work.get().panes.length > 1 && room().width - strip - aboutLeast < least()
/** Which width counts for what is open. */
export const sized = (p: Panels) => (p.open === "browser" || p.open === "changes" ? p.open : p.open === "task" ? "beside" : "about")
/** As wide as the page beside it leaves room for. */
export const aboutMost = () => Math.max(aboutLeast, lies() ? room().width - strip - 60 : room().width - widthOf(panels.get()) - least())
export const aboutWidth = (p: Panels, half = Math.round((room().width - widthOf(p)) * 0.58)) => Math.max(aboutLeast, Math.min(p[sized(p)] || { browser: half, changes: half, beside: 440, about: 340 }[sized(p)], aboutMost()))
const watch = <T,>(of: (p: Panels) => T) => useSyncExternalStore((f) => { addEventListener("resize", f); const off = [panels.on(f), work.on(f)]; return () => { removeEventListener("resize", f); for (const x of off) x() } }, () => of(panels.get()))
export const useAboutWidth = () => watch((p) => aboutWidth(p))
/** The width now, which also depends on how wide the window is. */
export const useListWidth = () => watch(widthOf)
export const useLies = () => watch(lies)
let pages = work.get().panes.length
work.on(() => { if (pages === (pages = work.get().panes.length)) return; if (panels.get().held) resize({ held: false }, false) })
panels.on(() => { const { open, task } = panels.get(); saveAlso({ task: open === "task" || open === "changes" ? task : undefined }) })

export function resize(p: Partial<Panels>, keep = true): void {
  panels.set({ ...panels.get(), ...(p.open === undefined ? {} : { held: false }), ...p })
  if (!keep) return
  const { task: _, open: __, held: ___, ...widths } = panels.get() // which task it was is nobody's business who comes after
  kept.set("fenir.panels", JSON.stringify(widths))
}
/** The same where it goes with the page, and nobody asked for it. */
export const follow = (p: Partial<Panels>): void => noStep(() => resize(p, false))
watchSide({
  get: () => { const { open, task } = panels.get(); return { open, ...(task !== undefined && (open === "task" || open === "changes") ? { task } : {}) } },
  show: ({ open, task }) => resize({ open: open as Panels["open"], task }, false),
  on: panels.on,
})
/** What was pressed to open a task, where the focus goes back to. */
export const opener: { from: Element | null } = { from: null }
/** Beside what one is looking at, so that it goes on there. On a phone it is the page, and where it is open in a tab already, that is shown. */
export function openTask(task: string, by: Element | null = document.activeElement): void {
  if (onPhone() || find({ id: "chat", chat: task })) { go({ id: "chat", chat: task }); return }
  // What was pressed in the list of tasks goes with it, but not what opened that.
  if (!by?.closest(".side")) opener.from = by
  else if (panels.get().open === "tasks") opener.from = document.querySelector('[data-on] .top [data-panel="tasks"]')
  resize({ open: "task", task }, false)
}
/** What a task changed: beside the task where that is the page, and in the panel in place of the task. From elsewhere, such as Home, the task becomes the page. */
export function openChanges(task: string): void {
  const now = place.get(), p = panels.get(), page = now.id === "chat" && now.chat === task, there = !page && p.open === "task" && p.task === task && beside(p)
  if (!page && !there) go({ id: "chat", chat: task })
  resize({ open: "changes", task: there ? task : undefined }, false)
}
export function linkToTask(task: string): ReturnType<typeof linkTo> {
  const link = linkTo({ id: "chat", chat: task })
  return { ...link, onClick: (e) => { if (forTab(e) || e.shiftKey) { link.onClick(e); return } e.preventDefault(); openTask(task, e.currentTarget) } }
}
/** What opens the list, as wide as it was or this wide, also where it folded or would fold by itself. */
const opens = (list = panels.get().list): Partial<Panels> => { const p = { ...panels.get(), collapsed: false, list }; return { collapsed: false, list, held: p.held || widthOf(p) === strip } }
export const openList = (list?: number) => resize(opens(list))
export const turnList = () => (widthOf(panels.get()) === strip ? openList() : resize({ collapsed: true, held: false }))
/** The panel, to this width. Much narrower than it can be closes it, and then it opens again as wide as it was. */
export function dragPanel(width: number, before: Panels): void {
  const p = panels.get(), of = sized(p)
  if (width < aboutLeast - 90) resize({ open: "", [of]: before[of] }, false)
  else if (p.open) resize({ [of]: Math.round(Math.max(aboutLeast, Math.min(width, aboutMost()))) }, false)
}
/** To this width. Much narrower than it can be collapses the list. */
export function dragTo(width: number): void {
  if (width >= narrowest - 70) resize(opens(Math.round(Math.max(narrowest, Math.min(width, widest())))), false)
  else if (widthOf(panels.get()) !== strip) resize({ collapsed: true, held: false }, false)
}
