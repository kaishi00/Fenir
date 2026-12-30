// A menu that grows out of the button that opened it.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { away, move } from "../motion.ts"

export type Item = { id: string; name: string; aside?: string; before?: ReactNode; off?: boolean }
export function Menu({ button, label, items, chosen, onChoose, side, title, children }: {
  /** What the button shows. `label`: its name, which starts with that. */
  button: ReactNode; label: string; items: Item[]; chosen?: string | undefined; onChoose: (id: string) => void; side: "left" | "right"; title?: string | undefined; children?: ReactNode
}) {
  const [open, setOpen] = useState(false), id = useId(), pop = useRef<HTMLDivElement>(null), from = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const p = pop.current
    if (!open || !p) return
    const b = from.current!.getBoundingClientRect(), r = p.getBoundingClientRect()
    if (side === "left" && r.right > innerWidth - 8) p.style.left = `${innerWidth - 8 - r.right}px`
    if (side === "right" && r.left < 8) p.style.right = `${r.left - 8}px`
    p.style.maxHeight = `${Math.max(140, b.top - 24)}px`
    p.style.transformOrigin = `${b.x + b.width / 2 - p.getBoundingClientRect().x}px calc(100% + 30px)`
    move(p, [{ transform: "scale(.84)" }, { transform: "none" }], 200)
    const at = p.querySelector<HTMLElement>('[aria-checked="true"]') ?? p.querySelector<HTMLElement>("button")
    ;(at ?? p).focus() // so that the keyboard also closes one with nothing to choose
  }, [open, side])
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => { if (!pop.current?.contains(e.target as Node) && !from.current?.contains(e.target as Node)) close(false) }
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
    if (back) from.current?.focus()
  }
  function key(e: React.KeyboardEvent) {
    const all = [...pop.current!.querySelectorAll<HTMLElement>("button")], at = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === "ArrowDown" ? (at + 1) % all.length : e.key === "ArrowUp" ? (at - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : undefined
    if (to !== undefined) { e.preventDefault(); all[to]?.focus() }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === "Tab") close(false)
  }
  return <span className="menu-from">
    <button type="button" className="quiet" ref={from} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))}>{button}</button>
    {open && <div className="menu" id={id} role="menu" aria-label={label} tabIndex={-1} ref={pop} style={{ [side]: 0 }} onKeyDown={key}>
      {title && <p className="small muted">{title}</p>}
      {items.map((x) => <button key={x.id} type="button" className="pick" role="menuitemradio" aria-checked={x.id === chosen} aria-disabled={x.off || undefined} tabIndex={-1} {...(x.id === chosen ? { "data-chosen": "" } : {})}
        onClick={() => { if (x.off) return; close(); onChoose(x.id) }}>{x.before}<span>{x.name}</span>{x.aside && <span className="muted small">{x.aside}</span>}</button>)}
      {children}
    </div>}
  </span>
}
