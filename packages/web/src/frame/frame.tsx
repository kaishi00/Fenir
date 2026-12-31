// The app around every page: the list on the left, one header, and the page. On a phone, a bar at the bottom.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { About } from "../chats/about.tsx"
import { Face } from "../chats/bot.tsx"
import { BotBrowser, Taken } from "../chats/browser.tsx"
import { Chat, useGone } from "../chats/chat.tsx"
import { Composer } from "../chats/composer.tsx"
import { line } from "../chats/connection.ts"
import { Beside, titleOf } from "../chats/lists.tsx"
import { loading } from "../chats/load.ts"
import { Make } from "../chats/make.tsx"
import { WhatItRemembers } from "../chats/memory.tsx"
import { New } from "../chats/new.tsx"
import { ComingUp } from "../chats/reminders.tsx"
import { app, chatIn } from "../chats/state.ts"
import { Files } from "../files/page.tsx"
import { Icon } from "../icon.tsx"
import { Mark, Word } from "../mark/mark.tsx"
import type { Me } from "../me.ts"
import { arrive, move, onPhone, useGlide, usePhone } from "../motion.ts"
import { linkTo, pathOf, place, places, type Place } from "../places.ts"
import { Settings, SettingsTabs } from "../settings/settings.tsx"
import { useStore } from "../store.ts"
import { AboutEdge, ListEdge } from "./edge.tsx"
import { Home } from "./home.tsx"
import { panels, resize, useAboutWidth, useListWidth } from "./panels.ts"

/** How deep a page lies: what opens from another comes in from the right, and going back leads left. */
const depth = (p: Place) => (p.id === "home" ? 0 : p.id === "chats" ? 1 : p.id === "files" ? 2 : p.id === "settings" ? 10 + places.find((x) => x.id === "settings")!.tabs.findIndex((t) => t.id === p.tab) : p.id === "memory" ? 6 : 5)

export function Frame({ me }: { me: Me }) {
  const now = useStore(place), { collapsed, open, shows } = useStore(panels), width = useListWidth(), aboutWidth = useAboutWidth()
  const frame = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), was = useRef({ now, collapsed, width })
  const chatId = now.id === "chat" ? now.chat : undefined, chat = useStore(app, (a) => (chatId ? chatIn(a, chatId) : undefined)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined))
  const about = open && !!chat && (shows === "about" || !!bot?.browser)

  useLayoutEffect(() => {
    const before = was.current
    was.current = { now, collapsed, width }
    if (before.now !== now) {
      if (now.id !== "chat") page.current!.scrollTop = 0
      if (panels.get().open && onPhone()) resize({ open: false }, false)
      arrive(page.current!.firstElementChild, depth(now) < depth(before.now) ? -20 : 20)
    }
    if (before.collapsed !== collapsed) move(frame.current, [{ "--list": `${before.width}px` } as Keyframe, { "--list": `${width}px` } as Keyframe], 280)
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyB") return
      e.preventDefault()
      const p = panels.get()
      resize(e.altKey ? { open: !p.open || p.shows !== "about", shows: "about" } : { collapsed: !p.collapsed })
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [])
  // Nobody who comes after may read it, so it goes with the page.
  useEffect(() => { document.title = chat ? `${titleOf(chat, bot)}, Fenir` : "Fenir"; return () => { document.title = "Fenir" } }, [chat, bot])

  const gone = useGone(chatId), writes = now.id === "home" || (now.id === "chat" && !gone) || now.id === "new", covered = usePhone() && about
  return <div className={`app${collapsed ? " collapsed" : ""}${about ? " with-about" : ""}`} ref={frame} style={{ "--list": `${width}px`, "--about": about ? `${aboutWidth}px` : "0px" }}>
    <List me={me} now={now} />
    <ListEdge />
    <main className="page" data-page={now.id} inert={covered}>
      <header className="top"><div className={now.id === "home" ? "in wide-in" : "in"}><Top now={now} chat={chat} bot={bot} open={about ? shows : undefined} /></div></header>
      <div className="scroll" ref={page} tabIndex={now.id === "chat" ? 0 : undefined} {...(now.id === "chat" ? { role: "region", "aria-label": "Chat" } : {})}><div className={now.id === "home" ? "in wide-in" : "in"} key={pathOf(now).replace(/^\/new.*/, "/new")}>
        {now.id === "home" ? <Home me={me} /> : now.id === "settings" ? <Settings tab={now.tab!} me={me} /> : now.id === "chat" ? <Chat id={now.chat} /> : now.id === "new" ? <New bot={now.bot} /> : now.id === "bot" ? <Make /> : now.id === "files" ? <Files me={me} /> : now.id === "memory" ? <WhatItRemembers id={now.bot} /> : now.id === "soon" ? <ComingUp /> : <div className="as-page"><Beside now={now} /></div>}
      </div></div>
      <div className="dock"><div className={now.id === "home" ? "in wide-in home" : "in"}><div className="home-main"><Told />{chat && bot && <Taken chat={chat.id} bot={bot} />}{writes && <Composer place={now} />}</div></div></div>
    </main>
    <Side open={about} shows={shows} title={shows === "browser" && bot ? `${bot.name}’s browser` : "Profile"} edge={<AboutEdge />}>{chat && (shows === "browser" ? bot?.browser && <BotBrowser key={chat.id} chat={chat.id} bot={bot} /> : <About chat={chat} bot={bot} />)}</Side>
    <Bar now={now} covered={covered} />
  </div>
}

type Known = ReturnType<typeof chatIn>
function Top({ now, chat, bot, open }: { now: Place; chat: Known; bot: Parameters<typeof About>[0]["bot"]; open: "about" | "browser" | undefined }) {
  const of = useStore(app, (a) => (now.id === "memory" ? a.data.bots[now.bot] : undefined)), slow = useSlow(now.id === "chat" ? now.chat : undefined)
  if (now.id === "settings") return <SettingsTabs tab={now.tab!} />
  if (now.id === "home") return <h1>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h1>
  if (now.id === "chats" || now.id === "files") return <h1>{now.id === "chats" ? "Chats" : "Files"}</h1>
  const back = <a className="tool back" title="Chats" {...linkTo({ id: "chats" })}><Icon name="back" /><span className="unseen">Back to the chats</span></a>
  if (now.id === "new" || now.id === "bot") return <>{back}<h1>New {now.id === "bot" ? "bot" : "session"}</h1></>
  if (now.id === "soon") return <><a className="tool back always" title="Home" {...linkTo({ id: "home" })}><Icon name="back" /><span className="unseen">Back to Home</span></a><h1>Coming up</h1></>
  if (now.id === "memory") return <><a className="tool back always" title={of?.name ?? "Chats"} {...linkTo(of ? { id: "chat", chat: of.chat } : { id: "chats" })}><Icon name="back" /><span className="unseen">Back to {of?.name ?? "the chats"}</span></a>{of && <Face bot={of} />}<h1 className="cut">What {of?.name ?? "it"} remembers</h1></>
  return <>{back}{chat && <Face bot={bot} />}<h1 className="cut">{chat ? titleOf(chat, bot) : "Chat"}</h1>
    {slow ? <span className="small muted slow" role="status">Updating</span> : chat?.kind === "session" && <span className="small muted with">with {bot?.name}</span>}
    <span className="space" />
    {chat && bot?.browser && <button className="tool" data-opens="browser" aria-expanded={open === "browser"} title={`${bot.name}’s browser`} onClick={() => resize({ open: open !== "browser", shows: "browser" }, false)}><Icon name="globe" /><span className="unseen">{bot.name}’s browser</span></button>}
    {chat && <button className="button quiet-button" data-opens="about" aria-expanded={open === "about"} title="About this chat (Ctrl Alt B)" onClick={() => resize({ open: open !== "about", shows: "about" }, false)}>Profile</button>}</>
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
  return <div role="status">{told ? <p className="told small muted" ref={said}><b>No connection to Fenir.</b> You can read everything here. What you write goes out when it’s back.</p> : back ? <p className="told small muted"><b>Connected again.</b></p> : null}</div>
}

/** The panel at the right. It slides in from the edge while the page makes room, and slides out the same way. */
function Side({ open, shows, title, edge, children }: { open: boolean; shows: "about" | "browser"; title: string; edge: React.ReactNode; children: React.ReactNode }) {
  const side: RefObject<HTMLElement | null> = useRef(null), was = useRef(open), showed = useRef({ shows, wide: 0 }), [there, setThere] = useState(open)
  useLayoutEffect(() => {
    if (open === was.current) return
    was.current = open
    // On a phone it covers the page. The focus goes in with it, and back to where it was opened.
    if (open && onPhone()) side.current?.querySelector("button")?.focus({ preventScroll: true })
    else if (!open && (onPhone() || side.current?.contains(document.activeElement))) side.current?.parentElement?.querySelector<HTMLElement>(`.top [data-opens="${shows}"]`)?.focus({ preventScroll: true })
    const app = side.current?.parentElement, wide = `${side.current?.offsetWidth || 340}px`
    if (open) { setThere(true); if (onPhone()) move(side.current, [{ transform: "translateX(100%)" }, { transform: "none" }], 300); else move(app, [{ "--about": "0px" } as Keyframe, { "--about": app!.style.getPropertyValue("--about") } as Keyframe], 340); return }
    const a = onPhone() ? move(side.current, [{ transform: "none" }, { transform: "translateX(100%)" }], 240, { fill: "forwards" }) : move(app, [{ "--about": wide } as Keyframe, { "--about": "0px" } as Keyframe], 260)
    if (a) a.onfinish = a.oncancel = () => { a.cancel(); setThere(false) }; else setThere(false)
  }, [open])
  // From one to the other it only gets wider or narrower.
  useLayoutEffect(() => {
    const { shows: before, wide } = showed.current, e = side.current
    if (open && before !== shows && wide && !onPhone()) move(e!.parentElement, [{ "--about": `${wide}px` } as Keyframe, { "--about": e!.parentElement!.style.getPropertyValue("--about") } as Keyframe], 280)
    showed.current = { shows, wide: open ? parseFloat(e?.parentElement?.style.getPropertyValue("--about") ?? "") || 0 : 0 }
  })
  if (!open && !there) return null
  return <>{open && edge}<aside className="side" ref={side} aria-label={shows === "browser" ? title : "About this chat"} data-shows={shows} inert={!open}>
    <div className="side-top"><h2 className="cut">{title}</h2><button className="tool" title="Close" onClick={() => resize({ open: false }, false)}><Icon name="close" /><span className="unseen">Close {shows === "browser" ? title : "the profile"}</span></button></div>
    <div className="side-in">{children}</div></aside></>
}

function List({ me, now }: { me: Me; now: Place }) {
  const nav = useRef<HTMLElement>(null), collapsed = useStore(panels, (p) => p.collapsed)
  const chosen = (id: Place["id"]) => (now.id === id ? { "aria-current": "page" as const, "data-chosen": "" } : {})
  useGlide(nav)
  return <nav className="list" aria-label="Main" ref={nav}>
    <div className="brand"><Mark sign="idle" width={35} height={35} /><Word /></div>
    <button className="tool fold" aria-expanded={!collapsed} title={`${collapsed ? "Open" : "Collapse"} the list (Ctrl B)`} onClick={() => resize({ collapsed: !collapsed })}>
      <Icon name="side" /><span className="unseen">{collapsed ? "Open" : "Collapse"} the list</span>
    </button>
    <div className="list-in">
      {places.filter((p) => p.id !== "settings" && p.id !== "chats").map((p) => <a key={p.id} className="pick" title={p.name} {...linkTo({ id: p.id })} {...chosen(p.id)}><Icon name={p.icon} /><span className="words">{p.name}</span></a>)}
      <Beside now={now} />
    </div>
    <a className="pick" title="Settings" aria-label={`${me.name}, Settings`} {...linkTo({ id: "settings" })} {...chosen("settings")}>
      <span className="person" data-letter={[...me.name][0]} /><span className="words">{me.name}</span><Icon name="gear" />
    </a>
  </nav>
}

function Bar({ now, covered }: { now: Place; covered: boolean }) {
  const bar = useRef<HTMLElement>(null)
  useGlide(bar)
  return <nav className="bar" aria-label="Main" inert={covered} ref={bar}>
    {places.map((p) => <a key={p.id} {...linkTo({ id: p.id })} {...((now.id === "chat" || now.id === "new" || now.id === "bot" || now.id === "memory" ? "chats" : now.id === "soon" ? "home" : now.id) === p.id ? { "aria-current": "page" as const, "data-chosen": "" } : {})}><Icon name={p.icon} />{p.name}</a>)}
  </nav>
}
