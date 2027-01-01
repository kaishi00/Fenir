// How things move. They come from where they were touched, and leave faster than they arrive.
// A press takes 140 ms, menus and selections 200 to 260, panels and pages 260 to 340.
import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react"
import { forward } from "./words.ts"

export const out = "cubic-bezier(.2,.9,.25,1)", away = "cubic-bezier(.5,0,.8,.4)", spring = "cubic-bezier(.25,1.25,.4,1)"

const still = matchMedia("(prefers-reduced-motion: reduce)")
export const calm = () => still.matches
/** The same, for what has to change when the person turns it on or off. */
export const useCalm = () => useSyncExternalStore((f) => { still.addEventListener("change", f); return () => still.removeEventListener("change", f) }, calm)
const phone = matchMedia("(max-width: 760px)")
/** Writing is done on the screen there, where Enter begins a line. */
export const touch = matchMedia("(pointer: coarse)")
export const onPhone = () => phone.matches
export const usePhone = () => useSyncExternalStore((f) => { phone.addEventListener("change", f); return () => phone.removeEventListener("change", f) }, onPhone)

/** Undefined if this person's system asks for no motion. */
export function move(e: Element | null | undefined, frames: Keyframe[], ms = 220, o: KeyframeAnimationOptions = {}): Animation | undefined {
  return calm() || !e ? undefined : e.animate(frames, { duration: ms, easing: out, fill: "backwards", ...o })
}
export const rise = (e: Element | null | undefined, delay = 0) => move(e, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], 240, { delay })
/** What is new on a page is there at once, in full. Only its last pixels glide. `x`: from where it comes, more than 0 for what is further on. */
export const arrive = (e: Element | null | undefined, x = 20) => move(e, [{ transform: `translateX(${x * forward()}px)` }, { transform: "none" }], 260)

type Place = { x: number; y: number; width: number; height: number }
/** Where it is in `frame`, whatever is scrolled. */
function within(frame: Element, e: Element): Place {
  const a = frame.getBoundingClientRect(), b = e.getBoundingClientRect()
  return { x: b.x - a.x + frame.scrollLeft, y: b.y - a.y + frame.scrollTop, width: b.width, height: b.height }
}

/**
 * After each drawing, what has a `data-glide` in `frame` moves from where it was, and what is new rises in.
 * The chosen one, `[data-chosen]`, is one shape that travels: its ::before starts where the last one was.
 */
export function useGlide(frame: RefObject<HTMLElement | null>): void {
  const was = useRef<{ width: number; at: Map<string, Place>; chosen: Place | undefined }>(undefined)
  useLayoutEffect(() => {
    const f = frame.current
    if (!f) return
    const at = new Map<string, Place>(), before = was.current?.width === f.clientWidth ? was.current : undefined
    for (const e of f.querySelectorAll<HTMLElement>("[data-glide]")) {
      const now = within(f, e), then = before?.at.get(e.dataset.glide!)
      at.set(e.dataset.glide!, now)
      if (!before || !now.width) continue
      if (!then) rise(e)
      else if (Math.abs(then.y - now.y) > 1) move(e, [{ transform: `translateY(${then.y - now.y}px)` }, { transform: "none" }], 280)
    }
    const e = f.querySelector("[data-chosen]"), chosen = e ? within(f, e) : undefined, then = before?.chosen
    if (e && chosen?.width && then?.width && Math.abs(then.x - chosen.x) + Math.abs(then.y - chosen.y) + Math.abs(then.width - chosen.width) > 1)
      move(e, [{ transform: `translate(${then.x - chosen.x}px,${then.y - chosen.y}px) scale(${then.width / chosen.width},${then.height / chosen.height})` }, { transform: "none" }], 260, { pseudoElement: "::before" })
    was.current = { width: f.clientWidth, at, chosen }
  })
}
