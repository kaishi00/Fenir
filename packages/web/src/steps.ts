// The steps that Back takes back: a page, what stands beside it, and what lies over it, such as a picture, a menu or
// the search. Each is an entry of the browser's own history, so that a mouse's button, a key and a phone's gesture all
// do the same. What was closed in another way is no step anymore: Back passes over it, and the next step takes its place.
import { useLayoutEffect, useRef } from "react"

/** What stands beside the page. Nothing: "". */
export type Side = { open: string; task?: string | undefined }
/**
 * `at`: how far from the first. `who`: whose it is, since what stood beside is nobody's business who comes after.
 * `side`: what stands beside the page there, and `under` what stood there before, where this entry is that step.
 * `over`: something lies over the page. `spare`: nothing would change by going back from here, so the next step is put in its place.
 */
type Entry = { at: number; who: string; side: Side; under?: Side; over?: true; spare?: true }
const none: Side = { open: "" }
const same = (a: Side, b: Side) => a.open === b.open && a.task === b.task

let who = "", now: Entry = { at: 0, who, side: none }
/** What stood beside a page in the entries up to this one was closed since, so Back doesn't open it again. */
let closed = -1
/** When a page was opened, until the person does something else. What comes with it is the same step. */
let opened = -Infinity
const over: { at: number; close: () => void; again: (() => void) | undefined }[] = []
/** How to open what Back closed, for Forward. It is only known here, so loading the page again or another person ends it. */
const again = new Map<number, () => void>()
/** The panel, which tells of itself here. It is asked and not imported, since it needs the places, which need this. */
let side: { get(): Side; show(s: Side): void } = { get: () => now.side, show: () => {} }
let going = false, quiet = false

const inHistory = (): Entry | undefined => (history.state as { fenir?: Entry } | null)?.fenir
const put = (e: Entry, path = location.pathname) => { now = e; history.replaceState({ fenir: e }, "", path) }
function push(e: Omit<Entry, "at" | "who">, path = location.pathname): void {
  now = { ...e, at: now.at + 1, who }
  closed = Math.min(closed, now.at - 1)
  history.pushState({ fenir: now }, "", path)
}
const withIt = () => performance.now() - opened < 300

/** Another page. */
export function toPage(path: string): void {
  if (now.spare || now.over || withIt()) put({ at: now.at, who, side: now.side }, path)
  else push({ side: now.side }, path)
  opened = performance.now()
}
/** The page is another one, and that was no step. */
export const atPage = (path: string): void => put({ at: now.at, who, side: now.side }, path)

/** Something else stands beside the page, or nothing. */
function turned(): void {
  const to = side.get()
  if (going || same(to, now.side)) return
  if (quiet || withIt()) {
    // Going back from here takes it away again, as it did before the page was loaded again.
    const { spare, ...e } = now
    return put({ ...e, side: to, ...(spare && !(to.open && now.under && !same(now.under, to)) ? { spare } : {}) })
  }
  if (!to.open) {
    closed = Math.max(closed, now.at - 1)
    return put({ ...now, side: to, ...(now.under ? { spare: true } : {}) })
  }
  // Back to the list that it was opened from.
  if (now.under && !now.spare && same(now.under, to)) return put({ ...now, side: to, spare: true })
  if (now.spare || now.over) return put({ at: now.at, who, side: to, under: now.over ? now.side : now.under ?? none })
  push({ side: to, under: now.side })
}
export function watchSide(s: { get(): Side; show(s: Side): void; on(f: () => void): void }): void {
  side = s
  s.on(turned)
}
/** What changes beside the page by itself is no step, such as what goes with the page it belonged to. */
export function noStep(f: () => void): void {
  const was = quiet
  quiet = true
  try { f() } finally { quiet = was }
}
/** Something lies over the page now, and Back closes it. Call what this gives once it is gone. `reopen`: what Forward does after that. */
export function layOver(close: () => void, reopen?: () => void): () => void {
  if (now.spare) put({ at: now.at, who, side: now.side, over: true })
  else push({ side: now.side, over: true })
  const mine = { at: now.at, close, again: reopen }
  over.push(mine)
  return () => {
    const i = over.indexOf(mine)
    if (i < 0) return // by Back
    over.splice(i, 1)
    if (now.at === mine.at && now.over) put({ ...now, spare: true })
  }
}
export function useOver(open: boolean, close: () => void, reopen?: () => void): void {
  const latest = useRef({ close, reopen })
  latest.current = { close, reopen }
  useLayoutEffect(() => (open ? layOver(() => latest.current.close(), () => latest.current.reopen?.()) : undefined), [open])
}

/** `page`: shows what the address says, and gives whether that is another page than before. */
export function onBack(page: () => boolean): void {
  addEventListener("popstate", () => {
    const from = now.at, e = inHistory() ?? { at: 0, who, side: none }
    now = e
    opened = -Infinity
    going = true
    const reopen = e.at > from && e.who === who && e.over && !e.spare ? again.get(e.at) : undefined
    let did = false
    try {
      for (let top; (top = over.at(-1)) && top.at > e.at;) { over.pop(); if (top.again) again.set(top.at, top.again); else again.delete(top.at); top.close(); did = true }
      if (page()) did = true
      const to = e.who !== who || e.at <= closed ? none : e.side
      if (!same(side.get(), to)) { side.show(to); did = true }
    } finally { going = false }
    const is = side.get()
    if (!same(is, e.side) || (e.over && !e.spare && !over.some((o) => o.at === e.at))) put({ ...e, who, side: is, ...(e.over || (e.under && !is.open) ? { spare: true } : {}) })
    // Nothing to see there, so the press counts for the one after it.
    const on = () => { if (!did && e.at !== from) history.go(e.at < from ? -1 : 1) }
    if (!reopen) return on()
    reopen() // takes this entry, which is spare until then. What opened it can be gone.
    setTimeout(() => { if (now.at === e.at && !over.some((o) => o.at === e.at)) on() })
  })
}
/** Who is here now. What the page shows is what counts, whatever was open before it was loaded again. */
export function stepsOf(person: string): void {
  who = person
  closed = -1
  again.clear()
  const was = inHistory(), is = side.get()
  now = was ? { ...was, who } : { at: 0, who, side: is }
  if (was && (was.who !== who || was.over || !same(was.side, is))) put({ at: was.at, who, side: is, ...(was.over || was.under ? { spare: true } : {}) })
}
for (const e of ["pointerdown", "keydown", "click"]) addEventListener(e, () => { opened = -Infinity }, { capture: true, passive: true })

/** A mouse's buttons for Back and Forward close nothing by being pressed: what they do comes once they are let go. */
export const forBack = (e: Event): boolean => e instanceof PointerEvent && e.button > 2
