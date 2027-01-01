import type { Web } from "@fenir/protocol"
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react"
import { useUsual, ways } from "../chats/ways.ts"
import { Icon } from "../icon.tsx"
import { look } from "../look/look.ts"
import type { Me } from "../me.ts"
import { arrive, move, useGlide, usePhone } from "../motion.ts"
import { telling } from "../notices.ts"
import { linkTo, places } from "../places.ts"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { AboutYou } from "./about-you.tsx"
import { Account, SignOut, Writing } from "./account.tsx"
import { useList } from "./lists.ts"
import { LookPage } from "./look.tsx"
import { ModelsPage } from "./models.tsx"
import { Notify } from "./notify.tsx"
import { People } from "./people.tsx"
import { lastDays, TokensPage } from "./tokens.tsx"
import { both, inShort } from "./totals.ts"
import { WebPage } from "./web.tsx"

const tabs = places.find((p) => p.id === "settings")!.tabs
type Id = (typeof tabs)[number]["id"]
const pages: Record<Id, (p: { me: Me }) => ReactNode> = { about: AboutYou, account: Account, notify: Notify, look: LookPage, writing: Writing, models: ModelsPage, web: WebPage, tokens: TokensPage, people: People }

/** The list of them, and the one that is open. Where both don't fit, there is only the list until one is picked. */
export function Settings({ tab, me }: { tab: string | undefined; me: Me }) {
  const all = useRef<HTMLDivElement>(null), page = useRef<HTMLDivElement>(null), was = useRef(tab), narrow = usePhone(), shown = tabs.find((t) => t.id === tab) ?? tabs[0]!, Page = pages[shown.id]
  useGlide(all)
  useLayoutEffect(() => { if (was.current !== tab) { was.current = tab; arrive(page.current) } }, [tab])
  return <div className={`set${tab ? " deep" : ""}`}>
    <div className="set-list" ref={all}>
      <div className="myself"><span className="person" data-letter={[...me.name][0]} /><div><p className="its-name">{me.name}</p><p className="muted">{roles[me.role]?.() ?? me.role}</p></div></div>
      <nav aria-label={say("Settings", "the page with all of them")}>{[...new Set(tabs.map((t) => t.under))].map((under) => <section key={under}>{under && <h2>{under}</h2>}
        <ul>{tabs.filter((t) => t.under === under).map((t) => <Line key={t.id} of={t} on={t === shown && (!!tab || !narrow)} />)}</ul></section>)}</nav>
      <SignOut />
    </div>
    <div className="set-page" ref={page} key={shown.id}>
      <a className="tool set-back" {...linkTo({ id: "settings" })} title={say("Settings", "the page with all of them")}><Icon name="back" /><span className="unseen">{say("Back to the settings")}</span></a>
      <h1>{shown.name}</h1><Page me={me} />
    </div>
  </div>
}
const roles: Record<string, () => string> = { owner: () => say("Household owner"), member: () => say("Member", "of the household"), guest: () => say("Guest", "of the household") }

function Line({ of: { id, name, icon }, on }: { of: (typeof tabs)[number]; on: boolean }) {
  const wrong = useRefused(id === "models"), Value = values[id]
  return <li><a className={wrong ? "line wrong" : "line"} {...linkTo({ id: "settings", tab: id })} {...(on ? { "aria-current": "page", "data-chosen": "" } : {})}>
    <Icon name={icon} /><span>{name}{wrong && " "}{wrong && <span className="small broken">{wrong}</span>}</span>{Value && !wrong && <span className="value" aria-hidden="true"><Value /></span>}</a></li>
}
/** A new key that its provider refused is the one thing here that is broken. */
function useRefused(asked: boolean): string | undefined {
  const refused = useList("accounts", asked)?.filter((a) => a.pending && a.pending.again === null)
  return !asked || !refused?.length ? undefined : refused.length === 1 ? say("{provider} refused your key", { provider: refused[0]!.name }) : say("{n, plural, one {# key was refused} other {# keys were refused}}", { n: refused.length })
}
/** How each one is now, drawn where that says more. A screen reader hears it on the page itself. */
const values: Partial<Record<Id, () => ReactNode>> = {
  account: () => useList("devices")?.length,
  notify: () => (useStore(telling) ? say("On", "how something is set") : say("Off", "how something is set")),
  look: () => <><i className="petals"><i /><i /></i>{{ auto: say("Like my device"), dark: say("Dark", "the colors of the app"), light: say("Light", "the colors of the app") }[useStore(look).brightness]}</>,
  writing: () => ways[useUsual()].name,
  models: () => { const own = useList("accounts"), gpt = useList("chatgpt"), claude = useList("claude"); return own && own.length + Number(!!gpt?.signedIn) + Number(!!claude?.signedIn) },
  web: () => { const w = useList("web"); return w && (w.on ? services[w.service] : say("Off", "how something is set")) },
  tokens: () => {
    const all = useList("tokens")
    if (!all) return null
    const days = lastDays(all, 7).map((d) => both(d.sum.final)), most = Math.max(1, ...days)
    return <><i className="spark-line">{days.map((n, i) => <i key={i} style={{ height: `${n / most * 100}%` }} />)}</i>{inShort(days.reduce((a, b) => a + b))}</>
  },
  people: () => { const all = useList("people"); return all && (all.length > 4 ? all.length : <i className="initials">{all.map((p) => <span key={p.id} className="person" data-letter={[...p.name][0]} />)}</i>) },
}
const services: Record<Web["service"], string> = { parallel: "Parallel", searxng: "SearXNG" }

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
