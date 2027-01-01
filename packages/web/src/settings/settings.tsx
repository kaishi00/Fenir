import { useEffect, useRef, type ReactElement } from "react"
import type { Me } from "../me.ts"
import { move, useGlide } from "../motion.ts"
import { go, places } from "../places.ts"
import { forward } from "../words.ts"
import { AboutYou } from "./about-you.tsx"
import { Account } from "./account.tsx"
import { LookPage } from "./look.tsx"
import { ModelsPage } from "./models.tsx"
import { People } from "./people.tsx"
import { TokensPage } from "./tokens.tsx"
import { UpdatesPage } from "./updates.tsx"
import { WebPage } from "./web.tsx"

const tabs = places.find((p) => p.id === "settings")!.tabs
const pages: Record<(typeof tabs)[number]["id"], (p: { me: Me }) => ReactElement> = { account: Account, about: AboutYou, models: ModelsPage, web: WebPage, tokens: TokensPage, people: People, look: LookPage, updates: UpdatesPage }

export function SettingsTabs({ tab }: { tab: string }) {
  const all = useRef<HTMLDivElement>(null)
  useGlide(all)
  const key = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? forward() : e.key === "ArrowLeft" ? -forward() : 0
    if (!step) return
    const next = tabs[(tabs.findIndex((t) => t.id === tab) + step + tabs.length) % tabs.length]!
    go({ id: "settings", tab: next.id })
    document.getElementById(`tab-${next.id}`)?.focus()
  }
  return <div className="tabs" role="tablist" aria-label="Settings" ref={all} onKeyDown={key}>
    {tabs.map((t) => <button key={t.id} id={`tab-${t.id}`} role="tab" className="pick" aria-selected={t.id === tab} aria-controls="settings" tabIndex={t.id === tab ? 0 : -1} {...(t.id === tab ? { "data-chosen": "" } : {})} onClick={() => go({ id: "settings", tab: t.id })}>{t.name}</button>)}
  </div>
}

export function Settings({ tab, me }: { tab: string; me: Me }) {
  const Page = pages[tab as keyof typeof pages]
  return <div id="settings" role="tabpanel" aria-labelledby={`tab-${tab}`}><h1 className="unseen">{tabs.find((t) => t.id === tab)!.name}</h1><Page key={tab} me={me} /></div>
}

/** One of a few, side by side. The arrow keys go through them, as in any group of radio buttons. */
export function Choice<T extends string>({ label, all, chosen, onChoose }: { label: string; all: readonly (readonly [T, string])[]; chosen: T; onChoose: (one: T) => void }) {
  const group = useRef<HTMLDivElement>(null)
  useGlide(group)
  return <div className="choice" role="radiogroup" aria-label={label} ref={group} onKeyDown={arrows}>
    {all.map(([id, name]) => <button key={id} type="button" className="pick" role="radio" aria-checked={id === chosen} tabIndex={id === chosen ? 0 : -1} {...(id === chosen ? { "data-chosen": "" } : {})} onClick={() => onChoose(id)}>{name}</button>)}
  </div>
}
export function arrows(e: React.KeyboardEvent<HTMLElement>): void {
  const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" ? forward() : e.key === "ArrowLeft" ? -forward() : 0
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')], at = all.indexOf(document.activeElement as HTMLElement)
  if (!step || at < 0) return
  e.preventDefault()
  const next = all[(at + step + all.length) % all.length]!
  next.focus()
  next.click()
}

/** A line that says how something went. It is there before it has words, so that a screen reader says them. */
export function Said({ children }: { children: string }) {
  const line = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (children) move(line.current, [{ opacity: 0 }, { opacity: 1 }], 220) }, [children])
  return <p className="small muted" role="status" ref={line}>{children}</p>
}
