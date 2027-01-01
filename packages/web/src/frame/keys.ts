// The keys that work on every page. The settings list them from here. Browsers keep some for themselves, such as Ctrl N,
// T and W, so none of those is here.
import { inOrder, app } from "../chats/state.ts"
import { go, place } from "../places.ts"
import { say } from "../words.ts"
import { finding } from "./finder.tsx"
import { botOf } from "./pane.tsx"
import { panels, resize, turnList } from "./panels.ts"
import { focusPage } from "./tabs.ts"

export const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "")
type Key = "find" | "new" | "next" | "before" | "settings" | "keys" | "list" | "profile"
/** `main`: with Ctrl, or Command on a Mac. `code`: where the key is, for a keyboard without Latin letters. */
type Press = { main?: true; alt?: true; shift?: true; key: string; code?: string; shown?: string }
type Shortcut = { id: Key; name: () => string; press: Press; run: () => void }

const botNow = () => botOf(app.get(), place.get())
function toBot(by: 1 | -1): void {
  const all = inOrder(app.get().data.bots), at = all.findIndex((b) => b.id === botNow()?.id), to = all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]
  if (!to) return
  go({ id: "chat", chat: to.chat })
  focusPage(true)
}
export const shortcuts: readonly Shortcut[] = [
  { id: "find", name: () => say("Search chats, bots and pages"), press: { main: true, key: "k", code: "KeyK" }, run: () => finding.set(true) },
  { id: "new", name: () => say("New session"), press: { main: true, shift: true, key: "o", code: "KeyO" }, run: () => { const bot = botNow(); go({ id: "new", ...(bot ? { bot: bot.id } : {}) }); focusPage(true) } },
  { id: "next", name: () => say("Next bot"), press: { alt: true, key: "ArrowDown", code: "ArrowDown", shown: "↓" }, run: () => toBot(1) },
  { id: "before", name: () => say("Previous bot"), press: { alt: true, key: "ArrowUp", code: "ArrowUp", shown: "↑" }, run: () => toBot(-1) },
  { id: "settings", name: () => say("Settings", "the page with all of them"), press: { main: true, key: "," }, run: () => { go({ id: "settings" }); focusPage(true) } },
  { id: "list", name: () => say("Open or collapse the list"), press: { main: true, key: "b", code: "KeyB" }, run: turnList },
  { id: "profile", name: () => say("Open or close what is known about a chat"), press: { main: true, alt: true, key: "b", code: "KeyB" }, run: () => { if (place.get().id === "chat") resize({ open: panels.get().open === "profile" ? "" : "profile" }) } },
  { id: "keys", name: () => say("Show this list"), press: { main: true, key: "/" }, run: () => { go({ id: "settings", tab: "keys" }); focusPage(true) } },
]
/** As they are written on the keyboard. */
export const shownOf = ({ main, alt, shift, key, shown = key.toUpperCase() }: Press): string[] => [...(main ? [mac ? "⌘" : "Ctrl"] : []), ...(alt ? [mac ? "⌥" : "Alt"] : []), ...(shift ? [mac ? "⇧" : "Shift"] : []), shown]
export const keysOf = (id: Key): string => shownOf(shortcuts.find((s) => s.id === id)!.press).join(" ")

function fits(e: KeyboardEvent, p: Press): boolean {
  if ((mac ? e.metaKey : e.ctrlKey) !== !!p.main || (mac ? e.ctrlKey : e.metaKey) || e.altKey !== !!p.alt) return false
  if (!p.code) return e.key === p.key // where that key needs Shift is up to the keyboard
  // With Alt a Mac types another letter, and other alphabets have none of these.
  return e.shiftKey === !!p.shift && (/^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === p.key : e.code === p.code)
}
export function pressed(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return
  const s = shortcuts.find((s) => fits(e, s.press))
  if (!s) return
  // In a list to choose from, Alt and an arrow open it.
  if (s.press.alt && !s.press.main && e.target instanceof HTMLSelectElement) return
  e.preventDefault() // also where nothing comes of it, or the browser would do something of its own
  if (!document.querySelector("dialog[open]")) s.run()
}
