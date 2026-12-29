// Where one can be in the app. The menu is made from this list, and so is what an address means.
import type { IconName } from "./icon.tsx"
import { store } from "./store.ts"

export type Tab = { id: string; name: string }
/** `order`: from left to right, for which way a page comes in. */
type Entry = { id: string; name: string; path: string; icon: IconName; tabs?: Tab[] }
export const places = [
  { id: "home", name: "Home", path: "/", icon: "home" },
  { id: "settings", name: "Settings", path: "/settings", icon: "gear", tabs: [{ id: "account", name: "Account" }, { id: "look", name: "Look" }] },
] as const satisfies Entry[]

export type Place = { id: (typeof places)[number]["id"]; tab?: string }

export function placeOf(path: string): Place {
  const [, first = "", tab] = path.split("/")
  const p: Entry | undefined = places.find((x) => x.path === `/${first}`)
  if (!p) return { id: "home" }
  const id = p.id as Place["id"]
  return p.tabs ? { id, tab: (p.tabs.find((t) => t.id === tab) ?? p.tabs[0]!).id } : { id }
}
export const pathOf = (p: Place) => { const { path } = places.find((x) => x.id === p.id)!; return p.tab ? `${path}/${p.tab}` : path }

export const place = store<Place>(placeOf(location.pathname))
export function go(p: Place): void {
  const to = placeOf(pathOf(p))
  if (pathOf(to) !== location.pathname) history.pushState(null, "", pathOf(to))
  if (pathOf(to) !== pathOf(place.get())) place.set(to)
}
addEventListener("popstate", () => place.set(placeOf(location.pathname)))
