// The app around every page: the list on the left, the page or two of them, and what stands beside. On a phone, a bar at the bottom.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { About } from "../chats/about.tsx"
import { useInColorOf } from "../chats/bot.tsx"
import { AppBrowser } from "../chats/app-browser.tsx"
import { fenirApp } from "../fenir-app.ts"
import { BotBrowser } from "../chats/browser.tsx"
import { CodeChanges, worksInCode } from "../chats/code.tsx"
import { line } from "../chats/connection.ts"
import { useUnread } from "../chats/inbox.tsx"
import { Beside, titleOf } from "../chats/lists.tsx"
import { useRows } from "../chats/order.ts"
import { app, chatIn, left } from "../chats/state.ts"
import { Tasks } from "../chats/tasks.tsx"
import { Icon } from "../icon.tsx"
import { Mark, Word } from "../mark/mark.tsx"
import type { Me } from "../me.ts"
import { move, onPhone, useGlide, usePhone } from "../motion.ts"
import { Old } from "../old.tsx"
import { linkTo, placeOf, places, type Place } from "../places.ts"
import { useStore } from "../store.ts"
import { forward, rich, say } from "../words.ts"
import { useDrag } from "./drag.ts"
import { AboutEdge, ListEdge, SplitEdge } from "./edge.tsx"
import { Finder, finding } from "./finder.tsx"
import { keysOf, pressed } from "./keys.ts"
import { openMenu, OpenMenu } from "./openmenu.tsx"
import { botOf, Pane } from "./pane.tsx"
import { beside, follow, opener, panels, type Panels, resize, strip, turnList, useAboutWidth, useLies, useListWidth } from "./panels.ts"
import { placeIn, work } from "./tabs.ts"
import { ChangesBeside, TaskBeside } from "./task.tsx"
import { followTop } from "./title-bar.ts"

export function Frame({ me }: { me: Me }) {
  const { panes, on } = useStore(work), now = placeIn(panes[on]!), { open, task } = useStore(panels), width = useListWidth(), aboutWidth = useAboutWidth(), over = useLies(), phone = usePhone(), collapsed = width === strip
  const frame = useRef<HTMLDivElement>(null), all = useRef<HTMLElement>(null), was = useRef({ now, open, collapsed, width })
  const chatId = now.id === "chat" ? now.chat : undefined, chat = useStore(app, (a) => (chatId ? chatIn(a, chatId) : undefined)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined)), its = useStore(app, (a) => botOf(a, now))
  const about = beside(panels.get()), changed = useStore(app, (a) => chatIn(a, task ?? chatId ?? "")), changer = useStore(app, (a) => a.data.bots[changed?.bot ?? ""])
  // One header goes over the page and its panel. Beside another page, or another bot's place, the panel has one of its own.
  const other = useStore(app, (a) => (open === "task" || (open === "changes" && task !== undefined)) && chatIn(a, task ?? "")?.bot !== its?.id), own = over || on < panes.length - 1 || other
  const two = panes.length > 1 && !phone, tabbed = !phone && (two || panes[0]!.tabs.length > 1)

  useLayoutEffect(() => {
    const before = was.current
    was.current = { now, open, collapsed, width }
    // Its changes stay beside it when it goes from the panel to the page.
    if (before.now !== now && open === "changes" && !phone && task !== undefined && chatId === task) follow({ task: undefined })
    if (before.now !== now && open && ((phone && before.open === open /* not what opened with the page */) || (open === "task" && !about))) follow({ open: "" })
    if (before.collapsed !== collapsed) move(frame.current, [{ "--list": `${before.width}px` } as Keyframe, { "--list": `${width}px` } as Keyframe], 280)
  })
  useEffect(followTop) // whatever draws this anew can bring another color to the top edge
  // Pages that don't fit go sideways. What was just opened or shown is brought into view, and what was clicked stays under the pointer.
  useEffect(() => { if (panes.length > 2) all.current!.querySelector(".page[data-on]")?.scrollIntoView({ block: "nearest", inline: "nearest" }) }, [panes])
  useEffect(() => {
    addEventListener("keydown", pressed)
    return () => removeEventListener("keydown", pressed)
  }, [])
  // Nobody who comes after may read it, so it goes with the page.
  useEffect(() => { document.title = chat ? `${titleOf(chat, bot)}, Fenir` : "Fenir"; return () => { document.title = "Fenir" } }, [chat, bot])

  const inColorOf = useInColorOf(), covered = phone && about, told = <><Told /><Old /><Left /></>, { zone, ...drag } = useDrag(all)
  return <div className={`app${collapsed ? " collapsed" : ""}${about ? ` with-about${own ? " own-side" : ""}${over ? " over" : ""}` : ""}${tabbed ? " tabbed" : ""}`} ref={frame} style={{ "--list": `${width}px`, "--about": about ? `${aboutWidth}px` : "0px", ...(its ? inColorOf(its) : {}) }} {...drag}
    onContextMenu={(e) => { const row = phone || e.shiftKey ? null : (e.target as Element).closest<HTMLAnchorElement>(".list-in a"); if (row) { e.preventDefault(); openMenu({ kind: "place", from: row, place: placeOf(row.pathname) }) } }}>
    <List me={me} now={now} />
    <ListEdge />
    <main className={!two ? "pages" : panes.length > 2 ? "pages pair many" : "pages pair"} data-page={now.id} inert={covered} ref={all} style={two ? { gridTemplateColumns: panes.map((p) => `minmax(min(340px, 50%), ${p.part}fr)`).join(" ") } : undefined}>
      {panes.map((p, i) => (two || i === on) && <Pane key={p.id} of={p} nr={i} on={i === on} two={two} tabbed={tabbed} me={me} panel={about && i === on ? open : ""} told={!two && told} />)}
      {two && panes.slice(1).map((p, i) => <SplitEdge key={p.id} all={all} nr={i} of={placeIn(panes[i]!)} />)}
    </main>
    {/* Of several pages none is where it belongs, so it stands under them all. */}
    {two && <div className="told-row">{told}</div>}
    <Side open={about ? open : ""} task={task} own={own} over={over} width={aboutWidth} browser={bot ? say("{bot}’s browser", { bot: bot.name }) : ""} edge={<AboutEdge />}>{(view) => view === "task" ? task !== undefined && <TaskBeside key={task} id={task} beside={chatId} /> : view === "changes" ? changed && worksInCode(changed) && (task === undefined ? <CodeChanges key={changed.id} chat={changed} /> : <ChangesBeside key={task} chat={changed} bot={changer} />) : chat && (view === "tasks" ? bot && <Tasks key={bot.id} chat={chat} bot={bot} /> : view === "browser" ? bot?.browser && (fenirApp ? <AppBrowser key={chat.id} app={fenirApp} chat={chat.id} bot={bot} /> : <BotBrowser key={chat.id} chat={chat.id} bot={bot} />) : <About key={chat.id} chat={chat} bot={bot} />)}</Side>
    <Bar now={now} covered={covered} />
    {zone && <div className={zone.line ? "drop-line" : "drop-zone"} style={zone.at} />}
    <OpenMenu />
    <Finder />
  </div>
}

/** The connection, in one place that is always the same. */
function Told() {
  const told = useStore(line, (l) => l.told), [back, setBack] = useState(false), was = useRef(false), said = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    if (told) { setBack(false); was.current = true; move(said.current, [{ height: 0, opacity: 0 }, { height: `${said.current!.offsetHeight}px`, opacity: 1 }], 260); return }
    if (!was.current) return
    was.current = false
    setBack(true)
    const t = setTimeout(() => setBack(false), 1700)
    return () => clearTimeout(t)
  }, [told])
  return <div role="status">{told ? <p className="told small muted" ref={said}>{rich("<b>No connection to Fenir.</b> You can read everything here. What you write goes out when it’s back.", { b: (x: React.ReactNode) => <b>{x}</b> })}</p> : back ? <p className="told small muted"><b>{say("Connected again.")}</b></p> : null}</div>
}

/** What a person should still know of something that is gone, wherever they are by now. */
function Left() {
  const words = useStore(left, (l) => l)
  return <div role="alert">{words && <p className="told small">{words} <button type="button" className="text-button" onClick={() => left.set("")}>{say("Close", "a button")}</button></p>}</div>
}

/** The panel at the right. It slides in from the edge while the page makes room, and slides out the same way. */
function Side({ open: view, task, own, over, width, browser, edge, children }: { open: Panels["open"]; task: string | undefined; own: boolean; over: boolean; width: number; browser: string; edge: React.ReactNode; children: (view: Panels["open"]) => React.ReactNode }) {
  const open = !!view, side: RefObject<HTMLElement | null> = useRef(null), was = useRef(open), [there, setThere] = useState(open), last = useRef(view), full = useRef(width), as = useRef("")
  if (view) { last.current = view; full.current = width; as.current = `side${own ? " own" : ""}${over ? " over" : ""}` } // it still shows that while it slides out
  const shows = last.current, name = shows === "tasks" ? say("Tasks", "of a bot") : shows === "browser" ? browser : shows === "task" ? say("Task", "over the one that is open") : shows === "changes" ? say("Changes", "what a task changed in the code") : say("Profile", "what there is to know about a chat and its bot"), whole = shows === "task" || (shows === "changes" && task !== undefined), showed = useRef({ shows, wide: 0 })
  useLayoutEffect(() => {
    if (open === was.current) return
    was.current = open
    // On a phone it covers the page. The focus goes in with it, and back to where it was opened.
    if (open && onPhone()) side.current?.querySelector("button")?.focus({ preventScroll: true })
    else if (!open && whole) { if (side.current?.contains(document.activeElement) || document.activeElement === document.body) (opener.from?.isConnected ? opener.from as HTMLElement : document.querySelector<HTMLElement>(".page[data-on] .composer textarea"))?.focus({ preventScroll: true }) }
    else if (!open && (onPhone() || side.current?.contains(document.activeElement) || document.activeElement === document.body /* its edge was dragged shut */)) side.current?.parentElement?.querySelector<HTMLElement>(`.page[data-on] [data-panel="${last.current}"]`)?.focus({ preventScroll: true })
    const app = side.current?.parentElement, wide = `${side.current?.offsetWidth || 340}px`
    if (open) { setThere(true); if (onPhone()) move(side.current, [{ transform: `translateX(${100 * forward()}%)` }, { transform: "none" }], 300); else move(app, [{ "--about": "0px" } as Keyframe, { "--about": app!.style.getPropertyValue("--about") } as Keyframe], 340); return }
    const a = onPhone() ? move(side.current, [{ transform: "none" }, { transform: `translateX(${100 * forward()}%)` }], 240, { fill: "forwards" }) : move(app, [{ "--about": wide } as Keyframe, { "--about": "0px" } as Keyframe], 260)
    if (a) a.onfinish = a.oncancel = () => { a.cancel(); setThere(false) }; else setThere(false)
  }, [open])
  // From one to the other it only gets wider or narrower.
  useLayoutEffect(() => {
    const { shows: before, wide } = showed.current, e = side.current
    if (open && before !== shows && wide && !onPhone()) move(e!.parentElement, [{ "--about": `${wide}px` } as Keyframe, { "--about": e!.parentElement!.style.getPropertyValue("--about") } as Keyframe], 280)
    // What was pressed in it is gone with what stood there.
    if (open && before !== shows && document.activeElement === document.body) e!.querySelector<HTMLElement>(before === "task" && shows === "tasks" ? ".side-in a, .side-in button" : "button")?.focus({ preventScroll: true })
    showed.current = { shows, wide: open ? parseFloat(e?.parentElement?.style.getPropertyValue("--about") ?? "") || 0 : 0 }
  })
  if (!open && !there) return null
  return <>{open && edge}<aside className={as.current} ref={side} aria-label={shows === "tasks" ? say("Its tasks") : shows === "browser" || shows === "task" ? name : shows === "changes" ? say("What it changed") : say("About this chat")} data-shows={shows} inert={!open}>
    {whole ? <div className="side-whole" style={{ "--wide": `${full.current}px` }}>{children(shows)}</div> : <><div className="side-top"><h2 className="cut">{name}</h2><button className="tool" title={say("Close", "a button")} onClick={() => resize({ open: "" }, false)}><Icon name="close" /><span className="unseen">{shows === "browser" ? say("Close {what}", { what: name }) : shows === "tasks" ? say("Close the tasks") : shows === "changes" ? say("Close the changes") : say("Close the profile")}</span></button></div>
    <div className="side-in" key={shows} style={{ "--wide": `${full.current}px` }}>{children(shows)}</div></>}</aside></>
}

/** How much is new there, beside the name or at the corner of the icon. */
const Count = ({ of }: { of: string }) => (of ? <span className="count" data-n={of} /> : null)
const said = (p: (typeof places)[number], unread: string) => (p.id === "inbox" && unread ? { "aria-label": say("{place}, {n} new", { place: p.name, n: unread }) } : {})

function List({ me, now }: { me: Me; now: Place }) {
  const nav = useRef<HTMLElement>(null), collapsed = useListWidth() === strip, unread = useUnread()
  const chosen = (id: Place["id"]) => ((now.id === "skill" ? "skills" : now.id) === id ? { "aria-current": "page" as const, "data-chosen": "" } : {})
  useRows() // or its rows would glide late, with the next thing that changes here
  useGlide(nav)
  return <nav className="list" aria-label={say("Main", "the menu of the whole app")} ref={nav}>
    <div className="brand"><Mark sign="idle" width={35} height={35} /><Word /></div>
    <button className="tool fold" aria-expanded={!collapsed} title={collapsed ? say("Open the list (Ctrl B)") : say("Collapse the list (Ctrl B)")} onClick={turnList}>
      <Icon name="side" /><span className="unseen">{collapsed ? say("Open the list") : say("Collapse the list")}</span>
    </button>
    <div className="list-in">
      <button type="button" className="pick" title={say("Search ({keys})", { keys: keysOf("find") })} aria-haspopup="dialog" onClick={() => finding.set(true)}><Icon name="look" /><span className="words">{say("Search", "a button that opens the search")}</span></button>
      {places.filter((p) => p.id !== "settings" && p.id !== "chats").map((p) => <a key={p.id} className="pick" title={p.name} {...linkTo({ id: p.id })} {...chosen(p.id)} {...said(p, unread)}><Icon name={p.icon} /><span className="words">{p.name}</span>{p.id === "inbox" && <Count of={unread} />}</a>)}
      <Beside now={now} />
    </div>
    <a className="pick" title={say("Settings", "the page with all of them")} aria-label={say("{name}, Settings", { name: me.name })} {...linkTo({ id: "settings" })} {...chosen("settings")}>
      <span className="person" data-letter={[...me.name][0]} /><span className="words">{me.name}</span><Icon name="gear" />
    </a>
  </nav>
}

function Bar({ now, covered }: { now: Place; covered: boolean }) {
  const bar = useRef<HTMLElement>(null), unread = useUnread()
  useGlide(bar)
  return <nav className="bar" aria-label={say("Main", "the menu of the whole app")} inert={covered} ref={bar}>
    {places.map((p) => <a key={p.id} {...linkTo({ id: p.id })} {...((now.id === "chat" || now.id === "new" || now.id === "bot" || now.id === "memory" ? "chats" : now.id === "skill" ? "skills" : now.id === "soon" ? "home" : now.id) === p.id ? { "aria-current": "page" as const, "data-chosen": "" } : {})}{...said(p, unread)}><Icon name={p.icon} />{p.name}{p.id === "inbox" && <Count of={unread} />}</a>)}
  </nav>
}
