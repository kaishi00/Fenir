// A message that is taken back goes to where it can be sent from again.
import { go, pathOf, type Place } from "../places.ts"
import { draft, giveBack, keep } from "./drafts.ts"
import { takeBack } from "./send.ts"
import { keepPicked, pickedFor } from "./skills.tsx"
import { app } from "./state.ts"

/** False if it may have arrived. */
export function bringBack(id: string): boolean {
  const u = takeBack(id)
  if (!u) return false
  const chat = pathOf({ id: "chat", chat: u.chat })
  if (u.skills) keepPicked(chat, [...u.skills, ...pickedFor(chat).filter((p) => !u.skills!.some((s) => s.id === p.id))].slice(0, 3))
  // Without it, a session that it would have started isn't there at all.
  if (u.make && !app.get().unsent.some((x) => x.chat === u.chat)) return toNew(u.make.bot, giveBack(chat, u.text), chat)
  giveBack(chat, u.text)
  const box = document.querySelector<HTMLTextAreaElement>("#message")
  if (box) { box.value = draft(chat); box.dispatchEvent(new Event("input", { bubbles: true })); box.focus() }
  return true
}
/** Puts these words into a new session's box, and goes there. */
export function toNew(bot: string | undefined, text: string, from: string): true {
  const to: Place = bot ? { id: "new", bot } : { id: "new" }
  keep(from, "")
  keepPicked(pathOf(to), pickedFor(from))
  keepPicked(from, [])
  giveBack(pathOf(to), text)
  go(to)
  return true
}
