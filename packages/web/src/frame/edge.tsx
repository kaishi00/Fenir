// The edge of a panel beside the page. It shows itself only under the pointer or the keyboard.
import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react"
import { forward, say } from "../words.ts"
import { aboutLeast, aboutMost, dragPanel, dragTo, narrowest, panels, resize, strip, useAboutWidth, useListWidth, widest } from "./panels.ts"

const useMost = (f: () => number) => useSyncExternalStore((on) => { addEventListener("resize", on); return () => removeEventListener("resize", on) }, f)
type Way = {
  name: string; className: string; width: number; least: number; most: number; says: string
  /** Which way it grows. */
  grows: 1 | -1
  /** While it is dragged. */
  to: (width: number) => void
  dropped: (before: { list: number; about: number }) => void
  step: (by: number) => void; press: () => void; reset: () => void
}
export function ListEdge() {
  const width = useListWidth(), most = useMost(widest), { collapsed } = panels.get()
  return <Edge name={say("Width of the list")} className="edge" grows={1} width={width} least={strip} most={most} says={width === strip ? say("Collapsed", "the list beside the page") : say("{width, plural, one {# pixel} other {# pixels}}", { width })}
    to={dragTo} dropped={({ list }) => resize(panels.get().collapsed ? { list } : {})} // it opens again as wide as it was
    step={(by) => resize(by > 0 ? (collapsed ? { collapsed: false } : { list: Math.min(widest(), width + by) }) : collapsed ? {} : width <= narrowest ? { collapsed: true } : { list: Math.max(narrowest, width + by) })}
    press={() => resize({ collapsed: !collapsed })} reset={() => resize({ list: 0, collapsed: false })} />
}
export function AboutEdge() {
  const width = useAboutWidth(), most = useMost(aboutMost), shows = panels.get().open === "browser" ? "browser" : "about", within = (w: number) => Math.round(Math.max(aboutLeast, Math.min(w, aboutMost())))
  return <Edge name={say("Width of the panel")} className="edge about-edge" grows={-1} width={width} least={aboutLeast} most={most} says={say("{width, plural, one {# pixel} other {# pixels}}", { width })}
    to={dragPanel} dropped={() => resize({})} step={(by) => resize({ [shows]: within(width + by) })} press={() => {}} reset={() => resize({ [shows]: 0 })} />
}

function Edge({ name, className, width, least, most, says, grows, to, dropped, step, press, reset }: Way) {
  const drag = useRef<{ pointer: number; x: number; width: number; was: { list: number; about: number }; moved: boolean }>(undefined)
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button || drag.current) return // another finger changes nothing
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointer: e.pointerId, x: e.clientX, width, was: panels.get(), moved: false }
    document.body.classList.add("dragging")
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    if (Math.abs(e.clientX - d.x) > 2) d.moved = true
    if (d.moved) to(d.width + (e.clientX - d.x) * grows * forward())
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
  return <div className={className} role="separator" aria-orientation="vertical" tabIndex={0} aria-label={name} title={say("Drag to resize, double-click to reset")}
    aria-valuemin={least} aria-valuemax={most} aria-valuenow={width} aria-valuetext={says}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={reset}><i /></div>
}
