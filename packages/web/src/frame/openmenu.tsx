// Where something opens: here, in a tab, or beside. And what there is to open, for a new tab or beside this.
import { useEffect, useLayoutEffect, useRef } from "react"
import { useBots, useSessions } from "../chats/lists.tsx"
import { moveBot } from "../chats/order.ts"
import { through } from "../chats/menu.tsx"
import { Icon, type IconName } from "../icon.tsx"
import { move, usePhone } from "../motion.ts"
import { go, pathOf, place, type Place } from "../places.ts"
import { forBack, useOver } from "../steps.ts"
import { store, useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { keysOf } from "./keys.ts"
import { Before, useName } from "./named.tsx"
import { find, focusPage, openIn, work } from "./tabs.ts"
import { rectOf, room } from "../look/size.ts"

type Asked = { kind: "place"; from: HTMLElement; place: Place } | { kind: "tab" | "after"; from: HTMLElement }
const asked = store<Asked | undefined>(undefined)
export const openMenu = (a: Asked): void => asked.set(asked.get()?.from === a.from ? undefined : a)

/** Among the tabs, or in the header while there are none. */
export const ToSplit = () => <button className="tool to-split" title={say("Open something beside this")} aria-haspopup="menu" onClick={(e) => openMenu({ kind: "after", from: e.currentTarget })}><Icon name="split" /><span className="unseen">{say("Open something beside this")}</span></button>

export function OpenMenu() {
  const a = useStore(asked)
  useEffect(() => () => asked.set(undefined), [])
  return a && <Shown key={a.kind === "place" ? pathOf(a.place) : a.kind} asked={a} />
}
function Shown({ asked: a }: { asked: Asked }) {
  const menu = useRef<HTMLDivElement>(null), at = rectOf(a.from), row = a.from.matches("a")
  useLayoutEffect(() => {
    const { width, height } = room(), m = menu.current!, h = m.offsetHeight, by = row ? 40 : 0, x = forward() > 0 ? "20px" : "calc(100% - 20px)", down = at.bottom + 6 + h < height || at.top < height / 2
    m.style.left = `${Math.max(8, Math.min(forward() > 0 ? at.left + by : at.right - by - m.offsetWidth, width - m.offsetWidth - 8))}px`
    m.style.top = `${down ? at.bottom + 6 : Math.max(8, at.top - 6 - h)}px`
    m.style.maxHeight = `${down ? height - at.bottom - 18 : at.top - 14}px`
    m.style.transformOrigin = `${x} ${down ? "-20px" : "calc(100% + 20px)"}`
    move(m, [{ transform: "scale(.84)" }, { transform: "none" }], 200)
    m.querySelector("button")?.focus({ preventScroll: true })
  }, [])
  const close = (back: boolean) => { asked.set(undefined); if (back) a.from.focus({ preventScroll: true }) }
  useEffect(() => {
    const outside = (e: Event) => { if (!forBack(e) && !(e.target instanceof Node && (menu.current?.contains(e.target) || a.from.contains(e.target)))) close(false) }
    addEventListener("pointerdown", outside, true)
    addEventListener("resize", outside)
    const off = place.on(() => close(false)) // such as by a key
    return () => { off(); removeEventListener("pointerdown", outside, true); removeEventListener("resize", outside) }
  })
  useOver(true, () => close(true), () => { if (a.from.isConnected) asked.set(a) })
  const phone = usePhone(), bots = useBots(), nr = a.kind === "place" && a.place.id === "chat" ? bots.findIndex((b) => b.chat === (a.place as { chat: string }).chat) : -1, movable = nr >= 0 && bots.length > 1
  const label = a.kind === "place" ? movable ? say("Open or move it") : say("Ways to open it") : a.kind === "tab" ? say("Open in a new tab") : say("Open beside this")
  const choose = (f: () => void) => { close(false); f(); focusPage() }
  return <div className="menu open-menu" ref={menu} role="menu" aria-label={label} onKeyDown={(e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true) } else if (e.key === "Tab") close(true); else through(e, "button", "", () => {})
  }}>
    {a.kind === "place" ? <>{([["go", say("Open", "a chat or a page, from a menu"), "chats", () => go(a.place)], ["tab", say("Open in a new tab"), "plus", () => openIn(a.place, "tab")], ["after", say("Open beside this"), "split", () => openIn(a.place, "after")]] satisfies [string, string, IconName, () => void][])
      .filter(([id]) => id === "go" || !phone /* which shows one thing at a time */).map(([id, name, icon, f]) => <button key={id} type="button" className="pick" role="menuitem" tabIndex={-1} onClick={() => choose(f)}><Icon name={icon} /><span>{name}</span></button>)}
      {movable && ([["up", say("Move up", "a bot in the list"), -1, nr > 0], ["down", say("Move down", "a bot in the list"), 1, nr < bots.length - 1]] as const).map(([id, name, by, can]) => <button key={id} type="button" className="pick" role="menuitem" tabIndex={-1} aria-disabled={!can} onClick={() => { if (can) { close(true); moveBot(bots[nr]!.id, by) } }}><Icon name={id} /><span className="words">{name}</span>{!phone && <kbd className="small muted">{keysOf(id)}</kbd>}</button>)}</>
      : <Choices onChoose={(p) => choose(() => openIn(p, a.kind === "tab" ? "tab" : "after"))} />}
  </div>
}
function Choices({ onChoose }: { onChoose: (p: Place) => void }) {
  const bots = useBots(), sessions = useSessions(), w = useStore(work)
  const all: Place[] = [{ id: "home" }, { id: "inbox" }, ...bots.map((b) => ({ id: "chat" as const, chat: b.chat })), ...sessions.map((c) => ({ id: "chat" as const, chat: c.id })), { id: "files" }]
  return <>{all.filter((p) => !find(p, w)).map((p) => <Choice key={pathOf(p)} of={p} onChoose={onChoose} />)}<Choice of={{ id: "new" }} onChoose={onChoose} /></>
}
function Choice({ of: p, onChoose }: { of: Place; onChoose: (p: Place) => void }) {
  const name = useName(p)
  return <button type="button" className="pick" role="menuitem" tabIndex={-1} onClick={() => onChoose(p)}>{p.id === "new" ? <Icon name="plus" /> : <Before of={p} />}<span className="cut">{name}</span></button>
}
