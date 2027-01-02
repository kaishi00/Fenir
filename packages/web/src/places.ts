// Where one can be in the app. The menu is made from this list, and so is what an address means.
import { isId } from "@fenir/protocol"
import type { MouseEvent } from "react"
import type { IconName } from "./icon.tsx"
import { onBack, toPage } from "./steps.ts"
import { store } from "./store.ts"
import { say } from "./words.ts"

export type Tab = { id: string; name: string; icon: IconName; under: string }
/** Names are read when they are shown, in the language of then. */
type Entry = { id: string; name: string; path: string; icon: IconName; tabs?: Tab[] }
export const places = [
  { id: "home", get name() { return say("Home", "the first page") }, path: "/", icon: "home" },
  { id: "inbox", get name() { return say("Inbox", "the page with what is new") }, path: "/inbox", icon: "inbox" },
  { id: "chats", get name() { return say("Chats", "the page with all of them") }, path: "/chats", icon: "chats" },
  { id: "files", get name() { return say("Files", "the page with all of them") }, path: "/files", icon: "file" },
  { id: "skills", get name() { return say("Skills", "the page, and the list of them") }, path: "/skills", icon: "skill" },
  { id: "settings", get name() { return say("Settings", "the page with all of them") }, path: "/settings", icon: "gear", tabs: [
    { id: "about", get name() { return say("About you") }, icon: "person", under: "" },
    { id: "account", get name() { return say("Devices & password") }, icon: "phone", under: "" },
    { id: "notify", get name() { return say("Notifications", "a page of the settings") }, icon: "bell", get under() { return say("Preferences", "over some of the settings") } },
    { id: "look", get name() { return say("Appearance", "a page of the settings") }, icon: "drop", get under() { return say("Preferences", "over some of the settings") } },
    { id: "keys", get name() { return say("Keyboard shortcuts") }, icon: "keys", get under() { return say("Preferences", "over some of the settings") } },
    { id: "writing", get name() { return say("Default send action") }, icon: "send", get under() { return say("Preferences", "over some of the settings") } },
    { id: "models", get name() { return say("Model accounts") }, icon: "chip", get under() { return say("AI & usage") } },
    { id: "web", get name() { return say("Web search") }, icon: "globe", get under() { return say("AI & usage") } },
    { id: "repositories", get name() { return say("Repositories", "a page of the settings") }, icon: "code", get under() { return say("AI & usage") } },
    { id: "between", get name() { return say("Work between bots") }, icon: "split", get under() { return say("AI & usage") } },
    { id: "outside", get name() { return say("Outside events") }, icon: "bolt", get under() { return say("AI & usage") } },
    { id: "tokens", get name() { return say("Token usage") }, icon: "bars", get under() { return say("AI & usage") } },
    { id: "machines", get name() { return say("Machines", "a page of the settings") }, icon: "screen", get under() { return say("Household & connection") } },
    { id: "people", get name() { return say("People", "a page of the settings") }, icon: "people", get under() { return say("Household & connection") } },
    { id: "away", get name() { return say("Remote access") }, icon: "reach", get under() { return say("Household & connection") } },
    { id: "updates", get name() { return say("This computer", "a page of the settings, about the one that Fenir is on") }, icon: "get", get under() { return say("Household & connection") } },
  ] },
] as const satisfies Entry[]

/** A chat isn't on the menu: it is one of the person's own. `bot`: making one. `memory`: what one remembers. `skill`: one by its ID, or "new" or "import". `soon`: what is still to come, which Home leads to, or one of them with all that came of it. `new`: a session with that bot that hasn't begun, or with the first one. */
type OnMenu = (typeof places)[number]["id"]
export type Place = { [Id in OnMenu]: { id: Id; tab?: string } }[OnMenu] | { id: "chat"; chat: string } | { id: "new"; bot?: string } | { id: "bot" } | { id: "memory"; bot: string } | { id: "skill"; skill: string } | { id: "soon"; schedule?: string }

/** Settings without a tab: the list of them, with the first one open beside it where there is room. */
export function placeOf(path: string): Place {
  const [, first = "", tab, last] = path.split("/")
  if (first === "chat" && isId(tab)) return { id: "chat", chat: tab }
  if (first === "new") return isId(tab) ? { id: "new", bot: tab } : { id: "new" }
  if (first === "bot" && isId(tab) && last === "memory") return { id: "memory", bot: tab }
  if (first === "bot") return { id: "bot" }
  if (first === "skills" && (tab === "new" || tab === "import" || isId(tab))) return { id: "skill", skill: tab }
  if (first === "coming-up") return isId(tab) ? { id: "soon", schedule: tab } : { id: "soon" }
  const p: Entry | undefined = places.find((x) => x.path === `/${first}`)
  if (!p) return { id: "home" }
  const id = p.id as OnMenu
  const one = p.tabs?.find((t) => t.id === tab)
  return one ? { id, tab: one.id } : { id }
}
export const pathOf = (p: Place) => {
  if (p.id === "chat") return `/chat/${p.chat}`
  if (p.id === "new") return p.bot ? `/new/${p.bot}` : "/new"
  if (p.id === "bot") return "/bot/new"
  if (p.id === "skill") return `/skills/${p.skill}`
  if (p.id === "soon") return p.schedule ? `/coming-up/${p.schedule}` : "/coming-up"
  if (p.id === "memory") return `/bot/${p.bot}/memory`
  const { path } = places.find((x) => x.id === p.id)!
  return p.tab ? `${path}/${p.tab}` : path
}

export const place = store<Place>(placeOf(location.pathname))
export function go(p: Place): void {
  const to = placeOf(pathOf(p))
  if (pathOf(to) !== location.pathname) toPage(pathOf(to))
  if (pathOf(to) !== pathOf(place.get())) place.set(to)
}
onBack(() => { const to = placeOf(location.pathname), other = pathOf(to) !== pathOf(place.get()); if (other) place.set(to); return other })
/** Opens it in a tab of Fenir's own, where there is room for them. False if there isn't. */
export const elsewhere: { open: (to: Place) => boolean } = { open: () => false }
/** Whether that click is for another tab. With Shift it is the browser's. */
export const forTab = (e: MouseEvent) => (e.metaKey || e.ctrlKey || e.button === 1) && !e.shiftKey
/** Where a click leads. A link, so that the browser can open it too. */
export function linkTo(to: Place) {
  return {
    href: pathOf(to),
    onClick(e: MouseEvent) {
      if (forTab(e) && elsewhere.open(to)) { e.preventDefault(); return }
      if (e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      go(to)
    },
    onAuxClick(e: MouseEvent) { if (forTab(e) && elsewhere.open(to)) e.preventDefault() },
  }
}
