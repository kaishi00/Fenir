// A formula. KaTeX comes with the first one, and until then, or if it can't come, the formula stands there as it was written.
import { useLayoutEffect, useRef } from "react"
import { useLoaded } from "./load.ts"

const katex = async () => { const k = await import("./katex.ts"); await k.ready(); return k }
export function Formula({ text, written, alone = false }: { text: string; /** With what stands around it. */ written: string; /** On a line of its own. */ alone?: boolean }) {
  const box = useRef<HTMLSpanElement>(null), k = useLoaded("katex", katex)
  useLayoutEffect(() => {
    const e = box.current!
    e.textContent = written
    // Into the page piece by piece, since the server's rules allow no style that is written into HTML.
    if (k) try { k.render(text, e, alone) } catch { e.textContent = written }
  }, [k, text, written, alone])
  return alone ? <div className="formula wide" tabIndex={0} role="region" aria-label="Formula"><span ref={box} /></div> : <span className="formula" ref={box} />
}
