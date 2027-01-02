// The keys that work on every page. The settings list them from here. Browsers keep some for themselves, such as Ctrl N,
// T and W, so none of those is here.
import { moveBot } from "../chats/order.ts"
import { inOrder, app } from "../chats/state.ts"
import { go, place } from "../places.ts"
import { say } from "../words.ts"
import { finding } from "./finder.tsx"
import { botOf } from "./pane.tsx"
import { panels, resize, turnList } from "./panels.ts"
import { fits, presses, shownOf, type Key } from "./press.ts"
import { focusPage } from "./tabs.ts"

/** `inList`: only on a bot in the list, since in a text these keys choose words. */
type Shortcut = { id: Key; name: () => string; run: () => void; inList?: true }

const botNow = () => botOf(app.get(), place.get())
function toBot(by: 1 | -1): void {
  const all = inOrder(app.get()), at = all.findIndex((b) => b.id === botNow()?.id), to = all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length]
  if (!to) return
  go({ id: "chat", chat: to.chat })
  focusPage(true)
}
const botIn = (e: Element | null) => e?.closest<HTMLElement>("li[data-bot]")?.dataset.bot
const moveIt = (by: 1 | -1) => { const bot = botIn(document.activeElement); if (bot) moveBot(bot, by) }
export const shortcuts: readonly Shortcut[] = [
  { id: "find", name: () => say("Search chats, bots and pages"), run: () => finding.set(true) },
  { id: "new", name: () => say("New session"), run: () => { const bot = botNow(); go({ id: "new", ...(bot ? { bot: bot.id } : {}) }); focusPage(true) } },
  { id: "next", name: () => say("Next bot"), run: () => toBot(1) },
  { id: "before", name: () => say("Previous bot"), run: () => toBot(-1) },
  { id: "up", name: () => say("Move a bot up, when it’s chosen in the list"), run: () => moveIt(-1), inList: true },
  { id: "down", name: () => say("Move a bot down, when it’s chosen in the list"), run: () => moveIt(1), inList: true },
  { id: "settings", name: () => say("Settings", "the page with all of them"), run: () => { go({ id: "settings" }); focusPage(true) } },
  { id: "list", name: () => say("Open or collapse the list"), run: turnList },
  { id: "profile", name: () => say("Open or close what is known about a chat"), run: () => { if (place.get().id === "chat") resize({ open: panels.get().open === "profile" ? "" : "profile" }) } },
  { id: "keys", name: () => say("Show this list"), run: () => { go({ id: "settings", tab: "keys" }); focusPage(true) } },
]
export const keysOf = (id: Key): string => shownOf(presses[id]).join(" ")

export function pressed(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return
  const s = shortcuts.find((s) => fits(e, presses[s.id]))
  if (!s || (s.inList && !botIn(document.activeElement))) return
  // In a list to choose from, Alt and an arrow open it.
  if (presses[s.id].alt && !presses[s.id].main && e.target instanceof HTMLSelectElement) return
  e.preventDefault() // also where nothing comes of it, or the browser would do something of its own
  if (!document.querySelector("dialog[open]")) s.run()
}
