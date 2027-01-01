// A message that is taken back goes to where it can be sent from again.
import { go, pathOf, type Place } from "../places.ts"
import { draft, giveBack, keep } from "./drafts.ts"
import { takeBack } from "./send.ts"
import { keepPicked, pickAgain, pickedFor } from "./skills.tsx"
import { app } from "./state.ts"
import { inBox, putInto } from "../files/uploads.ts"

/** False if it may have arrived. */
export function bringBack(id: string): boolean {
  const u = takeBack(id)
  if (!u) return false
  const chat = pathOf({ id: "chat", chat: u.chat })
  pickAgain(chat, u.skills ?? [])
  putInto(chat, u.files?.map((f) => f.id) ?? [])
  // Without it, a session that it would have started isn't there at all.
  if (u.make && !app.get().unsent.some((x) => x.chat === u.chat)) return toNew(u.make.bot, giveBack(chat, u.text), chat)
  intoBox(u.chat, u.text)
  return true
}
/** The box on screen that writes there. */
export const boxOf = (where: string) => document.querySelector<HTMLTextAreaElement>(`.composer [data-where="${CSS.escape(where)}"]`)
/** Before what was written there since. */
export function intoBox(chat: string, text: string): void {
  const at = pathOf({ id: "chat", chat })
  giveBack(at, text)
  const box = boxOf(at)
  if (box) { box.value = draft(at); box.dispatchEvent(new Event("input", { bubbles: true })); box.focus() }
}
/** Puts these words into a new session's box, with the files of the box that they were in, and goes there. */
export function toNew(bot: string | undefined, text: string, from: string): true {
  const to: Place = bot ? { id: "new", bot } : { id: "new" }
  keep(from, "")
  keepPicked(pathOf(to), pickedFor(from))
  keepPicked(from, [])
  giveBack(pathOf(to), text)
  putInto(pathOf(to), inBox(from).map((f) => f.id))
  go(to)
  return true
}
