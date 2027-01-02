// One page: its tabs once there is more than one, its header, what it shows, and its message box. There can be several beside each other.
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { useInColorOf } from "../chats/bot.tsx"
import { Taken } from "../chats/browser.tsx"
import { Chat, useGone } from "../chats/chat.tsx"
import { Composer } from "../chats/composer.tsx"
import { Inbox } from "../chats/inbox.tsx"
import { Beside } from "../chats/lists.tsx"
import { Make } from "../chats/make.tsx"
import { WhatItRemembers } from "../chats/memory.tsx"
import { New } from "../chats/new.tsx"
import { ComingUp } from "../chats/reminders.tsx"
import { OneSchedule } from "../chats/schedule.tsx"
import { app, chatIn, inOrder, type App } from "../chats/state.ts"
import { Files } from "../files/page.tsx"
import type { Me } from "../me.ts"
import { arrive, move } from "../motion.ts"
import { pathOf, places, type Place } from "../places.ts"
import { Settings } from "../settings/settings.tsx"
import { SkillPage } from "../skills/one.tsx"
import { Skills } from "../skills/page.tsx"
import { forBack } from "../steps.ts"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { Home } from "./home.tsx"
import type { Panels } from "./panels.ts"
import { useName } from "./named.tsx"
import { Tabs } from "./tabbar.tsx"
import { keepSpot, keyOf, placeIn, spotOf, use, type Pane as Open } from "./tabs.ts"
import { Top } from "./top.tsx"

/** How deep a page lies: what opens from another comes in from the right, and going back leads left. */
const depth = (p: Place) => (p.id === "home" ? 0 : p.id === "inbox" ? 1 : p.id === "chats" ? 2 : p.id === "files" ? 3 : p.id === "settings" ? 10 + places.find((x) => x.id === "settings")!.tabs.findIndex((t) => t.id === p.tab) : p.id === "memory" || (p.id === "soon" && p.schedule) ? 6 : p.id === "skills" ? 7 : p.id === "skill" ? 8 : 5)
/** The bot whose place it is: a chat, a new session and what a bot remembers are in its color. */
export const botOf = (a: App, p: Place) => (p.id === "chat" ? a.data.bots[chatIn(a, p.chat)?.bot ?? ""] : p.id === "memory" ? a.data.bots[p.bot] : p.id === "new" ? (p.bot && a.data.bots[p.bot]) || inOrder(a.data.bots)[0] : undefined)

/** `nr`: which one from the left. `on`: whether it is the one used last. `told`: what stands above its message box. */
export function Pane({ of, nr, on, two, tabbed, me, panel, told }: { of: Open; nr: number; on: boolean; two: boolean; tabbed: boolean; me: Me; panel: Panels["open"]; told: ReactNode }) {
  const inColorOf = useInColorOf(), now = placeIn(of), chatId = now.id === "chat" ? now.chat : undefined
  const chat = useStore(app, (a) => (chatId ? chatIn(a, chatId) : undefined)), bot = useStore(app, (a) => (chat ? a.data.bots[chat.bot] : undefined)), its = useStore(app, (a) => botOf(a, now))
  const all = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), was = useRef<{ now: Place; of: Open }>(undefined)
  useLayoutEffect(() => {
    const before = was.current
    was.current = { now, of }
    if (before?.now === now) return
    if (now.id !== "chat") page.current!.scrollTop = spotOf<number>(now) ?? 0
    if (!before) return
    if (now.id === "settings" && before.now.id === "settings") return
    // Another tab comes from where it stands.
    const from = of.tabs.findIndex((t) => keyOf(t) === keyOf(before.now))
    arrive(page.current!.firstElementChild, (from < 0 ? depth(now) < depth(before.now) : of.at < from) ? -20 : 20)
  })
  useLayoutEffect(() => { if (two) move(all.current, [{ transform: `translateX(${(nr ? 60 : -60) * forward()}px)` }, { transform: "none" }], 300) }, [])
  /** Further down, the face in the header gets small, so that nothing is read past it. */
  const small = () => { const p = page.current!; if (now.id !== "chat") keepSpot(now, p.scrollTop); all.current!.toggleAttribute("data-down", p.scrollTop > 4) }
  useLayoutEffect(small)
  const gone = useGone(chatId), writes = now.id === "home" || (now.id === "chat" && !gone) || now.id === "new", wide = now.id === "home" ? "in wide-in" : "in", name = useName(now)
  return <div className="page" data-page={now.id} data-on={on ? "" : undefined} ref={all} style={its ? inColorOf(its) : undefined} {...(two ? { role: "group", "aria-label": name } : {})} onPointerDownCapture={(e) => { if (!forBack(e.nativeEvent)) use(nr) }} onFocusCapture={() => use(nr)}>
    {tabbed && <Tabs of={of} nr={nr} />}
    {now.id !== "settings" && <header className={its ? "top its" : "top"}><div className={wide}><Top now={now} chat={chat} bot={bot} open={panel} tabbed={tabbed} /></div></header>}
    <div className="scroll" ref={page} onScroll={small} tabIndex={now.id === "chat" ? 0 : undefined} {...(now.id === "chat" ? { role: "region", "aria-label": two ? say("Chat: {title}", { title: name }) : say("Chat", "the messages of one") } : {})}><div className={wide} key={pathOf(now).replace(/^\/(new|settings).*/, "$1")}>
      {now.id === "home" ? <Home me={me} /> : now.id === "settings" ? <Settings tab={now.tab} me={me} /> : now.id === "chat" ? <Chat id={now.chat} /> : now.id === "new" ? <New bot={now.bot} /> : now.id === "bot" ? <Make /> : now.id === "files" ? <Files me={me} /> : now.id === "memory" ? <WhatItRemembers id={now.bot} /> : now.id === "skills" ? <Skills /> : now.id === "skill" ? <SkillPage at={now.skill} /> : now.id === "soon" ? now.schedule ? <OneSchedule id={now.schedule} /> : <ComingUp /> : now.id === "inbox" ? <Inbox /> : <div className="as-page"><Beside now={now} /></div>}
    </div></div>
    <div className="dock"><div className={wide}><div className="home-main">{told}{chat && bot && <Taken chat={chat.id} bot={bot} />}{writes && <Composer place={now} nr={nr} {...(two ? { to: name } : {})} />}</div></div></div>
  </div>
}
