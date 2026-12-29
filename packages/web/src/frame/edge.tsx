// The edge between the list and the page. It shows itself only under the pointer or the keyboard.
import { useRef, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react"
import { dragTo, narrowest, panels, resize, strip, useListWidth, widest } from "./panels.ts"

const onResize = (f: () => void) => { addEventListener("resize", f); return () => removeEventListener("resize", f) }

export function Edge() {
  const width = useListWidth(), most = useSyncExternalStore(onResize, widest)
  const drag = useRef<{ pointer: number; x: number; width: number; was: number; moved: boolean }>(undefined)
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button || drag.current) return // another finger changes nothing
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { pointer: e.pointerId, x: e.clientX, width, was: panels.get().list, moved: false }
    document.body.classList.add("dragging")
  }
  const to = (e: PointerEvent) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    if (Math.abs(e.clientX - d.x) > 2) d.moved = true
    if (d.moved) dragTo(d.width + e.clientX - d.x)
  }
  const up = (e: PointerEvent) => {
    const d = drag.current
    if (d?.pointer !== e.pointerId) return
    drag.current = undefined
    document.body.classList.remove("dragging")
    resize(panels.get().collapsed ? { list: d.was } : {}) // it opens again as wide as it was
  }
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const { collapsed } = panels.get()
    if (e.key === "ArrowRight") resize(collapsed ? { collapsed: false } : { list: Math.min(widest(), width + 24) })
    else if (e.key === "ArrowLeft" && !collapsed) resize(width <= narrowest ? { collapsed: true } : { list: Math.max(narrowest, width - 24) })
    else if (e.key === "Enter" || e.key === " ") resize({ collapsed: !collapsed })
    else return
    e.preventDefault()
  }
  return <div className="edge" role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Width of the list" title="Drag to resize, double-click to reset"
    aria-valuemin={strip} aria-valuemax={most} aria-valuenow={width} aria-valuetext={width === strip ? "Collapsed" : `${width} pixels`}
    onPointerDown={down} onPointerMove={to} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={() => resize({ list: 0, collapsed: false })}><i /></div>
}
