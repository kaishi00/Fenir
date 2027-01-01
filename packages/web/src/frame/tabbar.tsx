// The tabs of a page. They stand on its header, and the open one is a piece of it.
import { useLayoutEffect, useRef } from "react"
import { inColorOf } from "../chats/bot.tsx"
import { app } from "../chats/state.ts"
import { Icon } from "../icon.tsx"
import { move } from "../motion.ts"
import { pathOf, type Place } from "../places.ts"
import { Status } from "../status.tsx"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { Before, useName } from "./named.tsx"
import { openMenu, ToSplit } from "./openmenu.tsx"
import { botOf } from "./pane.tsx"
import { close, keyOf, show, type Pane } from "./tabs.ts"

export function Tabs({ of, nr }: { of: Pane; nr: number }) {
  const all = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { all.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }) }, [of.at])
  /** The keyboard stays with the tabs when one is closed there. */
  const shut = (at: number) => { close(nr, at); requestAnimationFrame(() => (document.querySelector<HTMLElement>('[data-on] [role="tab"][aria-selected="true"]') ?? document.querySelector<HTMLElement>("[data-on] .composer textarea"))?.focus({ preventScroll: true })) }
  return <div className="tabs" data-pane={of.id}>
    <div className="tab-list" role="tablist" aria-label={say("Open here", "over the tabs of a page")} ref={all} onKeyDown={(e) => {
      const n = of.tabs.length, to = e.key === "ArrowRight" ? (of.at + forward() + n) % n : e.key === "ArrowLeft" ? (of.at - forward() + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : undefined
      if (e.key === "Delete") { e.preventDefault(); shut(of.at) }
      if (to === undefined) return
      e.preventDefault()
      show(nr, to)
      requestAnimationFrame(() => all.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
    }}>{of.tabs.map((p, at) => <Tab key={keyOf(p)} of={p} on={at === of.at} onShow={() => show(nr, at)} onClose={() => shut(at)} />)}</div>
    <button type="button" className="tool" title={say("Open in a new tab")} aria-haspopup="menu" onClick={(e) => openMenu({ kind: "tab", from: e.currentTarget })}><Icon name="plus" size={17} /><span className="unseen">{say("Open in a new tab")}</span></button>
    <ToSplit />
  </div>
}
function Tab({ of: p, on, onShow, onClose }: { of: Place; on: boolean; onShow: () => void; onClose: () => void }) {
  const name = useName(p), bot = useStore(app, (a) => botOf(a, p)), one = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { move(one.current, [{ transform: "translateY(14px)" }, { transform: "none" }], 220) }, [])
  return <div className={bot ? "tab its" : "tab"} role="presentation" ref={one} data-shows={on ? "" : undefined} data-place={pathOf(p)} draggable style={bot ? inColorOf(bot) : undefined}
    onMouseDown={(e) => { if (e.button === 1) e.preventDefault() }} onAuxClick={(e) => { if (e.button === 1) onClose() }}>
    <button type="button" role="tab" aria-selected={on} aria-keyshortcuts="Delete" tabIndex={on ? 0 : -1} title={name} onClick={onShow}><Before of={p} /><span className="cut">{name}</span>{p.id === "chat" && !on && <Status chat={p.chat} words="unseen" />}</button>
    {/* Only tabs may be among tabs for a screen reader. There, and by keyboard, Delete closes one. */}
    <button type="button" className="tool" tabIndex={-1} aria-hidden title={say("Close “{title}”", { title: name })} onClick={onClose}><Icon name="close" size={14} /></button>
  </div>
}
