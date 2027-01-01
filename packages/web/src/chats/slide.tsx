// What slides open under the button for it. What is in it is only drawn while it shows.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { calm, out } from "../motion.ts"

export function Slide({ open, onOpen, children, id }: { open: boolean; onOpen?: () => void; children: () => ReactNode; id?: string }) {
  const [shown, setShown] = useState(open), slide = useRef<HTMLDivElement>(null), was = useRef(open)
  if (open && !shown) setShown(true)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    const s = slide.current!, end = () => { if (open) onOpen?.(); else setShown(false) }, height = s.scrollHeight
    if (calm()) { end(); return }
    const a = s.animate([{ height: open ? "0px" : `${height}px`, overflow: "clip" }, { height: open ? `${height}px` : "0px", overflow: "clip" }], { duration: 260, easing: out })
    a.onfinish = end
    return () => a.cancel()
  }, [open])
  return <div className="slide" id={id} ref={slide} inert={!open}>{(open || shown) && children()}</div>
}
