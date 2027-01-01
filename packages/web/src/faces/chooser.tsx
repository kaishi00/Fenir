// Giving a bot a picture of one's own: pick a photo, a GIF or a video, and which part of it.
import type { Bot } from "@fenir/protocol"
import { useEffect, useId, useRef, useState, type RefObject } from "react"
import { Icon } from "../icon.tsx"
import { rise, useCalm } from "../motion.ts"
import { useStore } from "../store.ts"
import { number, say } from "../words.ts"
import { make, open, smooth, Unusable, type Crop, type Source } from "./make.ts"
import { give, given, letGo, unkept, useHasPicture } from "./pictures.ts"
import { pointOf } from "../look/size.ts"

/** `held`: the bot isn't made yet. Called once it has one. `making`: gets the one that is being made, which gives false if that didn't work. */
export function OwnPicture({ bot, held, making }: { bot: Pick<Bot, "id" | "name" | "picture">; held?: () => void; making?: RefObject<Promise<boolean> | undefined> }) {
  const has = useHasPicture(bot), g = useStore(given, (all) => all[bot.id]), [source, setSource] = useState<Source>(), [opening, setOpening] = useState(false), [problem, setProblem] = useState(""), lost = useStore(unkept)
  const pick = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null), turn = useRef(0), who = bot.name
  useEffect(() => () => { turn.current++ }, [])
  useEffect(() => () => source?.close(), [source])
  async function look(file: File | undefined) {
    if (!file) return
    const mine = ++turn.current
    setProblem("")
    setOpening(true)
    if (g?.how === "refused") letGo(bot.id)
    try { const s = await open(file); if (mine === turn.current) setSource(s); else s.close() } catch (e) { if (mine === turn.current) setProblem((e as Error).message) } finally { if (mine === turn.current) setOpening(false) }
  }
  const back = () => { setSource(undefined); requestAnimationFrame(() => button.current?.focus()) }
  if (source) return <div className="own-face"><Cut key={source.url} source={source} name={who} making={making} onBack={back} onMade={async (made) => { await give(bot.id, made, !!held); held?.(); back() }} /></div>
  return <div className="own-face">
    <div className="buttons">
      <button type="button" className="button" ref={button} aria-disabled={opening} onClick={() => { if (!opening) pick.current!.click() }}>{opening ? say("Opening it") : <>{!has && <Icon name="plus" size={16} />}{has ? say("Another picture") : say("Your own picture")}</>}</button>
      {has && <button type="button" className="text-button" onClick={() => { void give(bot.id, null, !!held); button.current?.focus() }}>{say("Go back to a drawn face")}</button>}
      <input ref={pick} type="file" accept="image/*,video/*" hidden onChange={(e) => { void look(e.currentTarget.files?.[0]); e.currentTarget.value = "" }} />
    </div>
    <p className="small muted" role="status">{g?.how === "saving" ? say("Saving", "what the app does now") : g?.how === "waits" ? lost ? say("Not saved yet. Keep this page open until the connection is back, because this browser can’t keep the picture.") : say("Not saved yet. It goes out when the connection is back.") : has ? "" : say("A photo, a GIF, or a part of a video.")}</p>
    <p className="problem small" role="alert">{problem || (g?.how === "refused" ? say("{why} It stays as it was.", { why: g.why }) : "")}</p>
  </div>
}

/** A slider only goes in steps, and its last one may be just before the end. */
const toEnd = (x: number, most: number) => (most - x < .1 ? most : x)
const within = (x: number, least: number, most: number) => Math.min(Math.max(x, least), Math.max(least, most))
const seconds = (n: number) => number(n, { maximumFractionDigits: 1, style: "unit", unit: "second", unitDisplay: "short" })

/** The part of it that will be the face, in the shape of one. Dragging, two fingers, the arrow keys and a slider all move it. */
function Cut({ source: s, name, making, onBack, onMade }: { source: Source; name: string; making: RefObject<Promise<boolean> | undefined> | undefined; onBack: () => void; onMade: (m: Awaited<ReturnType<typeof make>>) => Promise<void> }) {
  const short = Math.min(s.wide, s.high), [at, setAt] = useState({ zoom: 1, x: s.wide / 2, y: s.high / 2 }), [long, setLong] = useState(toEnd(Math.min(s.seconds, 10), s.seconds)), [from, setFrom] = useState(0)
  const [far, setFar] = useState<number>(), [problem, setProblem] = useState(""), stop = useRef<AbortController>(undefined), all = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), film = useRef<HTMLVideoElement>(null), fingers = useRef(new Map<number, { x: number; y: number }>()), calm = useCalm(), id = useId()
  const size = short / at.zoom, x = within(at.x - size / 2, 0, s.wide - size), y = within(at.y - size / 2, 0, s.high - size), busy = far !== undefined
  useEffect(() => { rise(all.current); all.current?.scrollIntoView({ block: "nearest" }); stage.current?.focus({ preventScroll: true }); return () => stop.current?.abort() }, [])
  /** `by`: in parts of what is seen. The middle stays where the picture ends. */
  const shift = (dx: number, dy: number, zoom = 1) => { if (!busy) setAt((a) => {
    const z = within(a.zoom * zoom, 1, 6), was = short / a.zoom, now = short / z
    return { zoom: z, x: within(within(a.x, was / 2, s.wide - was / 2) + dx * was, now / 2, s.wide - now / 2), y: within(within(a.y, was / 2, s.high - was / 2) + dy * was, now / 2, s.high - now / 2) }
  }) }
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    const f = fingers.current, was = f.get(e.pointerId), wide = e.currentTarget.clientWidth
    if (!was) return
    const other = [...f].find(([k]) => k !== e.pointerId)?.[1], now = pointOf(e), apart = (p: typeof now) => Math.hypot(p.x - other!.x, p.y - other!.y)
    f.set(e.pointerId, now)
    const n = other ? 2 : 1 // of two fingers, each moves it half as far
    shift((was.x - now.x) / wide / n, (was.y - now.y) / wide / n, other && apart(was) > 0 ? apart(now) / apart(was) : 1)
  }
  const lift = (e: React.PointerEvent) => { fingers.current.delete(e.pointerId) }
  // Only the chosen part plays, again and again. Whoever wants no motion sees how it begins.
  useEffect(() => {
    const v = film.current
    if (!v) return
    v.currentTime = from
    if (calm || busy) { v.pause(); return }
    void v.play().catch(() => {})
    const timer = setInterval(() => { if (v.currentTime >= from + long || v.ended) { v.currentTime = from; void v.play().catch(() => {}) } }, 50)
    return () => clearInterval(timer)
  }, [from, long, calm, busy])
  function use() {
    if (busy) return
    const all = made()
    if (making) { making.current = all; void all.then(() => { if (making.current === all) making.current = undefined }) }
  }
  /** False if it couldn't be made. */
  async function made(): Promise<boolean> {
    const c: Crop = { x, y, size }, mine = stop.current = new AbortController()
    setProblem("")
    setFar(0)
    try {
      const m = await make(s, c, { from, long }, (n) => { if (!mine.signal.aborted) setFar(n) }, mine.signal)
      mine.signal.throwIfAborted() // they left while its last part was made
      await onMade(m)
      return true
    } catch (e) {
      if (mine.signal.aborted) return true
      if (!(e instanceof Unusable)) console.error(e)
      setProblem(e instanceof Unusable ? e.message : say("That didn’t work. Try another one."))
      setFar(undefined)
      return false
    }
  }
  const style = { width: `${(s.wide / size) * 100}%`, height: `${(s.high / size) * 100}%`, insetInlineStart: `${(-x / size) * 100}%`, top: `${(-y / size) * 100}%` }
  const slider = (label: string, value: number, least: number, most: number, step: number, says: string, set: (n: number) => void) => <div className="slider small"><label htmlFor={`${id}${label}`}>{label}</label><input id={`${id}${label}`} type="range" min={least} max={most} step={step} value={value} disabled={busy} aria-valuetext={says} onChange={(e) => set(Number(e.target.value))} /><span className="muted">{says}</span></div>
  return <div className="crop" ref={all} role="group" aria-label={name ? say("Picture for {name}", { name }) : say("Picture for your bot")} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onBack() } }}>
    <div className="stage" dir="ltr" /* what is in a picture doesn't turn around */ ref={stage} tabIndex={0} role="group" aria-label={say("What shows of it. Drag it, or move it with the arrow keys.")} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); fingers.current.set(e.pointerId, pointOf(e)) }} onPointerMove={drag} onPointerUp={lift} onPointerCancel={lift}
      onKeyDown={(e) => { const to = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] }[e.key]; if (to) { e.preventDefault(); shift(to[0]!, to[1]!) } }}>
      {s.kind === "video" ? <video ref={film} src={s.url} muted playsInline preload="auto" style={style} /> : <img src={calm && s.first ? s.first : s.url} alt="" draggable={false} style={style} />}
    </div>
    {slider(say("Zoom", "how large a part of a picture shows"), at.zoom, 1, 6, .05, number(at.zoom, { style: "percent", maximumFractionDigits: 0 }), (z) => shift(0, 0, z / at.zoom))}
    {s.kind === "video" && s.seconds > 1 && <>
      {slider(say("Length", "how long a part of a video is"), long, .5, s.seconds, .1, seconds(long), (n) => { const l = toEnd(n, s.seconds); setLong(l); setFrom((f) => within(f, 0, s.seconds - l)) })}
      {s.seconds - long > .1 && slider(say("Begins at"), from, 0, s.seconds - long, .1, seconds(from), (n) => setFrom(toEnd(n, s.seconds - long)))}
      {long > smooth && <p className="small muted">{say("The longer it is, the less smoothly it moves.")}</p>}
    </>}
    <div className="buttons"><button type="button" className="button first" aria-disabled={busy} onClick={use}>{busy ? (s.kind === "still" ? say("Making it") : say("Making it, {part}", { part: number(far, { style: "percent", maximumFractionDigits: 0 }) })) : say("Use it")}</button><button type="button" className="text-button" onClick={onBack}>{say("Not now")}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
