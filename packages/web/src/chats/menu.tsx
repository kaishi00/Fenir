// What a button opens. It grows out of that button, and goes back when one presses elsewhere.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { away, move } from "../motion.ts"
import { forBack, useOver } from "../steps.ts"
import { rectOf, room as windowRoom } from "../look/size.ts"

type Opener = {
  /** What the button shows. `label`: its name, which starts with that. */
  button: ReactNode; label: string; side: "left" | "right"
}
type Inside = {
  /** A menu closes when the keyboard goes on from it, and a dialog, which has more in it, when the keyboard has left it. */
  kind: "menu" | "dialog"
  /** What a dialog is called. */
  title?: string
  look?: string
  /** Its largest height. */
  most?: number
  onClose?: () => void
  inside: (close: (back?: boolean) => void) => ReactNode
}
export const typesHere = () => !matchMedia("(pointer: coarse)").matches // a phone's keyboard would cover what just opened
/** The keyboard starts at what has `data-first`, or else at a menu's first button and at a dialog itself. */
export function Pop({ button, label, side, kind, title, look, most = 520, onClose, inside }: Opener & Inside) {
  const [open, setOpen] = useState(false), id = useId(), pop = useRef<HTMLDivElement>(null), from = useRef<HTMLButtonElement>(null), held = useRef<Element>(null)
  useLayoutEffect(() => {
    const p = pop.current
    if (!open || !p) return
    const holds = p.offsetParent ?? from.current!
    function place(p: HTMLElement): void {
      p.style[side] = "0"
      // Where it is without the scale that it opens with.
      const all = windowRoom(), b = rectOf(from.current!), h = rectOf(holds), left = () => h.left + holds.clientLeft + p.offsetLeft, right = () => left() + p.offsetWidth, room = { left: 0, right: all.width, top: 0, bottom: all.height }
      // Whatever holds it and scrolls or hides would cut it off.
      for (let e = p.offsetParent; e; e = e.parentElement) if (getComputedStyle(e).overflow !== "visible") {
        const { left, right, top, bottom } = rectOf(e)
        Object.assign(room, { left: Math.max(room.left, left), right: Math.min(room.right, right), top: Math.max(room.top, top), bottom: Math.min(room.bottom, bottom) })
      }
      // In a narrow panel it is narrower too, and not cut off.
      p.style.maxWidth = ""
      if (p.offsetWidth > room.right - room.left - 16) p.style.maxWidth = `${room.right - room.left - 16}px`
      const start = left(), end = right()
      let by = 0
      if (side === "left" && end > room.right - 8) p.style.left = `${by = room.right - 8 - end}px`
      if (side === "right" && start < room.left + 8) p.style.right = `${-(by = room.left + 8 - start)}px`
      // Upwards, unless there is much more room below. It opens beside what holds it, which can be taller than the button.
      const above = h.top - room.top, below = room.bottom - h.bottom, down = above < 300 && below > above
      p.toggleAttribute("data-down", down)
      p.style.maxHeight = `${Math.min(most, (down ? below : above) - 24)}px`
      p.style.transformOrigin = `${b.x + b.width / 2 - start - by}px ${down ? "-30px" : "calc(100% + 30px)"}`
    }
    place(p)
    move(p, [{ transform: "scale(.84)" }, { transform: "none" }], 200)
    ;(p.querySelector<HTMLElement>("[data-first]") ?? (kind === "menu" ? p.querySelector<HTMLElement>("button") : null) ?? p).focus() // so that the keyboard also closes one with nothing to choose
    // What holds it can still change its size, as when a panel opens beside it, and so can what is in it, with larger text.
    const sized = new ResizeObserver(() => place(p))
    sized.observe(holds)
    sized.observe(p)
    // One that opens in something that is still sliding open is cut off by it until that ends.
    for (let e = p.offsetParent; e; e = e.parentElement) for (const a of e.getAnimations()) a.finished.then(() => { if (p.isConnected) place(p) }, () => {})
    const turned = () => place(p) // a phone that is turned, or a window made smaller
    addEventListener("resize", turned)
    return () => { sized.disconnect(); removeEventListener("resize", turned) }
  }, [open, side, kind, most])
  // What had the keyboard can go by itself, such as a pin that was taken away on another device. And where one types can come only later, with the first models.
  useLayoutEffect(() => {
    const p = pop.current, lost = held.current?.isConnected === false && document.activeElement === document.body
    if (open && p && (lost || document.activeElement === p)) (p.querySelector<HTMLElement>("[data-first]") ?? p).focus()
  })
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!forBack(e) && !pop.current?.contains(e.target as Node) && !from.current?.contains(e.target as Node)) close(false) }
    addEventListener("pointerdown", outside, true)
    return () => removeEventListener("pointerdown", outside, true)
  })
  function close(back = true) {
    const p = pop.current
    if (p) {
      const copy = p.cloneNode(true) as HTMLElement
      copy.inert = true
      copy.ariaHidden = "true"
      p.after(copy)
      const a = move(copy, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.94)" }], 120, { easing: away, fill: "forwards" })
      if (a) a.onfinish = a.oncancel = () => copy.remove(); else copy.remove()
    }
    setOpen(false)
    onClose?.()
    if (back) from.current?.focus()
  }
  useOver(open, close, () => from.current?.click())
  return <span className="menu-from" onBlur={(e) => { if (open && kind === "dialog" && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(false) }}>
    <button type="button" className="quiet" ref={from} aria-label={label} aria-haspopup={kind} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))} onKeyDown={(e) => { if (open && e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); close() } }}>{button}</button>
    {open && <div className={look ? `menu ${look}` : "menu"} id={id} tabIndex={-1} ref={pop} style={{ [side]: 0 }} {...(kind === "dialog" ? { role: kind, "aria-label": title } : {})}
      onFocus={(e) => { held.current = e.target }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.defaultPrevented) return // the keys belong to what helps with typing, as for Japanese, or to what is inside
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close() } else if (e.key === "Tab" && kind === "menu") close(false)
      }}>
      {inside(close)}
    </div>}
  </span>
}
/** The arrows go through `rows`, also from where one types. Enter there takes the first. Escape empties that before it closes anything. */
export function through(e: React.KeyboardEvent<HTMLElement>, rows: string, find: string, empty: () => void): void {
  if (e.nativeEvent.isComposing || e.defaultPrevented) return
  const typing = document.activeElement instanceof HTMLInputElement, all = [...e.currentTarget.querySelectorAll<HTMLElement>(rows)].filter((x) => !x.closest("[inert]")), at = all.findIndex((x) => x === document.activeElement || x.nextElementSibling === document.activeElement)
  if (typing && ["Home", "End"].includes(e.key)) return
  if (find && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); empty(); e.currentTarget.querySelector("input")?.focus(); return }
  if (typing && e.key === "Enter") { e.preventDefault(); all[0]?.click(); return }
  if (!all.length) return
  const to = e.key === "ArrowDown" ? (at + 1) % all.length : e.key === "ArrowUp" ? (Math.max(at, 0) - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : undefined
  if (to !== undefined) { e.preventDefault(); all[to]?.focus() }
}
export const fits = (find: string, ...what: string[]): boolean => { const all = what.join(" ").toLowerCase(); return find.toLowerCase().split(/\s+/).every((w) => all.includes(w)) }

export type Item = { id: string; name: string; before?: ReactNode }
/** One of a few, chosen at a press. */
export function Menu({ items, chosen, onChoose, ...of }: Opener & { items: Item[]; chosen?: string | undefined; onChoose: (id: string) => void }) {
  return <Pop {...of} kind="menu" inside={(close) => <div role="menu" aria-label={of.label} onKeyDown={(e) => through(e, "button", "", () => {})}>
    {items.map((x) => <button key={x.id} type="button" className="pick" role="menuitemradio" aria-checked={x.id === chosen} tabIndex={-1} {...(x.id === chosen ? { "data-chosen": "", "data-first": "" } : {})}
      onClick={() => { close(); onChoose(x.id) }}>{x.before}<span>{x.name}</span></button>)}
  </div>} />
}
