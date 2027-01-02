// A bot's browser beside its chat: what it sees, live, and the page itself once the person has taken it over.
import type { Bot, BrowserInput, BrowserPicture } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { panels, resize } from "../frame/panels.ts"
import { go, place } from "../places.ts"
import { Icon } from "../icon.tsx"
import { move, onPhone, rise } from "../motion.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { askMine, Over } from "./state.ts"
import { taken, turn, useWatching } from "./watching.ts"
import { pointOf, rectOf, zoomNow } from "../look/size.ts"

/** Beside this chat. Where that is a task in the panel, the browser takes its place there, and the task becomes the page. */
export function openBrowser(chat: string): void {
  const now = place.get()
  const opens = () => resize({ open: "browser" }, false)
  if (now.id === "chat" && now.chat === chat) { opens(); return }
  go({ id: "chat", chat })
  setTimeout(opens) // in a narrow window, going somewhere closes what was open
}

export function BotBrowser({ chat, bot }: { chat: string; bot: Bot }) {
  const { now, act, take, seen, fits, again } = useWatching(chat), { picture: p, asked, problem, trouble, lost } = now, mine = p?.turn === "person", yours = asked ? asked === "person" : mine
  const bar = useRef<HTMLDivElement>(null), was = useRef(mine), page = useRef<HTMLTextAreaElement>(null), screen = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (was.current === mine) return
    was.current = mine
    rise(bar.current)
    if (mine && p?.tabs && !onPhone()) page.current?.focus({ preventScroll: true })
  }, [mine])
  // The page takes the size of its place here, once that holds still.
  useEffect(() => {
    const e = screen.current
    if (!e) return
    let wait: ReturnType<typeof setTimeout> | undefined, last = ""
    const on = () => {
      clearTimeout(wait)
      wait = setTimeout(() => {
        const c = getComputedStyle(e), width = Math.round(e.clientWidth - parseFloat(c.paddingLeft) * 2), height = Math.round(e.clientHeight - parseFloat(c.paddingTop) * 2), size = JSON.stringify({ width, height, sharp: devicePixelRatio * zoomNow() })
        // A phone's keyboard takes room only for a while. It takes none of the width, which changes when the phone is turned.
        if (size === last || width < 1 || height < 1 || (last && JSON.parse(last).width === width && onPhone() && document.activeElement === page.current)) return
        last = size
        fits(size)
      }, last ? 250 : 0)
    }, looks = new ResizeObserver(on)
    looks.observe(e)
    addEventListener("resize", on) // also when the window went to a screen with more dots, or was zoomed
    return () => { clearTimeout(wait); looks.disconnect(); removeEventListener("resize", on) }
  }, [chat, !problem])
  if (problem) return <div className="browser"><p role="alert"><b>There’s nothing to see.</b> <span className="muted">{problem}</span></p><div><button type="button" className="button" onClick={again}>Try again</button></div></div>
  return <div className="browser live">
    <Address key={p?.address} of={p} mine={mine} act={act} />
    <div className="screen" ref={screen} data-turn={yours ? "person" : "bot"} data-lost={lost || undefined}>
      {p?.jpeg ? <Page of={p} mine={mine} act={act} seen={seen} input={page} name={bot.name} />
        : <p className="muted">{!p ? "Opening" : p.queued ? `As many browsers are in use here as can run at once. ${mine ? "Yours" : `${bot.name}’s`} opens when one is free.` : p.tabs ? "The page is on its way" : mine ? "Type an address above to open a page." : `No page is open. ${bot.name} opens one when it needs it, or you take over and open one yourself.`}</p>}
      {p?.asks !== undefined && mine && <Asks key={p.asks} what={p.asks} words={p.words} act={act} />}
    </div>
    <div className="whose-turn" ref={bar}>
      <p role="status">{lost ? <b>Connecting again</b> : yours ? <><b>You have the browser.</b> <span className="muted">{bot.name} waits, and never sees what you type.</span></> : <><b>{bot.name} has the browser.</b> <span className="muted">Take over to sign in, or to do something yourself.</span></>}</p>
      {p && <button type="button" className="button first" aria-disabled={!!asked} onClick={() => { if (!asked) void take(mine ? "bot" : "person") }}>{asked === "person" ? "Taking over" : asked === "bot" ? "Giving it back" : mine ? "Give it back" : "Take over"}</button>}
    </div>
    <p className="problem small" role="alert">{trouble}</p>
    {mine && !!p.tabs && <p className="small muted">{onPhone() ? "Two fingers make the page larger." : "Tab goes into the page. Shift Escape leaves it."}</p>}
  </div>
}

/** A question of the page's own, which nothing goes on without. */
export function Asks({ what, words, act }: { what: string; words: string | undefined; act: (i: Extract<BrowserInput, { do: "answer" }>) => void }) {
  const [text, setText] = useState(words ?? "")
  return <form className="page-asks" role="group" aria-label="The page asks" onSubmit={(e) => { e.preventDefault(); act({ do: "answer", yes: true, ...(words === undefined ? {} : { text }) }) }}><p>{what || "The page wants to know whether to go on."}</p>
    {words !== undefined && <input className="input" aria-label="Your answer" autoComplete="off" autoFocus maxLength={10_000} value={text} onChange={(e) => setText(e.target.value)} />}
    <div className="buttons"><button type="button" className="button" onClick={() => act({ do: "answer", yes: false })}>Cancel</button><button type="submit" className="button first">OK</button></div></form>
}

function Address({ of: p, mine, act }: { of: BrowserPicture | undefined; mine: boolean; act: (i: BrowserInput) => void }) {
  const at = p?.address === "about:blank" ? "" : p?.address ?? "", [text, setText] = useState<string>()
  const tabs = !!p && p.tabs > 1 && (mine ? <button type="button" className="quiet" title="The next tab" onClick={() => act({ do: "tab", tab: p.tab % p.tabs + 1 })}>Tab {p.tab} of {p.tabs}</button> : <span className="small muted">Tab {p.tab} of {p.tabs}</span>)
  if (!mine) return <div className="address"><p className="cut small muted" title={at}>{at || "No page"}</p>{tabs}</div>
  return <form className="address" onSubmit={(e) => { e.preventDefault(); if (text?.trim()) act({ do: "go", address: text.trim() }); (document.activeElement as HTMLElement | null)?.blur() }}>
    <button type="button" className="tool" title="Back" onClick={() => act({ do: "back" })}><Icon name="back" /><span className="unseen">Back</span></button>
    <input className="input" aria-label="Address" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="Address" value={text ?? at} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
    {tabs}
  </form>
}

/** Something always stands in the box, so that a phone's keyboard has a letter to take away. */
const blank = "\u200b"
const known = /^(Enter|Tab|Backspace|Delete|Escape|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right))$/

const spot = (e: { clientX: number; clientY: number }): [number, number] => { const { x, y } = pointOf(e); return [x, y] }

function Page({ of: p, mine, act, seen, input, name }: { of: BrowserPicture; mine: boolean; act: (i: BrowserInput) => void; seen: (n: number) => void; input: React.RefObject<HTMLTextAreaElement | null>; name: string }) {
  const frame = useRef<HTMLDivElement>(null), image = useRef<HTMLImageElement>(null), [near, setNear] = useState({ by: 1, x: 0, y: 0 }), [pressed, setPressed] = useState<{ x: number; y: number; n: number }>()
  const fingers = useRef(new Map<number, { x: number; y: number }>()), hand = useRef({ x: 0, y: 0, moved: false, two: false, at: 0, clicks: 0, down: false }), ring = useRef<HTMLElement>(null)
  const latest = useRef({ p, mine, act, near })
  latest.current = { p, mine, act, near }

  /** Where that is on the page, or nothing if it is beside it. */
  const place = (x: number, y: number) => {
    const r = rectOf(image.current!), { p } = latest.current
    const at = { x: Math.round((x - r.left) / r.width * p.width), y: Math.round((y - r.top) / r.height * p.height) }
    return at.x < 0 || at.y < 0 || at.x >= p.width || at.y >= p.height ? undefined : at
  }
  /** The nearest place on it, for a press that ends beside it. */
  const nearest = (x: number, y: number) => { const r = rectOf(image.current!); return place(Math.max(r.left, Math.min(r.right - 1, x)), Math.max(r.top, Math.min(r.bottom - 1, y))) }
  /** It stays in its frame, however it is moved. */
  const hold = (n: { by: number; x: number; y: number }) => {
    const f = frame.current!, by = Math.max(1, Math.min(5, n.by)), { offsetWidth: w, offsetHeight: h } = image.current!
    return { by, x: Math.min(0, Math.max(Math.min(0, f.clientWidth - w * by), n.x)), y: Math.min(0, Math.max(Math.min(0, f.clientHeight - h * by), n.y)) }
  }
  const wheel = (x: number, y: number, by: number) => { const at = place(x, y), { p, mine, act } = latest.current, far = Math.round(by * p.width / rectOf(image.current!).width); if (mine && at && far) act({ do: "wheel", ...at, by: Math.max(-10_000, Math.min(10_000, far)) }) }
  // React listens to a wheel without being able to keep the page around it still.
  useEffect(() => {
    const f = frame.current!, on = (e: WheelEvent) => { if (!latest.current.mine) return; e.preventDefault(); const { x, y } = pointOf(e); wheel(x, y, (e.deltaMode ? e.deltaY * 32 : e.deltaY) / zoomNow()) }
    f.addEventListener("wheel", on, { passive: false })
    return () => f.removeEventListener("wheel", on)
  }, [])
  useLayoutEffect(() => { move(ring.current, [{ transform: "scale(.3)", opacity: 1 }, { transform: "none", opacity: 0 }], 420, { fill: "forwards" }) }, [pressed])

  /** It shows at once that a press counted, however long the page takes. */
  const show = (x: number, y: number) => { const r = rectOf(frame.current!); setPressed((o) => ({ x: x - r.left, y: y - r.top, n: (o?.n ?? 0) + 1 })) }
  const count = (x: number, y: number) => { const h = hand.current, now = performance.now(); h.clicks = now - h.at < 400 && Math.hypot(x - h.x, y - h.y) < 12 ? Math.min(3, h.clicks + 1) : 1; h.at = now; h.x = x; h.y = y; return h.clicks }

  const down = (e: React.PointerEvent) => {
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (e.pointerType === "mouse") {
      const at = place(...spot(e))
      if (!mine || !at) return
      e.preventDefault() // or the box that takes the letters loses them
      input.current?.focus({ preventScroll: true })
      show(...spot(e))
      hand.current.down = true
      act({ do: "down", ...at, clicks: count(...spot(e)) })
      return
    }
    fingers.current.set(e.pointerId, pointOf(e))
    if (fingers.current.size === 1) Object.assign(hand.current, { moved: false, two: false })
    else hand.current.two = true
  }
  const drag = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") { const at = place(...spot(e)); if (mine && at) act({ do: "move", ...at }); return }
    const all = fingers.current, was = all.get(e.pointerId), here = pointOf(e)
    if (!was) return
    if (all.size === 1) {
      if (hand.current.two || (!hand.current.moved && Math.hypot(here.x - was.x, here.y - was.y) < 8)) return
      hand.current.moved = true
      all.set(e.pointerId, here)
      // First what is hidden of the picture, and then the page itself.
      const next = hold({ ...near, x: near.x + here.x - was.x, y: near.y + here.y - was.y }), rest = here.y - was.y - (next.y - near.y)
      latest.current.near = next
      setNear(next)
      wheel(here.x, here.y, -rest)
      return
    }
    const [other] = [...all].filter(([id]) => id !== e.pointerId).map(([, x]) => x)
    all.set(e.pointerId, here)
    if (!other) return
    const f = rectOf(frame.current!), before = Math.hypot(was.x - other.x, was.y - other.y), after = Math.hypot(here.x - other.x, here.y - other.y)
    setNear((n) => {
      const by = Math.max(1, Math.min(5, n.by * after / Math.max(1, before))), mid = { x: (was.x + other.x) / 2 - f.left, y: (was.y + other.y) / 2 - f.top }, to = { x: (here.x + other.x) / 2 - f.left, y: (here.y + other.y) / 2 - f.top }
      return hold({ by, x: to.x - (mid.x - n.x) * by / n.by, y: to.y - (mid.y - n.y) * by / n.by })
    })
  }
  const up = (e: React.PointerEvent) => {
    const at = place(...spot(e))
    if (e.pointerType === "mouse") {
      if (!hand.current.down) return
      hand.current.down = false
      const end = at ?? nearest(...spot(e))
      if (end) act({ do: "up", ...end, clicks: hand.current.clicks })
      return
    }
    const first = fingers.current.delete(e.pointerId)
    if (!first || e.type === "pointercancel" || hand.current.moved || hand.current.two || !mine || !at) return
    show(...spot(e))
    const clicks = count(...spot(e))
    act({ do: "down", ...at, clicks })
    act({ do: "up", ...at, clicks })
    hand.current.down = true
  }
  /** Brings the phone's keyboard, which only comes after a whole tap. */
  const tapped = () => { if (!hand.current.down) return; hand.current.down = false; input.current?.focus({ preventScroll: true }) }

  const clear = (e: HTMLTextAreaElement) => { e.value = blank; e.setSelectionRange(1, 1) }
  const written = (e: HTMLTextAreaElement, pasted = false) => {
    const text = e.value.replaceAll(blank, "")
    // As one, since each Enter could send the page's form. In parts that one request has room for.
    if (text && pasted) for (const part of text.match(/[^]{1,4000}/gu)!) act({ do: "text", text: part })
    else if (text) text.split("\n").forEach((line, i) => { if (i) act({ do: "key", key: "Enter" }); if (line) act({ do: "text", text: line }) })
    else if (!e.value) act({ do: "key", key: "Backspace" })
    clear(e)
  }
  const key = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === "Escape" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); e.currentTarget.closest(".browser")?.querySelector<HTMLElement>(".whose-turn button")?.focus(); return }
    const control = e.ctrlKey || e.metaKey
    if (!known.test(e.key) && !(control && !e.altKey && /^[azy]$/i.test(e.key))) return // letters come from the box, as from any keyboard
    e.preventDefault()
    e.stopPropagation()
    act({ do: "key", key: `${control ? "Control+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.key}` })
  }
  return <div className="page-frame" ref={frame} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} onMouseDown={(e) => e.preventDefault() /* or a tap takes the letters away from their box */} onClick={tapped}>
    <img ref={image} alt={`${name}’s page${p.title ? `: ${p.title}` : ""}`} draggable={false} width={p.width} height={p.height} src={`data:image/jpeg;base64,${p.jpeg}`} onLoad={() => seen(p.n)} onError={() => seen(p.n)} style={{ "--wide": p.width, "--high": p.height, transform: `translate(${near.x}px,${near.y}px) scale(${near.by})` } as React.CSSProperties} />
    {pressed && <i className="pressed" key={pressed.n} ref={ring} style={{ left: pressed.x, top: pressed.y }} />}
    {mine && <textarea ref={(e) => { input.current = e; if (e && !e.value) clear(e) }} className="typing" aria-label={`Type into ${name}’s page`} autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} onKeyDown={key}
      onInput={(e) => { if (!(e.nativeEvent as InputEvent).isComposing) written(e.currentTarget, /^insertFrom/.test((e.nativeEvent as InputEvent).inputType)) }} onCompositionEnd={(e) => written(e.currentTarget)} />}
  </div>
}

/** In an answer that waits until the person gives the browser back, which has no end. */
export function Yours({ chat, bot }: { chat: string; bot: Bot }) {
  const [saying, setSaying] = useState(false), [problem, setProblem] = useState("")
  async function without() {
    if (saying) return
    setSaying(true)
    setProblem("")
    try { await askMine("POST", `/v1/chats/${chat}/browser/without`, {}) } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setSaying(false) }
  }
  return <div className="suggested" role="group" aria-label={say("{name} waits for its browser", { name: bot.name })}>
    <p><b>{say("You have {name}’s browser.", { name: bot.name })}</b> <span className="muted">{say("{name} waits for as long as you need it, and goes on once you give it back.", { name: bot.name })}</span></p>
    <div className="buttons"><button type="button" className="button" onClick={() => openBrowser(chat)}>{say("Open the browser")}</button><button type="button" className="button" aria-disabled={saying} onClick={() => void without()}>{say("Go on without it")}</button></div>
    <p className="problem small" role="alert">{problem}</p></div>
}

/** Above the message box, for whoever closed the panel and still has the browser: the bot waits for it. */
export function Taken({ chat, bot }: { chat: string; bot: Bot }) {
  const has = useStore(taken, (t) => t.includes(chat)), shows = useStore(panels, (p) => p.open === "browser") && bot.browser, [saying, setSaying] = useState(false), [problem, setProblem] = useState("")
  if (!has || shows) return null
  async function back() {
    if (saying) return
    setSaying(true)
    setProblem("")
    try { await turn(chat, "bot") } catch (e) { setProblem((e as Error).message) } finally { setSaying(false) }
  }
  return <div className="taken"><p className="small" role="status"><b>You still have {bot.name}’s browser.</b> <span className="muted">{bot.name} waits until you give it back.</span></p>
    <div className="buttons"><button type="button" className="button" onClick={() => openBrowser(chat)}>Open it</button><button type="button" className="button first" aria-disabled={saying} onClick={() => void back()}>{saying ? "Giving it back" : "Give it back"}</button></div>
    <p className="problem small" role="alert">{problem}</p></div>
}
