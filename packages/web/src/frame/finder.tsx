// The search over every page: a few words, and then the chat, the bot or the page they name.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { line } from "../chats/connection.ts"
import { titleOf, useBots, useSessions } from "../chats/lists.tsx"
import { moreChats } from "../chats/load.ts"
import { fits, through } from "../chats/menu.tsx"
import { app } from "../chats/state.ts"
import { Icon } from "../icon.tsx"
import { move, onPhone } from "../motion.ts"
import { linkTo, pathOf, places, type Place } from "../places.ts"
import { useOver } from "../steps.ts"
import { store, useStore } from "../store.ts"
import { say } from "../words.ts"
import { Before } from "./named.tsx"
import { focusPage } from "./tabs.ts"

export const finding = store(false)
export function Finder() {
  const open = useStore(finding)
  useEffect(() => () => finding.set(false), [])
  return open && <Shown />
}
type Found = { place: Place; name: string; about?: string }
const atFirst = 12
/** What was looked for when Back closed it, for Forward. */
let before: { words: string; many: number } | undefined
function Shown() {
  const box = useRef<HTMLDialogElement>(null), [words, setWords] = useState(before?.words ?? ""), [many, setMany] = useState(before?.many ?? atFirst), find = words.trim()
  const bots = useBots(), sessions = useSessions(), next = useStore(app, (a) => a.next), told = useStore(line, (l) => l.told), on = useStore(line, (l) => l.on), [stuck, setStuck] = useState(false)
  const close = () => finding.set(false)
  useOver(true, close, () => { before = { words, many }; finding.set(true) })
  useEffect(() => { before = undefined }, [])
  // Closing it gives the focus back to what had it, which can't have it while this is over the page.
  useLayoutEffect(() => { const d = box.current!; d.showModal(); move(d, [{ transform: "translateY(-10px) scale(.97)", opacity: 0 }, { transform: "none", opacity: 1 }], 200); return () => d.close() }, [])
  const botOf = (id: string) => bots.find((b) => b.id === id), settings = places.find((p) => p.id === "settings")!
  const chats: Found[] = [...bots.map((b) => ({ place: { id: "chat" as const, chat: b.chat }, name: b.name })), ...sessions.map((c) => ({ place: { id: "chat" as const, chat: c.id }, name: titleOf(c, botOf(c.bot)), about: botOf(c.bot)?.name ?? "Fenir" }))]
  const pages: Found[] = [...places.map((p) => ({ place: { id: p.id }, name: p.name })), ...settings.tabs.filter((t) => t.id !== "keys" || !onPhone()).map((t) => ({ place: { id: "settings" as const, tab: t.id }, name: t.name, about: settings.name }))]
  // Without words it is the bots and what was open lately.
  const named = [...chats, ...pages].filter((x) => fits(find, x.name)), all = find ? [...named, ...chats.filter((x) => !named.includes(x) && fits(find, x.name, x.about ?? ""))] : chats, shown = all.slice(0, many)
  const rest = !!find && next !== null, older = rest && shown.length < many
  // The older sessions come a part at a time, for as long as there is room for what they may add.
  useEffect(() => {
    if (!older || !on) return
    let here = true
    setStuck(false)
    void moreChats().catch(() => {}).then(() => { if (here && app.get().next === next) setStuck(true) })
    return () => { here = false }
  }, [older, on, next, find])
  return <dialog className="finder" ref={box} aria-label={say("Search", "a button that opens the search")} onCancel={(e) => { e.preventDefault(); close() }} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
    <div onKeyDown={(e) => through(e, ".pick", "", () => {})}>
      <div className="find"><Icon name="look" size={18} /><input className="input" type="search" autoFocus aria-label={say("Search chats, bots and pages")} placeholder={say("Search chats, bots and pages")} value={words} autoComplete="off" spellCheck={false}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); close() } } /* a search field would only be emptied by it */} onChange={(e) => { setWords(e.target.value); setMany(atFirst) }} /></div>
      <ul>{shown.map((x) => { const link = linkTo(x.place); return <li key={pathOf(x.place)}><a className="pick" {...link} onClick={(e) => { link.onClick(e); if (e.defaultPrevented) { close(); focusPage(true) } }}><Before of={x.place} /><span className="cut">{x.name}</span>{x.about && <span className="small muted">{x.about}</span>}</a></li> })}</ul>
      {(all.length > many || (rest && !older)) && <button type="button" className="text-button small" onClick={() => setMany(many + 40)}>{say("Show more")}</button>}
      <p className="small muted" role="status">{older && (told || stuck) ? say("Older sessions aren’t on this device yet. They come when Fenir can be reached.") : older ? say("Looking through older sessions") : find && !all.length ? say("Nothing is called “{words}”.", { words: find }) : ""}</p>
    </div>
  </dialog>
}
