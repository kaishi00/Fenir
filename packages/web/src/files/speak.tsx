// While one speaks: how long it is, that it is heard, and what becomes of it.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { say } from "../words.ts"
import type { Recording } from "./voice.ts"

const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` }

export function Speaking({ of: r, onSend, onWrite, onDrop }: { of: Recording; onSend: () => void; onWrite: () => void; onDrop: () => void }) {
  const [now, setNow] = useState(r.since), dot = useRef<HTMLElement>(null), send = useRef<HTMLButtonElement>(null)
  // As soon as it is there, so that no key is missed.
  useLayoutEffect(() => send.current!.focus(), [r])
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    let frame = requestAnimationFrame(function draw() { dot.current?.style.setProperty("--loud", String(r.loud())); frame = requestAnimationFrame(draw) })
    return () => { clearInterval(timer); cancelAnimationFrame(frame) }
  }, [r])
  return <div className="speaking" role="group" aria-label={say("Voice message")} onKeyDown={(e) => { if (e.repeat && e.key === "Enter") e.preventDefault(); /* still held from what began it */ if (e.key === "Escape") { e.stopPropagation(); onDrop() } }}>
    <button type="button" className="tool" aria-label={say("Throw it away")} title={say("Throw it away")} onClick={onDrop}><Icon name="close" /></button>
    <i className="hears" ref={dot} aria-hidden="true" /><span role="status" className="unseen">{say("Fenir is recording")}</span><span className="time">{clock(Math.max(0, now - r.since))}</span>
    <span className="space" />
    <button type="button" className="quiet" title={say("Its words go into the box, and you can change them first")} onClick={onWrite}>{say("Edit first")}</button>
    <button type="button" className="go" ref={send} aria-label={say("Send voice message")} title={say("Send", "a button")} onClick={onSend}><Icon name="send" /></button>
  </div>
}
