// The logo as a sign of what one conversation is doing. Its two strokes mean something:
// the upper one is your turn, the lower one is Fenir at work.
import { useEffect, useLayoutEffect, useRef } from "react"
import { inkOf, look } from "../look/look.ts"
import { useCalm } from "../motion.ts"
import { zoomNow } from "../look/size.ts"

export type Sign = "idle" | "think" | "speak" | "done" | "need" | "halt"
export type Asked =
  | { ask: "draw"; id: number; sign: Sign; width: number; height: number; veil: boolean; lit: readonly [number, number]; still: boolean }
  | { ask: "ink"; ink: { turn: string; work: string } | undefined }
  | { ask: "stop"; id: number }
export type Drawn = { id: number; picture: ImageBitmap }

const places = new Map<number, (picture: ImageBitmap) => void>()
let last = 0, drawer: Worker | undefined | null
/** Null in a browser that can't draw away from the page. The plain logo stands there then. */
function worker(): Worker | null {
  if (drawer !== undefined) return drawer
  if (typeof OffscreenCanvas === "undefined" || typeof ImageBitmapRenderingContext === "undefined") return (drawer = null)
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
  w.onmessage = ({ data }: MessageEvent<Drawn>) => { const put = places.get(data.id); if (put) put(data.picture); else data.picture.close() }
  const ink = () => w.postMessage({ ask: "ink", ink: inkOf(look.get()) } satisfies Asked)
  look.on(ink)
  drawer = w
  ink()
  return w
}

export function Logo({ className = "" }: { className?: string }) {
  return <svg className={className} viewBox="168 128 744 768" aria-hidden="true"><use href="#logo" /></svg>
}

/** `veil`: the large one, which glows. `lit`: how bright the two strokes are, as on a new server that isn't set up yet. */
export function Mark({ sign, width, height, veil = false, lit = both }: { sign: Sign; width: number; height: number; veil?: boolean; lit?: readonly [number, number] }) {
  const canvas = useRef<HTMLCanvasElement>(null), id = useRef(0), [upper, lower] = lit
  useLayoutEffect(() => {
    const w = worker(), c = canvas.current!
    if (!w) return
    const mine = (id.current = ++last), context = c.getContext("bitmaprenderer")!
    places.set(mine, (picture) => {
      if (c.width !== picture.width) { c.width = picture.width; c.height = picture.height }
      context.transferFromImageBitmap(picture)
      c.dataset.drawn = ""
    })
    return () => { places.delete(mine); w.postMessage({ ask: "stop", id: mine } satisfies Asked) }
  }, [])
  const still = useCalm()
  useEffect(() => {
    const dense = Math.min(2, (devicePixelRatio || 1) * zoomNow())
    worker()?.postMessage({
      ask: "draw", id: id.current, sign: still && sign !== "need" && sign !== "halt" ? "idle" : sign, veil, lit: [upper, lower], still,
      width: Math.round(width * dense), height: Math.round(height * dense),
    } satisfies Asked)
  }, [sign, width, height, veil, upper, lower, still])
  return <span className="mark" data-sign={sign} style={{ width, height, "--upper": upper, "--lower": lower }}>
    <svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#logo" /></svg>
    <canvas ref={canvas} aria-hidden="true" />
  </span>
}
const both = [1, 1] as const

/** What <use> points at, once per page. */
export function Drawings() {
  return <svg className="drawings" aria-hidden="true">
    <defs>
      <linearGradient id="upper" gradientUnits="userSpaceOnUse" x1="380" y1="390" x2="860" y2="130"><stop className="turn-1" /><stop className="turn-2" offset=".5" /><stop className="turn-3" offset="1" /></linearGradient>
      <linearGradient id="lower" gradientUnits="userSpaceOnUse" x1="235" y1="880" x2="640" y2="440"><stop className="work-1" /><stop className="work-2" offset=".55" /><stop className="work-3" offset="1" /></linearGradient>
      <g id="logo">
        <path className="upper" d="M360 384l28-74C436 186 520 128 640 128h272C866 246 826 288 740 288H632c-52 0-84 24-102 70l-10 26z" />
        <path className="lower" d="M168 896l100-266C318 506 400 448 520 448h216C690 566 650 608 564 608h-54c-50 0-82 24-100 70l-82 218z" />
      </g>
      <g id="word">
        <g fill="none" stroke="currentColor" strokeWidth="20.5"><path d="M374 208V88C374 56 385 43 407 43c8 0 16 2 23 5M346 96h80" /><path d="M451 152H555A52.5 56.5 0 1 0 547.3 180" /><path d="M594 208V96M594 144C594 112 614 92.5 642 92.5c28 0 44 19 44 47V208M734 208V96M786 208V96M786 150C786 114 806 95 846 96" /></g>
        <circle cx="734" cy="52" r="13.5" fill="currentColor" />
      </g>
    </defs>
  </svg>
}
export function Word() {
  return <svg className="word" viewBox="344 30 506 190" role="img" aria-label="Fenir"><use href="#word" /></svg>
}
