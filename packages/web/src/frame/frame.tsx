// The app around every page: the list on the left, one header, and the page. On a phone, a bar at the bottom.
import { useEffect, useLayoutEffect, useRef } from "react"
import { Icon } from "../icon.tsx"
import { Mark, Word } from "../mark/mark.tsx"
import type { Me } from "../me.ts"
import { arrive, move, useGlide } from "../motion.ts"
import { go, pathOf, place, places, type Place } from "../places.ts"
import { Settings, SettingsTabs } from "../settings/settings.tsx"
import { useStore } from "../store.ts"
import { Edge } from "./edge.tsx"
import { Home } from "./home.tsx"
import { panels, resize, useListWidth } from "./panels.ts"

/** Where a click on this entry of the menu leads. A link, so that it opens in a new tab too. */
function link(to: Place) {
  return {
    href: pathOf(to),
    onClick(e: React.MouseEvent) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      go(to)
    },
  }
}

export function Frame({ me }: { me: Me }) {
  const now = useStore(place), collapsed = useStore(panels, (p) => p.collapsed), width = useListWidth()
  const app = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), was = useRef({ now, collapsed, width })

  useLayoutEffect(() => {
    const before = was.current, at = (p: Place) => places.findIndex((x) => x.id === p.id) * 10 + (places.flatMap((x) => ("tabs" in x ? x.tabs : [])).findIndex((t) => t.id === p.tab) + 1)
    was.current = { now, collapsed, width }
    if (before.now !== now) {
      page.current!.scrollTop = 0
      arrive(page.current!.firstElementChild, at(now) < at(before.now) ? -20 : 20)
    }
    if (before.collapsed !== collapsed) move(app.current, [{ "--list": `${before.width}px` } as Keyframe, { "--list": `${width}px` } as Keyframe], 280)
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "b") return
      e.preventDefault()
      resize({ collapsed: !panels.get().collapsed })
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [])

  return <div className={collapsed ? "app collapsed" : "app"} ref={app} style={{ "--list": `${width}px` }}>
    <List me={me} now={now} />
    <Edge />
    <main className="page">
      <header className="top"><div className="in">
        {now.id === "home" ? <h1>{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</h1> : <SettingsTabs tab={now.tab!} />}
      </div></header>
      <div className="scroll" ref={page}><div className="in">
        {now.id === "home" ? <Home me={me} /> : <Settings tab={now.tab!} me={me} />}
      </div></div>
    </main>
    <Bar now={now} />
  </div>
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
    {places.filter((p) => p.id !== "settings").map((p) => <a key={p.id} className="pick" title={p.name} {...link({ id: p.id })} {...chosen(p.id)}><Icon name={p.icon} /><span className="words">{p.name}</span></a>)}
    <span className="space" />
    <a className="pick" title="Settings" aria-label={`${me.name}, Settings`} {...link({ id: "settings" })} {...chosen("settings")}>
      <span className="person" data-letter={me.name[0]} /><span className="words">{me.name}</span><Icon name="gear" />
    </a>
  </nav>
}

function Bar({ now }: { now: Place }) {
  const bar = useRef<HTMLElement>(null)
  useGlide(bar)
  return <nav className="bar" aria-label="Main" ref={bar}>
    {places.map((p) => <a key={p.id} {...link({ id: p.id })} {...(now.id === p.id ? { "aria-current": "page" as const, "data-chosen": "" } : {})}><Icon name={p.icon} />{p.name}</a>)}
  </nav>
}
