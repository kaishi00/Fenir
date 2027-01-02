// The edge of a panel beside the page. It shows itself only under the pointer or the keyboard.
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type RefObject } from "react"
import type { Place } from "../places.ts"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { useName } from "./named.tsx"
import { aboutLeast, aboutMost, chatLeast, dragPanel, dragTo, narrowest, openList, panels, type Panels, resize, sized, strip, turnList, useAboutWidth, useListWidth, widest } from "./panels.ts"
import { share, work } from "./tabs.ts"
import { pointOf } from "../look/size.ts"

const useMost = (f: () => number) => useSyncExternalStore((on) => { addEventListener("resize", on); return () => removeEventListener("resize", on) }, f)
type Way = {
  name: string; className: string; start?: number; width: number; least: number; most: number; says: string
  /** Which way it grows. */
  grows: 1 | -1
  /** While it is dragged. */
  to: (width: number, before: Panels) => void
  dropped: (before: Panels) => void
  step: (by: number) => void; press: () => void; reset: () => void
}
export function ListEdge() {
  const width = useListWidth(), most = useMost(widest), folded = width === strip
  return <Edge name={say("Width of the list")} className="edge" grows={1} width={width} least={strip} most={most} says={folded ? say("Collapsed", "the list beside the page") : say("{width, plural, one {# pixel} other {# pixels}}", { width })}
    to={dragTo} dropped={({ list }) => resize(panels.get().collapsed ? { list } : {})} // it opens again as wide as it was
    step={(by) => (folded ? by > 0 && openList() : width <= narrowest && by < 0 ? turnList() : openList(Math.max(narrowest, Math.min(widest(), width + by))))}
    press={turnList} reset={() => resize({ list: 0, collapsed: false })} />
}
export function AboutEdge() {
  const width = useAboutWidth(), most = useMost(aboutMost), shows = sized(panels.get()), within = (w: number) => Math.round(Math.max(aboutLeast, Math.min(w, aboutMost())))
  return <Edge name={say("Width of the panel")} className="edge about-edge" grows={-1} width={width} least={aboutLeast} most={most} says={say("{width, plural, one {# pixel} other {# pixels}}", { width })}
    to={dragPanel} dropped={() => resize({})} step={(by) => resize({ [shows]: within(width + by) })} press={() => {}} reset={() => resize({ [shows]: 0 })} />
}

/** Between a page and the one after it. `of`: what that page shows. */
export function SplitEdge({ all, nr, of }: { all: RefObject<HTMLElement | null>; nr: number; of: Place }) {
  const { panes } = useStore(work), name = useName(of), [at, setAt] = useState({ start: 0, width: 0, both: 0 })
  const pages = () => [...all.current!.querySelectorAll<HTMLElement>(":scope > .page")]
  useEffect(() => {
    const [one, two] = pages().slice(nr), look = () => setAt({ start: forward() > 0 ? two!.offsetLeft : all.current!.clientWidth - one!.offsetLeft, width: one!.offsetWidth, both: one!.offsetWidth + two!.offsetWidth }), sized = new ResizeObserver(look)
    look()
    for (const p of pages()) sized.observe(p) // one further off can move them without making them wider
    return () => sized.disconnect()
  }, [panes, nr])
  const { start, width, both } = at, least = Math.min(chatLeast, both / 2)
  const to = (w: number) => { const x = Math.max(least, Math.min(w, both - least)); share(pages().map((p, i) => (i === nr ? x : i === nr + 1 ? both - x : p.offsetWidth))) }
  return <Edge name={say("Width of “{title}”", { title: name })} className="edge split-edge" grows={1} start={start} width={width} least={Math.round(least)} most={Math.round(both - least)} says={say("{width, plural, one {# pixel} other {# pixels}}", { width })}
    to={to} dropped={() => {}} step={(by) => to(width + by)} press={() => {}} reset={() => to(both / 2)} />
}

function Edge({ name, className, start, width, least, most, says, grows, to, dropped, step, press, reset }: Way) {
  const drag = useRef<{ pointer: number; x: number; width: number; was: Panels; moved: boolean }>(undefined)
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button || drag.current) return // another finger changes nothing
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointer: e.pointerId, x: pointOf(e).x, width, was: panels.get(), moved: false }
    document.body.classList.add("dragging")
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    const { x } = pointOf(e)
    if (Math.abs(x - d.x) > 2) d.moved = true
    if (d.moved) to(d.width + (x - d.x) * grows * forward(), d.was)
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    drag.current = undefined
    document.body.classList.remove("dragging")
    dropped(d.was)
  }
  useEffect(() => () => { if (drag.current) document.body.classList.remove("dragging") }, []) // it can go while it is held
  // What comes to lie under the pointer, such as a link in the list, would be dragged instead.
  useEffect(() => {
    const only = (e: DragEvent) => { if (drag.current) e.preventDefault() }
    addEventListener("dragstart", only)
    return () => removeEventListener("dragstart", only)
  }, [])
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === "ArrowRight") step(24 * grows * forward())
    else if (e.key === "ArrowLeft") step(-24 * grows * forward())
    else if (e.key === "Enter" || e.key === " ") press()
    else return
    e.preventDefault()
  }
  // Without onMouseDown the browser can begin to drag a link that lies under the edge.
  return <div className={className} style={start === undefined ? undefined : { insetInlineStart: start - 4 }} role="separator" aria-orientation="vertical" tabIndex={0} aria-label={name} title={say("Drag to resize, double-click to reset")}
    aria-valuemin={least} aria-valuemax={most} aria-valuenow={width} aria-valuetext={says}
    onMouseDown={(e) => e.preventDefault()} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={reset}><i /></div>
}
