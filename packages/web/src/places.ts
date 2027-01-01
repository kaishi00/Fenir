// Where one can be in the app. The menu is made from this list, and so is what an address means.
import { isId } from "@fenir/protocol"
import type { MouseEvent } from "react"
import type { IconName } from "./icon.tsx"
import { store } from "./store.ts"

export type Tab = { id: string; name: string }
/** `order`: from left to right, for which way a page comes in. */
type Entry = { id: string; name: string; path: string; icon: IconName; tabs?: Tab[] }
export const places = [
  { id: "home", name: "Home", path: "/", icon: "home" },
  { id: "inbox", name: "Inbox", path: "/inbox", icon: "inbox" },
  { id: "chats", name: "Chats", path: "/chats", icon: "chats" },
  { id: "files", name: "Files", path: "/files", icon: "file" },
  { id: "skills", name: "Skills", path: "/skills", icon: "skill" },
  { id: "settings", name: "Settings", path: "/settings", icon: "gear", tabs: [{ id: "account", name: "Account" }, { id: "about", name: "About you" }, { id: "models", name: "Models" }, { id: "web", name: "Web" }, { id: "tokens", name: "Tokens" }, { id: "people", name: "People" }, { id: "look", name: "Look" }] },
] as const satisfies Entry[]

/** A chat isn't on the menu: it is one of the person's own. `bot`: making one. `memory`: what one remembers. `skill`: one by its ID, or "new" or "import". `soon`: what is still to come, which Home leads to, or one of them with all that came of it. `new`: a session with that bot that hasn't begun, or with the first one. */
type OnMenu = (typeof places)[number]["id"]
export type Place = { [Id in OnMenu]: { id: Id; tab?: string } }[OnMenu] | { id: "chat"; chat: string } | { id: "new"; bot?: string } | { id: "bot" } | { id: "memory"; bot: string } | { id: "skill"; skill: string } | { id: "soon"; schedule?: string }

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
  return p.tabs ? { id, tab: (p.tabs.find((t) => t.id === tab) ?? p.tabs[0]!).id } : { id }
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
  if (pathOf(to) !== location.pathname) history.pushState(null, "", pathOf(to))
  if (pathOf(to) !== pathOf(place.get())) place.set(to)
}
addEventListener("popstate", () => place.set(placeOf(location.pathname)))
/** Where a click leads. A link, so that it opens in a new tab too. */
export function linkTo(to: Place) {
  return {
    href: pathOf(to),
    onClick(e: MouseEvent) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return
      e.preventDefault()
      go(to)
    },
  }
}
