// A bot's browser in Fenir's app, where its pages are real ones. The app lays the page in front over the frame that is
// drawn here. What is around it is this: the tabs, the address, and who has it.
import type { Bot } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { rich, say } from "../words.ts"
import { Asks, BotBrowser } from "./browser.tsx"
import { noteTaken } from "./watching.ts"

type Stand = { address: string; title: string; tab: number; tabs: number; all: { title: string; address: string }[]; turn: "bot" | "person"; waits: boolean; paused: boolean; goesOn?: number; asks?: string; words?: string }
type Told = { chat: string; stand?: Stand; away?: true; problem?: string }
type App = { browser(ask: object): Promise<unknown>; onBrowser(hear: (t: Told) => void): () => void }
/** Only Fenir's app has this. */
export const fenirApp = (globalThis as { fenirApp?: App }).fenirApp

const siteOf = (address: string) => URL.parse(address)?.host || say("New tab")
/** What a bar has to say beforehand, so that nobody is surprised. */
const soonMs = 20_000

/** The place of the frame in the window, or nothing while something lies over it: the page would cover that. */
function placeOf(e: HTMLElement | null): { x: number; y: number; width: number; height: number } | null {
  if (!e || document.visibilityState === "hidden") return null
  const r = e.getBoundingClientRect(), x = Math.max(0, r.x), y = Math.max(0, r.y), width = Math.min(innerWidth, r.right) - x, height = Math.min(innerHeight, r.bottom) - y
  if (width < 40 || height < 40) return null
  const over = [[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]].some(([a, b]) => { const at = document.elementFromPoint(x + width * a!, y + height * b!); return at && !e.contains(at) })
  // A small one can lie between those.
  const menu = over || [...document.querySelectorAll("[role=menu], [role=dialog], dialog[open]")].some((m) => { const r = m.getBoundingClientRect(); return !m.contains(e) && r.width > 0 && r.left < x + width && r.right > x && r.top < y + height && r.bottom > y })
  return menu ? null : { x, y, width, height }
}

export function AppBrowser({ app, chat, bot }: { app: App; chat: string; bot: Bot }) {
  const [now, set] = useState<Told>({ chat }), [again, setAgain] = useState(0), [ends, setEnds] = useState<number>(), [trouble, setTrouble] = useState(false), frame = useRef<HTMLDivElement>(null), bar = useRef<HTMLDivElement>(null)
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
  const s = now.stand, who = !s ? "" : s.paused ? "paused" : s.turn === "bot" ? "bot" : s.waits && s.asks === undefined ? "soon" : "person", was = useRef(who)
  useLayoutEffect(() => { if (was.current !== who) { was.current = who; rise(bar.current) } }, [who])
  /** Says what didn't count, until the next thing that does. */
  const ask = (what: object) => void app.browser(what).then((done) => setTrouble(done === false), () => setTrouble(true)), act = (input: object) => ask({ do: "input", input }), turn = (to: "bot" | "person") => ask({ do: "turn", turn: to })
  if (now.problem) return <div className="browser"><p role="alert"><b>{say("There’s nothing to see.")}</b> <span className="muted">{now.problem}</span></p><div><button type="button" className="button" onClick={() => { setTrouble(false); setAgain((n) => n + 1) }}>{say("Try again")}</button></div></div>
  // Until it can come here it is seen where it is.
  if (now.away) return <div className="browser live away"><p className="small muted">{say("{name} is in the middle of something, so its browser comes here once it’s done. Until then you see pictures of it.", { name: bot.name })}</p><BotBrowser chat={chat} bot={bot} /></div>
  return <div className="browser real">
    {s && <div className="page-tabs" role="group" aria-label={say("Tabs", "pages that are open in a browser")}>
      {s.all.map((t, i) => <div key={i} className="page-tab" data-on={i + 1 === s.tab || undefined}>
        <button type="button" className="cut" aria-current={i + 1 === s.tab || undefined} title={t.title || t.address} onClick={() => act({ do: "tab", tab: i + 1 })}>{t.title || siteOf(t.address)}</button>
        <button type="button" className="tool" title={say("Close this tab")} onClick={() => act({ do: "close", tab: i + 1 })}><Icon name="close" /><span className="unseen">{say("Close {title}", { title: t.title || siteOf(t.address) })}</span></button></div>)}
      <button type="button" className="tool" title={say("New tab")} onClick={() => act({ do: "new" })}><Icon name="plus" /><span className="unseen">{say("New tab")}</span></button></div>}
    <Address key={s?.address} at={s?.address ?? ""} act={act} there={!!s} />
    <div className="screen" data-turn={s?.turn ?? "bot"}>
      <div className="real-page" ref={frame}>
        {!s?.tabs && <p className="muted">{!s ? say("Opening", "a browser that starts") : say("No page is open. Type an address above, or {name} opens one when it needs it.", { name: bot.name })}</p>}
      </div>
      {s?.asks !== undefined && <Asks key={s.asks} what={s.asks} words={s.words} act={act} />}
    </div>
    {s && <div className="whose-turn" ref={bar}>
      <Who who={who} name={bot.name} ends={ends} />
      <div className="buttons">
        {who === "soon" && <button type="button" className="button" onClick={() => turn("bot")}>{say("Go on now")}</button>}
        <button type="button" className="button first" onClick={() => turn(s.paused ? "bot" : "person")}>{s.paused ? say("Let {name} go on", { name: bot.name }) : say("Pause", "a bot that uses the browser")}</button></div>
    </div>}
    <p className="problem small" role="alert">{trouble && say("That didn’t work. Look at the page and try again.")}</p>
  </div>
}

function Who({ who, name, ends }: { who: string; name: string; ends: number | undefined }) {
  const [, tick] = useState(0), left = ends === undefined ? 0 : Math.max(0, ends - performance.now()), soon = who === "soon" && left <= soonMs
  useEffect(() => { if (who !== "soon") return; const t = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(t) }, [who])
  // The seconds aren't said out loud, only that they have begun.
  const muted = { name, b: (inside: React.ReactNode) => <b>{inside}</b>, i: (inside: React.ReactNode) => <span className="muted">{inside}</span> }
  return <div className="turn-said"><p role="status">{who === "paused" ? rich("<b>{name} is paused.</b> <i>It waits until you let it go on, and never sees what you type.</i>", muted)
    : who === "bot" ? rich("<b>{name} has the browser.</b> <i>Click or type in the page at any time. {name} stops at once.</i>", muted)
      : soon ? rich("<b>{name} is about to go on.</b> <i>Pause it if you’re still reading.</i>", muted)
        : who === "soon" ? rich("<b>You’re using the browser.</b> <i>{name} waits, and goes on once you have done nothing for a moment.</i>", muted)
          : rich("<b>You’re using the browser.</b> <i>{name} never sees what you type.</i>", muted)}</p>
    {soon && <><span className="small muted" aria-hidden="true">{say("{n, plural, one {In # second} other {In # seconds}}", { n: Math.ceil(left / 1000) })}</span><i className="time-left" aria-hidden="true" style={{ transform: `scaleX(${left / soonMs})` }} /></>}</div>
}

function Address({ at, act, there }: { at: string; act: (i: object) => void; there: boolean }) {
  const [text, setText] = useState<string>(), shown = at === "about:blank" ? "" : at
  return <form className="address" onSubmit={(e) => { e.preventDefault(); if (text?.trim()) act({ do: "go", address: text.trim() }); (document.activeElement as HTMLElement | null)?.blur() }}>
    <button type="button" className="tool" title={say("Back", "a button of a browser")} disabled={!shown} onClick={() => act({ do: "back" })}><Icon name="back" /><span className="unseen">{say("Back", "a button of a browser")}</span></button>
    <button type="button" className="tool" title={say("Load again")} disabled={!shown} onClick={() => act({ do: "reload" })}><Icon name="again" /><span className="unseen">{say("Load again")}</span></button>
    <input className="input" aria-label={say("Address", "of a page")} disabled={!there} inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder={say("Address", "of a page")} value={text ?? shown} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
  </form>
}
