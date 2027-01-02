// A diagram that a bot wrote in Mermaid's words. It is shown as a picture, so nothing in it can run, be pressed or fetch anything.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { isLight, look } from "../../look/look.ts"
import { move } from "../../motion.ts"
import { useOver } from "../../steps.ts"
import { useStore } from "../../store.ts"
import { Code, Coming, CopyIt } from "./code.tsx"
import type { Picture } from "./mermaid.ts"
import { useLoaded } from "./load.ts"
import { room as windowRoom } from "../../look/size.ts"

const mermaid = () => import("./mermaid.ts")
const names = ["--bg", "--raised", "--raised-more", "--edge", "--ink", "--muted", "--turn", "--work", ...Array.from({ length: 8 }, (_, i) => `--series-${i + 1}`)]
function colorsNow(): Record<string, string> {
  const all = getComputedStyle(document.documentElement)
  return Object.fromEntries(names.map((n) => [n, all.getPropertyValue(n).trim()]))
}
/** The colors in use. Another scheme fades in, so they are read again when that is over. */
function useColors(): string {
  const l = useStore(look), [now, setNow] = useState(() => JSON.stringify(colorsNow()))
  useEffect(() => {
    const read = () => setNow(JSON.stringify(colorsNow()))
    read()
    const later = setTimeout(read, 500)
    return () => clearTimeout(later)
  }, [l])
  return now
}

export function Diagram({ text }: { text: string }) {
  const m = useLoaded("mermaid", mermaid), colors = useColors(), light = useStore(look, isLight), box = useRef<HTMLElement>(null), large = useRef<HTMLDialogElement>(null)
  const [room, setRoom] = useState(0), [got, setGot] = useState<{ of: string; picture: Picture | undefined }>(), [words, setWords] = useState(false), [tries, setTries] = useState(0), [opened, setOpened] = useState(false)
  useOver(opened, () => large.current?.close(), () => { if (large.current) open() })
  // In steps, so that dragging an edge doesn't draw it again for every pixel.
  useLayoutEffect(() => {
    const e = box.current
    if (!e) return
    const sized = new ResizeObserver(() => setRoom(Math.max(240, Math.floor(e.clientWidth / 80) * 80)))
    sized.observe(e)
    return () => sized.disconnect()
  }, [])
  useEffect(() => {
    if (!m || !room) return
    let here = true
    void m.draw(text, JSON.parse(colors), light, room).catch(() => undefined).then((picture) => { if (here) setGot({ of: text, picture }) })
    return () => { here = false }
  }, [m, text, colors, light, room, tries])
  // Each kind of diagram has a part of its own, which can be missing without a connection.
  const failed = got?.of === text && !got.picture
  useEffect(() => {
    if (!failed) return
    const again = () => setTries((n) => n + 1)
    addEventListener("online", again)
    return () => removeEventListener("online", again)
  }, [failed])
  const now = got?.of === text ? got : undefined, p = now?.picture
  const open = () => {
    const d = large.current!
    d.showModal()
    setOpened(true)
    fill()
    move(d, [{ transform: "scale(.94)", opacity: 0 }, { transform: "none", opacity: 1 }], 220)
  }
  /** As large as the window has room for. */
  const fill = () => {
    const { width, height } = windowRoom(), img = large.current!.querySelector("img")!, k = Math.max(1, Math.min((width - 32) / p!.width, (height - 96) / p!.height))
    img.width = p!.width * k
    img.height = p!.height * k
  }
  useEffect(() => {
    if (!opened || !p) return
    addEventListener("resize", fill)
    return () => removeEventListener("resize", fill)
  }, [opened, p])
  if (m === null || (now && !p)) return <Code kind="mermaid" text={text} open={false} />
  return <figure className="diagram" ref={box}>
    {p ? <><button type="button" className="diagram-open" aria-label="Open the diagram large" onClick={open}><img src={p.src} width={p.width} height={p.height} alt="" /></button>
      <div className="does"><button type="button" className="text-button small" aria-expanded={words} onClick={() => setWords(!words)}>{words ? "Hide the text" : "Show as text"}</button><CopyIt text={text} what="the diagram as text" /></div>
      {words && <pre className="as-text" tabIndex={0} role="region" aria-label="The diagram as text"><code>{text}</code></pre>}
      <dialog className="unfolded" ref={large} aria-label="Diagram" onClose={() => setOpened(false)} onClick={(e) => { if (e.target === e.currentTarget) large.current!.close() }}>
        <form method="dialog"><button className="button">Close</button></form>
        <div className="unfolded-in" tabIndex={0} role="region" aria-label="The diagram, large"><img src={p.src} alt="Diagram" /></div>
      </dialog></>
      : <Coming what="a diagram" />}
  </figure>
}
