// What is open: in one page or several beside each other, each with tabs of its own. The address is always that of the one used last.
import { onPhone } from "../motion.ts"
import { elsewhere, go, pathOf, place, placeOf, type Place } from "../places.ts"
import { atPage, stepsOf } from "../steps.ts"
import { store } from "../store.ts"

/** `part`: how wide it is, next to the others. */
export type Pane = { id: number; tabs: readonly Place[]; at: number; part: number }
/** `on`: which one was used last. */
export type Work = { panes: readonly Pane[]; on: number }
let count = 1
const pane = (tabs: Place[], part = 1): Pane => ({ id: count++, tabs, at: 0, part })
export const work = store<Work>({ panes: [pane([place.get()])], on: 0 })

/** Settings are one place, whichever of them shows. */
export const keyOf = (p: Place): string => (p.id === "settings" ? "/settings" : pathOf(p))
export const placeIn = (p: Pane): Place => p.tabs[p.at]!
const now = (): Pane => work.get().panes[work.get().on]!
/** Where it is open. What the page used last shows comes first. */
export function find(p: Place, w = work.get()): { pane: number; at: number } | undefined {
  for (const pane of [w.on, ...w.panes.keys()]) { const at = w.panes[pane]!.tabs.findIndex((t) => keyOf(t) === keyOf(p)); if (at >= 0) return { pane, at } }
  return undefined
}
const change = (w: Work, pane: number, to: Partial<Pane>): Work => ({ ...w, panes: w.panes.map((p, i) => (i === pane ? { ...p, ...to } : p)) })
/** Without that tab. A page without any goes, and the others get its room. */
function without(w: Work, pane: number, at: number): Work {
  const p = w.panes[pane]!, tabs = p.tabs.filter((_, i) => i !== at)
  if (!tabs.length && w.panes.length > 1) return { panes: w.panes.filter((_, i) => i !== pane), on: w.on > pane ? w.on - 1 : Math.min(w.on, w.panes.length - 2) }
  return change(w, pane, tabs.length ? { tabs, at: at < p.at || p.at >= tabs.length ? Math.max(0, p.at - 1) : p.at } : { tabs: [{ id: "home" }], at: 0 })
}
function set(w: Work): void {
  work.set(w)
  go(placeIn(now()))
}
// What is open already is shown where it is, never twice. Anything else takes the place of what one is looking at.
place.on(() => {
  const w = work.get(), to = place.get(), f = find(to, w), at = f?.at ?? w.panes[w.on]!.at, on = f?.pane ?? w.on
  if (on === w.on && at === w.panes[on]!.at && w.panes[on]!.tabs[at] === to) return
  work.set({ ...change(w, on, { at, tabs: w.panes[on]!.tabs.with(at, to) }), on })
})

/** In a tab of its own, or in a page of its own before or after this one. */
export function openIn(p: Place, how: "tab" | "after" | "before"): void {
  if (onPhone()) return go(p)
  const w = work.get(), f = find(p, w)
  if (how === "tab") { if (!f) { const { tabs, at } = now(); set(change(w, w.on, { tabs: tabs.toSpliced(at + 1, 0, p), at: at + 1 })) } else go(p); return }
  if (f && w.panes[f.pane]!.tabs.length < 2) return go(p) // it has a page of its own already, or is the only one
  openBeside(p, now().id, how)
}
/** In a page of its own before or after this one. */
export function openBeside(p: Place, id: number, side: "before" | "after"): void {
  let w = work.get()
  const f = find(p, w)
  if (f) {
    if (w.panes[f.pane]!.id === id && w.panes[f.pane]!.tabs.length < 2) return go(p) // it can't be beside itself
    w = without(w, f.pane, f.at)
  }
  const on = w.panes.findIndex((x) => x.id === id) + (side === "before" ? 0 : 1)
  set({ panes: w.panes.toSpliced(on, 0, pane([p], w.panes.reduce((n, x) => n + x.part, 0) / w.panes.length)), on })
}
/** How wide each is, from the first. */
export const share = (parts: number[]): void => { const w = work.get(); work.set({ ...w, panes: w.panes.map((p, i) => ({ ...p, part: parts[i]! })) }) }
/** Into that page, before the tab that is `at` there now. */
export function moveTo(p: Place, id: number, at: number): void {
  let w = work.get()
  const f = find(p, w), into = w.panes.findIndex((x) => x.id === id)
  if (into < 0) return
  if (f) {
    if (f.pane === into) {
      const { tabs } = w.panes[into]!, all = tabs.toSpliced(f.at, 1).toSpliced(at > f.at ? at - 1 : at, 0, tabs[f.at]!)
      return set({ ...change(w, into, { tabs: all, at: all.indexOf(tabs[f.at]!) }), on: into })
    }
    w = without(w, f.pane, f.at)
  }
  const to = w.panes.findIndex((x) => x.id === id), { tabs } = w.panes[to]!
  set({ ...change(w, to, { tabs: tabs.toSpliced(at, 0, p), at: Math.min(at, tabs.length) }), on: to })
}
export const show = (on: number, at: number): void => set({ ...change(work.get(), on, { at }), on })
export const close = (on: number, at: number): void => { const w = without(work.get(), on, at); set(w.panes.length === work.get().panes.length ? { ...w, on } : w) }
/** The one that the person does something in. That is no step to go back from. */
export function use(on: number): void {
  const w = work.get()
  if (w.on === on || !w.panes[on]) return
  work.set({ ...w, on })
  atPage(pathOf(placeIn(now())))
  place.set(placeIn(now()))
}
/** What these showed is gone. The last one left shows `to` instead. */
export function closeGone(gone: (p: Place) => boolean, to: Place): void {
  const before = keyOf(placeIn(now()))
  let w = work.get()
  for (;;) {
    const f = w.panes.flatMap((p, pane) => p.tabs.flatMap((t, at) => (gone(t) ? [{ pane, at }] : [])))[0]
    if (!f) break
    w = w.panes.length === 1 && w.panes[0]!.tabs.length === 1 ? change(w, 0, { tabs: [to] }) : without(w, f.pane, f.at)
  }
  if (w === work.get()) return
  work.set(w)
  if (keyOf(placeIn(now())) !== before) go(placeIn(now()))
}
/** That stands there now instead. If it is open elsewhere already, it is shown there, and this one closes. */
export function become(from: Place, to: Place): void {
  const w = work.get(), f = find(from, w)
  if (!f) return
  const here = f.pane === w.on && f.at === now().at
  if (find(to, w)) work.set(without(w, f.pane, f.at))
  if (here) go(to)
  else if (!find(to, w)) work.set(change(w, f.pane, { tabs: w.panes[f.pane]!.tabs.with(f.at, to) }))
}
elsewhere.open = (p) => { if (onPhone()) return false; openIn(p, "tab"); return true }

// Loading the page again keeps what was open. It is kept for this window alone, with whose it is.
const name = "fenir.open"
let whose = ""
/** What else belongs to it: the task beside the page. */
type Also = { task: string | undefined }
let also: Also = { task: undefined }
function save(): void {
  if (!whose) return
  const { panes, on } = work.get()
  try { sessionStorage.setItem(name, JSON.stringify({ person: whose, on, panes: panes.map(({ tabs, at, part }) => ({ tabs: tabs.map(pathOf), at, part })), ...also })) } catch { /* not allowed */ }
}
work.on(save)
export const saveAlso = (x: Also): void => { if (x.task !== also.task) { also = x; save() } }
/** Gives the task that stood beside. */
export function comeBack(person: string): string | undefined {
  let task: string | undefined
  try {
    const x = JSON.parse(sessionStorage.getItem(name)!) as { person: string; on: number; task?: string; panes: { tabs: string[]; at: number; part: number }[] }
    if (x.person === person) {
      const panes = x.panes.map((p) => ({ ...pane(p.tabs.map(placeOf), p.part), at: p.at }))
      if (panes.length && panes.every((p) => p.tabs[p.at]) && panes[x.on]) {
        const w = { panes, on: x.on }, here = place.get(), f = find(here, w), on = f?.pane ?? w.on, at = f?.at ?? panes[on]!.at
        work.set({ ...change(w, on, { at, tabs: panes[on]!.tabs.with(at, here) }), on })
        if (typeof x.task === "string") task = x.task
      }
    }
  } catch { /* nothing was kept, or something else */ }
  whose = person
  stepsOf(person)
  save()
  return task
}
/** Nobody who comes after sees what was open. */
export function forgetOpen(): void {
  whose = ""
  stepsOf("")
  also = { task: undefined }
  read.clear()
  work.set({ panes: [pane([place.get()])], on: 0 })
  try { sessionStorage.removeItem(name) } catch { /* not allowed */ }
}

/** Where one is reading in what is open. It is kept all the time, since what moves to another page is drawn there before it is gone here. */
const read = new Map<string, unknown>()
export const keepSpot = (p: Place, spot: unknown): void => { if (spot !== undefined && find(p)) read.set(pathOf(p), spot); else read.delete(pathOf(p)) }
export const spotOf = <T,>(p: Place): T | undefined => read.get(pathOf(p)) as T | undefined
work.on(() => { for (const k of read.keys()) if (!work.get().panes.some((p) => p.tabs.some((t) => pathOf(t) === k))) read.delete(k) })

/** After something closed or opened: the focus goes to the page used last, where nothing there took it. `always`: also if something has it. */
export function focusPage(always = false): void {
  requestAnimationFrame(() => {
    if (!always && document.activeElement !== document.body) return
    const page = document.querySelector(".page[data-on]"), e = page?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], .composer textarea') ?? page?.querySelector<HTMLElement>(".scroll")
    if (!e) return
    if (e.matches(".scroll:not([tabindex])")) { e.tabIndex = -1; e.addEventListener("blur", () => e.removeAttribute("tabindex"), { once: true }) }
    e.focus({ preventScroll: true })
  })
}
