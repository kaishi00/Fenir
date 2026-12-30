// A menu that grows out of the button that opened it.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { away, move } from "../motion.ts"

export type Item = { id: string; name: string; aside?: string; before?: ReactNode; off?: boolean }
export function Menu({ button, label, items, chosen, onChoose, side, title, children }: {
  /** What the button shows. `label`: its name, which starts with that. */
  button: ReactNode; label: string; items: Item[]; chosen?: string | undefined; onChoose: (id: string) => void; side: "left" | "right"; title?: string | undefined; children?: ReactNode
}) {
  const [open, setOpen] = useState(false), [find, setFind] = useState(""), many = items.length > 12, id = useId(), pop = useRef<HTMLDivElement>(null), from = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const p = pop.current
    if (!open || !p) return
    const b = from.current!.getBoundingClientRect(), r = p.getBoundingClientRect()
    if (side === "left" && r.right > innerWidth - 8) p.style.left = `${innerWidth - 8 - r.right}px`
    if (side === "right" && r.left < 8) p.style.right = `${r.left - 8}px`
    // Upwards, unless there is much more room below. It opens beside what holds it, which can be taller than the button.
    const { top, bottom } = (p.offsetParent ?? from.current!).getBoundingClientRect(), down = top < 300 && innerHeight - bottom > top
    p.toggleAttribute("data-down", down)
    p.style.maxHeight = `${Math.min(520, down ? innerHeight - bottom - 24 : top - 24)}px`
    p.style.transformOrigin = `${b.x + b.width / 2 - p.getBoundingClientRect().x}px ${down ? "-30px" : "calc(100% + 30px)"}`
    move(p, [{ transform: "scale(.84)" }, { transform: "none" }], 200)
    const at = (many && !matchMedia("(pointer: coarse)").matches ? p.querySelector<HTMLElement>("input") : null) ?? p.querySelector<HTMLElement>('[aria-checked="true"]') ?? p.querySelector<HTMLElement>("button")
    ;(at ?? p).focus() // so that the keyboard also closes one with nothing to choose
  }, [open, side, many])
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
    setFind("")
    if (back) from.current?.focus()
  }
  function key(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return // the keys belong to what helps with typing, as for Japanese
    const all = [...pop.current!.querySelectorAll<HTMLElement>("button")], at = all.indexOf(document.activeElement as HTMLElement), typing = document.activeElement instanceof HTMLInputElement
    if (typing && ["Home", "End"].includes(e.key)) return
    if (find && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setFind(""); pop.current!.querySelector("input")?.focus(); return }
    if (typing && e.key === "Enter") { e.preventDefault(); all[0]?.click(); return }
    if (!all.length && e.key.startsWith("Arrow")) return
    const to = e.key === "ArrowDown" ? (at + 1) % all.length : e.key === "ArrowUp" ? (Math.max(at, 0) - 1 + all.length) % all.length : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : undefined
    if (to !== undefined) { e.preventDefault(); all[to]?.focus() }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === "Tab") close(false)
  }
  // A provider may have hundreds, and drawing them all would keep everyone waiting.
  const words = find.toLowerCase().split(/\s+/), fit = many ? items.filter((x) => words.every((w) => `${x.name} ${x.aside ?? ""}`.toLowerCase().includes(w))) : items, part = fit.slice(0, 50)
  if (!find && many) { const now = items.find((x) => x.id === chosen); if (now && !part.includes(now)) part.unshift(now) }
  return <span className="menu-from">
    <button type="button" className="quiet" ref={from} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))}>{button}</button>
    {open && <div className="menu" id={id} tabIndex={-1} ref={pop} style={{ [side]: 0 }} onKeyDown={key}>
      {many && <input className="input" type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find one" aria-label="Find one" autoComplete="off" spellCheck={false} />}
      {title && <p className="small muted">{title}</p>}
      <div role="menu" aria-label={label}>{part.map((x) => <button key={x.id} type="button" className="pick" role="menuitemradio" aria-checked={x.id === chosen} aria-disabled={x.off || undefined} tabIndex={-1} {...(x.id === chosen ? { "data-chosen": "" } : {})}
        onClick={() => { if (x.off) return; close(); onChoose(x.id) }}>{x.before}<span>{x.name}</span>{x.aside && <span className="muted small">{x.aside}</span>}</button>)}</div>
      {fit.length > part.length && <p className="small muted">And {(fit.length - part.length).toLocaleString("en-US")} more. Type to find them.</p>}
      {many && !fit.length && <p className="small muted" role="status">None is called that.</p>}
      {children}
    </div>}
  </span>
}
