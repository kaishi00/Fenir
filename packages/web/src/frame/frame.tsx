// The app around every page: the list on the left, one header, and the page. On a phone, a bar at the bottom.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { About } from "../chats/about.tsx"
import { BusyFace, Face, useInColorOf } from "../chats/bot.tsx"
import { BotBrowser, Taken } from "../chats/browser.tsx"
import { Chat, useGone } from "../chats/chat.tsx"
import { CodeChanges, worksInCode } from "../chats/code.tsx"
import { Composer } from "../chats/composer.tsx"
import { line } from "../chats/connection.ts"
import { Beside, titleOf } from "../chats/lists.tsx"
import { loading } from "../chats/load.ts"
import { Make } from "../chats/make.tsx"
import { WhatItRemembers } from "../chats/memory.tsx"
import { New } from "../chats/new.tsx"
import { Inbox, useUnread } from "../chats/inbox.tsx"
import { ComingUp } from "../chats/reminders.tsx"
import { OneSchedule } from "../chats/schedule.tsx"
import { app, chatIn, inOrder, left } from "../chats/state.ts"
import { isOpen, needsYou, Tasks, useTasks } from "../chats/tasks.tsx"
import { Files } from "../files/page.tsx"
import { Icon } from "../icon.tsx"
import { Mark, Word } from "../mark/mark.tsx"
import type { Me } from "../me.ts"
import { arrive, move, onPhone, useGlide, usePhone } from "../motion.ts"
import { go, linkTo, pathOf, place, places, type Place } from "../places.ts"
import { Settings } from "../settings/settings.tsx"
import { Sign, Status } from "../status.tsx"
import { useStore } from "../store.ts"
import { dateOf } from "../chats/when.ts"
import { forward, rich, say } from "../words.ts"
import { AboutEdge, ListEdge } from "./edge.tsx"
import { Home } from "./home.tsx"
import { beside, opener, openTask, panels, type Panels, resize, strip, turnList, useAboutWidth, useListWidth } from "./panels.ts"
import { ChangesBeside, TaskBeside } from "./task.tsx"

/** How deep a page lies: what opens from another comes in from the right, and going back leads left. */
const depth = (p: Place) => (p.id === "home" ? 0 : p.id === "inbox" ? 1 : p.id === "chats" ? 2 : p.id === "files" ? 3 : p.id === "settings" ? 10 + places.find((x) => x.id === "settings")!.tabs.findIndex((t) => t.id === p.tab) : p.id === "memory" || (p.id === "soon" && p.schedule) ? 6 : 5)

export function Frame({ me }: { me: Me }) {
  const now = useStore(place), { open, task } = useStore(panels), width = useListWidth(), aboutWidth = useAboutWidth(), collapsed = width === strip
  const frame = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), was = useRef({ now, open, collapsed, width })
  const chatId = now.id === "chat" ? now.chat : undefined, chat = useStore(app, (a) => (chatId ? chatIn(a, chatId) : undefined)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined))
  // A chat, a new session and what a bot remembers are that bot's place, in its color.
  const its = useStore(app, (a) => (now.id === "chat" ? bot : now.id === "memory" ? a.data.bots[now.bot] : now.id === "new" ? (now.bot && a.data.bots[now.bot]) || inOrder(a.data.bots)[0] : undefined))
  const about = beside(panels.get()), changed = useStore(app, (a) => chatIn(a, task ?? chatId ?? "")), botOf = useStore(app, (a) => a.data.bots[changed?.bot ?? ""])
  // A task beside another place than its bot's has that bot's color over it.
  const own = useStore(app, (a) => (open === "task" || (open === "changes" && task !== undefined)) && chatIn(a, task ?? "")?.bot !== its?.id)

  useLayoutEffect(() => {
    const before = was.current
    was.current = { now, open, collapsed, width }
    if (before.now !== now) {
      if (now.id !== "chat") page.current!.scrollTop = 0
      // Its changes stay beside it when it goes from the panel to the page.
      if (panels.get().open === "changes" && !onPhone() && now.id === "chat" && now.chat === panels.get().task) resize({ task: undefined }, false)
      if (panels.get().open && ((onPhone() && before.open === open /* not what opened with the page */) || (panels.get().open === "task" && now.id === "chat" && now.chat === panels.get().task))) resize({ open: "" }, false)
      if (now.id !== "settings" || before.now.id !== "settings") arrive(page.current!.firstElementChild, depth(now) < depth(before.now) ? -20 : 20)
    }
    if (before.collapsed !== collapsed) move(frame.current, [{ "--list": `${before.width}px` } as Keyframe, { "--list": `${width}px` } as Keyframe], 280)
  })
  /** Further down, the face in the header gets small, so that nothing is read past it. */
  const small = () => { const p = page.current!; p.parentElement!.toggleAttribute("data-down", p.scrollTop > 4) }
  useLayoutEffect(small)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyB") return
      e.preventDefault()
      const p = panels.get()
      if (e.altKey) resize({ open: p.open === "profile" ? "" : "profile" }); else turnList()
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [])
  // Nobody who comes after may read it, so it goes with the page.
  useEffect(() => { document.title = chat ? `${titleOf(chat, bot)}, Fenir` : "Fenir"; return () => { document.title = "Fenir" } }, [chat, bot])

  const gone = useGone(chatId), inColorOf = useInColorOf(), writes = now.id === "home" || (now.id === "chat" && !gone) || now.id === "new", covered = usePhone() && about
  return <div className={`app${collapsed ? " collapsed" : ""}${about ? ` with-about${own ? " own-side" : ""}` : ""}`} ref={frame} style={{ "--list": `${width}px`, "--about": about ? `${aboutWidth}px` : "0px", ...(its ? inColorOf(its) : {}) }}>
    <List me={me} now={now} />
    <ListEdge />
    <main className="page" data-page={now.id} inert={covered}>
      {now.id !== "settings" && <header className={its ? "top its" : "top"}><div className={now.id === "home" ? "in wide-in" : "in"}><Top now={now} chat={chat} bot={bot} open={about ? open : ""} /></div></header>}
      <div className="scroll" ref={page} onScroll={small} tabIndex={now.id === "chat" ? 0 : undefined} {...(now.id === "chat" ? { role: "region", "aria-label": say("Chat", "the messages of one") } : {})}><div className={now.id === "home" ? "in wide-in" : "in"} key={pathOf(now).replace(/^\/(new|settings).*/, "$1")}>
        {now.id === "home" ? <Home me={me} /> : now.id === "settings" ? <Settings tab={now.tab} me={me} /> : now.id === "chat" ? <Chat id={now.chat} /> : now.id === "new" ? <New bot={now.bot} /> : now.id === "bot" ? <Make /> : now.id === "files" ? <Files me={me} /> : now.id === "memory" ? <WhatItRemembers id={now.bot} /> : now.id === "soon" ? now.schedule ? <OneSchedule id={now.schedule} /> : <ComingUp /> : now.id === "inbox" ? <Inbox /> : <div className="as-page"><Beside now={now} /></div>}
      </div></div>
      <div className="dock"><div className={now.id === "home" ? "in wide-in" : "in"}><div className="home-main"><Told /><Left />{chat && bot && <Taken chat={chat.id} bot={bot} />}{writes && <Composer place={now} />}</div></div></div>
    </main>
    <Side open={about ? open : ""} task={task} width={aboutWidth} browser={bot ? say("{bot}’s browser", { bot: bot.name }) : ""} edge={<AboutEdge />}>{(view) => view === "task" ? task !== undefined && <TaskBeside key={task} id={task} beside={chatId} /> : view === "changes" ? changed && worksInCode(changed) && (task === undefined ? <CodeChanges key={changed.id} chat={changed} /> : <ChangesBeside key={task} chat={changed} bot={botOf} />) : chat && (view === "tasks" ? bot && <Tasks key={bot.id} chat={chat} bot={bot} /> : view === "browser" ? bot?.browser && <BotBrowser key={chat.id} chat={chat.id} bot={bot} /> : <About chat={chat} bot={bot} />)}</Side>
    <Bar now={now} covered={covered} />
  </div>
}

type Known = ReturnType<typeof chatIn>
function Top({ now, chat, bot, open }: { now: Place; chat: Known; bot: Parameters<typeof About>[0]["bot"]; open: Panels["open"] }) {
  const of = useStore(app, (a) => (now.id === "memory" ? a.data.bots[now.bot] : undefined)), slow = useSlow(now.id === "chat" ? now.chat : undefined)
  if (now.id === "home") return <h1>{dateOf(Date.now())}</h1>
  if (now.id === "chats" || now.id === "files") return <h1>{now.id === "chats" ? say("Chats", "the page with all of them") : say("Files", "the page with all of them")}</h1>
  const from = chat?.task?.from
  const back = from !== undefined ? <a className="tool back always" title={say("The chat it belongs to")} {...linkTo({ id: "chat", chat: from })}><Icon name="back" /><span className="unseen">{say("Back to the chat it belongs to")}</span></a> : <a className="tool back" title={say("Chats", "the page with all of them")} {...linkTo({ id: "chats" })}><Icon name="back" /><span className="unseen">{say("Back to the chats")}</span></a>
  if (now.id === "new" || now.id === "bot") return <>{back}<h1>{now.id === "bot" ? say("New bot") : say("New session")}</h1></>
  if (now.id === "soon" && now.schedule) return <><a className="tool back always" title={say("Coming up")} {...linkTo({ id: "soon" })}><Icon name="back" /><span className="unseen">{say("Back to Coming up")}</span></a><h1>{say("Scheduled task")}</h1></>
  if (now.id === "inbox") return <h1>{say("Inbox", "the page with what is new")}</h1>
  if (now.id === "soon") return <><a className="tool back always" title={say("Home", "the first page")} {...linkTo({ id: "home" })}><Icon name="back" /><span className="unseen">{say("Back to Home")}</span></a><h1>{say("Coming up")}</h1></>
  if (now.id === "memory") return <><a className="tool back always" title={of?.name ?? say("Chats", "the page with all of them")} {...linkTo(of ? { id: "chat", chat: of.chat } : { id: "chats" })}><Icon name="back" /><span className="unseen">{of ? say("Back to {bot}", { bot: of.name }) : say("Back to the chats")}</span></a>{of && <span className="top-face"><Face bot={of} /></span>}<h1 className="cut">{of ? say("What {bot} remembers", { bot: of.name }) : say("What it remembers")}</h1></>
  return <>{back}{chat && <span className="top-face"><BusyFace bot={bot} chat={chat.id} here moves /></span>}<div className="its-name"><h1 className="cut" data-task={chat?.task ? "" : undefined}>{chat ? titleOf(chat, bot) : say("Chat", "one that isn't loaded yet")}</h1>
    {chat && <div className="its-state small">{slow ? <span className="slow" role="status">{say("Updating", "a chat that new messages are still coming for")}</span> : <>{chat.kind === "session" && <span className="with">{say("with {bot}", { bot: bot?.name ?? "Fenir" })}</span>}<Status chat={chat.id} /></>}</div>}</div>
    <span className="space" />
    {chat && bot?.browser && <button className="tool" data-panel="browser" aria-expanded={open === "browser"} title={say("{bot}’s browser", { bot: bot.name })} onClick={() => resize({ open: open === "browser" ? "" : "browser" }, false)}><Icon name="globe" /><span className="unseen">{say("{bot}’s browser", { bot: bot.name })}</span></button>}
    {chat && bot && <ItsTasks bot={bot.id} open={open === "tasks"} />}
    {from !== undefined && <button className="tool with-room" title={say("Show it beside its chat")} onClick={() => { const { id } = chat!; go({ id: "chat", chat: from }); openTask(id) }}><Icon name="beside" /><span className="unseen">{say("Show it beside its chat")}</span></button>}
    {chat && <button className="button quiet-button" data-panel="profile" aria-expanded={open === "profile"} title={say("About this chat (Ctrl Alt B)")} onClick={() => resize({ open: open === "profile" ? "" : "profile" }, false)}>{say("Profile", "what there is to know about a chat and its bot")}</button>}</>
}
/** Opens them beside the chat, and says how many are open. */
function ItsTasks({ bot, open }: { bot: string; open: boolean }) {
  const all = useTasks(bot).filter(isOpen), needs = all.some((c) => needsYou(c.task))
  return <button className="button quiet-button" data-panel="tasks" aria-expanded={open} title={say("Its tasks")} onClick={() => resize({ open: open ? "" : "tasks" }, false)} aria-label={!all.length ? say("Tasks", "of a bot") : needs ? say("Tasks {n, number} open, one needs you", { n: all.length }) : say("Tasks {n, number} open", { n: all.length })}>{say("Tasks", "of a bot")}{" "}{all.length > 0 && <span className="muted">{all.length}</span>}{needs && <Sign of="attention" />}</button>
}
/** Whether this chat's messages are taking longer than anyone would notice. */
function useSlow(chat: string | undefined): boolean {
  const on = useStore(loading, (l) => chat !== undefined && l.includes(chat)), known = useStore(app, (a) => chat !== undefined && Object.hasOwn(a.older, chat)), [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!on || !known) { setSlow(false); return }
    const t = setTimeout(() => setSlow(true), 400)
    return () => clearTimeout(t)
  }, [on, known])
  return slow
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
function Side({ open: view, width, browser, task, edge, children }: { open: Panels["open"]; task: string | undefined; width: number; browser: string; edge: React.ReactNode; children: (view: Panels["open"]) => React.ReactNode }) {
  const open = !!view, side: RefObject<HTMLElement | null> = useRef(null), was = useRef(open), [there, setThere] = useState(open), last = useRef(view), full = useRef(width)
  if (view) { last.current = view; full.current = width } // it still shows that while it slides out
  const shows = last.current, name = shows === "tasks" ? say("Tasks", "of a bot") : shows === "browser" ? browser : shows === "task" ? say("Task", "over the one that is open") : shows === "changes" ? say("Changes", "what a task changed in the code") : say("Profile", "what there is to know about a chat and its bot"), whole = shows === "task" || (shows === "changes" && task !== undefined), showed = useRef({ shows, wide: 0 })
  useLayoutEffect(() => {
    if (open === was.current) return
    was.current = open
    // On a phone it covers the page. The focus goes in with it, and back to where it was opened.
    if (open && onPhone()) side.current?.querySelector("button")?.focus({ preventScroll: true })
    else if (!open && whole) { if (side.current?.contains(document.activeElement) || document.activeElement === document.body) (opener.from?.isConnected ? opener.from as HTMLElement : document.getElementById("message"))?.focus({ preventScroll: true }) }
    else if (!open && (onPhone() || side.current?.contains(document.activeElement) || document.activeElement === document.body /* its edge was dragged shut */)) side.current?.parentElement?.querySelector<HTMLElement>(`.page [data-panel="${last.current}"]`)?.focus({ preventScroll: true })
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
    if (open && before !== shows && document.activeElement === document.body) e!.querySelector<HTMLElement>(before === "task" && shows === "tasks" ? ".side-in a, button" : "button")?.focus({ preventScroll: true })
    showed.current = { shows, wide: open ? parseFloat(e?.parentElement?.style.getPropertyValue("--about") ?? "") || 0 : 0 }
  })
  if (!open && !there) return null
  return <>{open && edge}<aside className="side" ref={side} aria-label={shows === "tasks" ? say("Its tasks") : shows === "browser" || shows === "task" ? name : shows === "changes" ? say("What it changed") : say("About this chat")} data-shows={shows} inert={!open}>
    {whole ? <div className="side-whole" style={{ "--wide": `${full.current}px` }}>{children(shows)}</div> : <><div className="side-top"><h2 className="cut">{name}</h2><button className="tool" title={say("Close", "a button")} onClick={() => resize({ open: "" }, false)}><Icon name="close" /><span className="unseen">{shows === "browser" ? say("Close {what}", { what: name }) : shows === "tasks" ? say("Close the tasks") : shows === "changes" ? say("Close the changes") : say("Close the profile")}</span></button></div>
    <div className="side-in" key={shows} style={{ "--wide": `${full.current}px` }}>{children(shows)}</div></>}</aside></>
}

/** How much is new there, beside the name or at the corner of the icon. */
const Count = ({ of }: { of: string }) => (of ? <span className="count" data-n={of} /> : null)
const said = (p: (typeof places)[number], unread: string) => (p.id === "inbox" && unread ? { "aria-label": say("{place}, {n} new", { place: p.name, n: unread }) } : {})

function List({ me, now }: { me: Me; now: Place }) {
  const nav = useRef<HTMLElement>(null), collapsed = useListWidth() === strip, unread = useUnread()
  const chosen = (id: Place["id"]) => (now.id === id ? { "aria-current": "page" as const, "data-chosen": "" } : {})
  useGlide(nav)
  return <nav className="list" aria-label={say("Main", "the menu of the whole app")} ref={nav}>
    <div className="brand"><Mark sign="idle" width={35} height={35} /><Word /></div>
    <button className="tool fold" aria-expanded={!collapsed} title={collapsed ? say("Open the list (Ctrl B)") : say("Collapse the list (Ctrl B)")} onClick={turnList}>
      <Icon name="side" /><span className="unseen">{collapsed ? say("Open the list") : say("Collapse the list")}</span>
    </button>
    <div className="list-in">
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
    {places.map((p) => <a key={p.id} {...linkTo({ id: p.id })} {...((now.id === "chat" || now.id === "new" || now.id === "bot" || now.id === "memory" ? "chats" : now.id === "soon" ? "home" : now.id) === p.id ? { "aria-current": "page" as const, "data-chosen": "" } : {})}{...said(p, unread)}><Icon name={p.icon} />{p.name}{p.id === "inbox" && <Count of={unread} />}</a>)}
  </nav>
}
