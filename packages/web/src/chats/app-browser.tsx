// A bot's browser in Fenir's app, where its pages are real ones. The app lays the page in front over the frame that is
// drawn here. What is around it is this: the tabs, the address, and who has it.
import type { Bot } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { Asks } from "./browser.tsx"
import { noteTaken } from "./watching.ts"

type Stand = { address: string; title: string; tab: number; tabs: number; all: { title: string; address: string }[]; turn: "bot" | "person"; waits: boolean; paused: boolean; goesOn?: number; asks?: string; words?: string }
type Told = { chat: string; stand?: Stand; away?: true; problem?: string }
type App = { browser(ask: object): Promise<unknown>; onBrowser(hear: (t: Told) => void): () => void }
/** Only Fenir's app has this. */
export const fenirApp = (globalThis as { fenirApp?: App }).fenirApp

const siteOf = (address: string) => URL.parse(address)?.host || "New tab"
/** What a bar has to say beforehand, so that nobody is surprised. */
const soonMs = 20_000

/** The place of the frame in the window, or nothing while something lies over it: the page would cover that. */
function placeOf(e: HTMLElement | null): { x: number; y: number; width: number; height: number } | null {
  if (!e || document.visibilityState === "hidden") return null
  const r = e.getBoundingClientRect(), x = Math.max(0, r.x), y = Math.max(0, r.y), width = Math.min(innerWidth, r.right) - x, height = Math.min(innerHeight, r.bottom) - y
  if (width < 40 || height < 40) return null
  const over = [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]].some(([a, b]) => { const at = document.elementFromPoint(x + width * a!, y + height * b!); return at && !e.contains(at) })
  return over ? null : { x, y, width, height }
}

export function AppBrowser({ app, chat, bot }: { app: App; chat: string; bot: Bot }) {
  const [now, set] = useState<Told>({ chat }), [again, setAgain] = useState(0), [ends, setEnds] = useState<number>(), frame = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    set({ chat })
    const off = app.onBrowser((t) => {
      if (t.chat !== chat) return
      set(t)
      if (t.stand) { noteTaken(chat, t.stand.paused); setEnds(t.stand.goesOn === undefined ? undefined : performance.now() + t.stand.goesOn) }
    })
    void app.browser({ do: "show", bot: bot.id, chat })
    return () => { off(); void app.browser({ do: "hide" }) }
  }, [app, chat, bot.id, again])
  // It follows the frame, which also moves while the panel opens or is made wider.
  useEffect(() => {
    let last = "", next = 0
    const look = () => { const at = placeOf(frame.current), s = JSON.stringify(at); if (s !== last) { last = s; void app.browser({ do: "at", at }) } next = requestAnimationFrame(look) }
    look()
    return () => cancelAnimationFrame(next)
  }, [app])
  const s = now.stand, who = !s ? "" : s.paused ? "paused" : s.turn === "bot" ? "bot" : s.waits ? "soon" : "person", was = useRef(who)
  useLayoutEffect(() => { if (was.current !== who) { was.current = who; rise(bar.current) } }, [who])
  const act = (input: object) => void app.browser({ do: "input", input }), turn = (to: "bot" | "person") => void app.browser({ do: "turn", turn: to })
  if (now.problem) return <div className="browser"><p role="alert"><b>There’s nothing to see.</b> <span className="muted">{now.problem}</span></p><div><button type="button" className="button" onClick={() => setAgain((n) => n + 1)}>Try again</button></div></div>
  return <div className="browser real">
    {!!s?.tabs && <div className="page-tabs" role="group" aria-label="Tabs">
      {s.all.map((t, i) => <div key={i} className="page-tab" data-on={i + 1 === s.tab || undefined}>
        <button type="button" className="cut" aria-current={i + 1 === s.tab || undefined} title={t.title || t.address} onClick={() => act({ do: "tab", tab: i + 1 })}>{t.title || siteOf(t.address)}</button>
        <button type="button" className="tool" title="Close this tab" onClick={() => act({ do: "close", tab: i + 1 })}><Icon name="close" /><span className="unseen">Close {t.title || siteOf(t.address)}</span></button></div>)}
      <button type="button" className="tool" title="New tab" onClick={() => act({ do: "new" })}><Icon name="plus" /><span className="unseen">New tab</span></button></div>}
    <Address key={s?.address} at={s?.address ?? ""} act={act} there={!!s} />
    <div className="screen" data-turn={s?.turn ?? "bot"}>
      <div className="real-page" ref={frame}>
        {!s?.tabs && <p className="muted">{now.away ? `${bot.name} is in the middle of something in its browser, so it isn’t moved here yet. It comes as soon as ${bot.name} is done.` : !s ? "Opening" : `No page is open. Type an address above, or ${bot.name} opens one when it needs it.`}</p>}
      </div>
      {s?.asks !== undefined && <Asks key={s.asks} what={s.asks} words={s.words} act={act} />}
    </div>
    {s && <div className="whose-turn" ref={bar}>
      <Who who={who} name={bot.name} ends={ends} />
      <div className="buttons">
        {who === "soon" && <button type="button" className="button" onClick={() => turn("bot")}>Go on now</button>}
        <button type="button" className="button first" onClick={() => turn(s.paused ? "bot" : "person")}>{s.paused ? `Let ${bot.name} go on` : "Pause"}</button></div>
    </div>}
  </div>
}

function Who({ who, name, ends }: { who: string; name: string; ends: number | undefined }) {
  const [, tick] = useState(0), left = ends === undefined ? 0 : Math.max(0, ends - performance.now()), soon = who === "soon" && left <= soonMs
  useEffect(() => { if (who !== "soon") return; const t = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(t) }, [who])
  // The seconds aren't said out loud, only that they have begun.
  return <div className="whose"><p role="status">{who === "paused" ? <><b>{name} is paused.</b> <span className="muted">It waits until you let it go on, and never sees what you type.</span></>
    : who === "bot" ? <><b>{name} has the browser.</b> <span className="muted">Click or type in the page at any time. {name} stops at once.</span></>
      : soon ? <><b>{name} is about to go on.</b> <span className="muted">Pause it if you’re still reading.</span></>
        : who === "soon" ? <><b>You’re using the browser.</b> <span className="muted">{name} waits, and goes on once you have done nothing for a moment.</span></>
          : <><b>You’re using the browser.</b> <span className="muted">{name} never sees what you type.</span></>}</p>
    {soon && <><span className="small muted" aria-hidden="true">In {Math.ceil(left / 1000)} seconds</span><i className="until" aria-hidden="true" style={{ transform: `scaleX(${left / soonMs})` }} /></>}</div>
}

function Address({ at, act, there }: { at: string; act: (i: object) => void; there: boolean }) {
  const [text, setText] = useState<string>(), shown = at === "about:blank" ? "" : at
  return <form className="address" onSubmit={(e) => { e.preventDefault(); if (text?.trim()) act({ do: "go", address: text.trim() }); (document.activeElement as HTMLElement | null)?.blur() }}>
    <button type="button" className="tool" title="Back" disabled={!shown} onClick={() => act({ do: "back" })}><Icon name="back" /><span className="unseen">Back</span></button>
    <button type="button" className="tool" title="Load again" disabled={!shown} onClick={() => act({ do: "reload" })}><Icon name="again" /><span className="unseen">Load again</span></button>
    <input className="input" aria-label="Address" disabled={!there} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="Address" value={text ?? shown} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
  </form>
}
