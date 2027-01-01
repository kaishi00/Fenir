// What a message does that someone sends while their bot is still working.
import type { How } from "@fenir/protocol"
import { me } from "../me.ts"
import { kept, store, useStore } from "../store.ts"
import { say } from "../words.ts"
import type { Unsent } from "./saves.ts"
import { app, chatIn, messagesIn, waitsFor, writingIn, type App } from "./state.ts"

/** `answer`: the one that an interrupt means. A message without any steers. */
export type Way = { how: "queue" } | { how: "interrupt"; answer: string }
export const ways: Record<How, { name: () => string; does: () => string }> = {
  steer: { name: () => say("Steer", "a way to send"), does: () => say("Read at the next step. Nothing stops.") },
  interrupt: { name: () => say("Interrupt", "a way to send"), does: () => say("Stops the answer now and answers this.") },
  queue: { name: () => say("Queue", "a way to send"), does: () => say("Waits until the answer is done.") },
}
export const allWays = Object.keys(ways) as How[]

// What Send does first. Each person picks it on each device, like the look.
const file = "fenir.ways", read = (): Record<string, How> => { try { return { ...JSON.parse(kept.get(file)!) } } catch { return {} } }
const picked = store(read()), mine = (all: Record<string, How>): How => { const how = all[me()?.person ?? ""]; return how && Object.hasOwn(ways, how) ? how : "steer" }
export const useUsual = (): How => useStore(picked, mine)
export function setUsual(how: How): void {
  const { person } = me() ?? {}
  if (!person) return
  picked.set({ ...read(), [person]: how })
  kept.set(file, JSON.stringify(picked.get()))
}

addEventListener("storage", (e) => { if (e.key === file || e.key === null) picked.set(read()) }) // chosen in another tab

/** Whether a message to it can steer, interrupt or wait. A task works until it has ended, also between two answers, but not while it waits for what the person says. */
export function worksIn(a: App, id: string): boolean {
  const chat = chatIn(a, id), t = chat?.task
  return writingIn(a, id) !== undefined || waitsFor(messagesIn(a, id)) > 0 || (chat?.doing ?? "nothing") !== "nothing" || (!!t && t.ended === null && t.why !== "person")
}
/** Whether one that didn't reach the server yet stands above the message box and not in the chat: it is queued, or it steers and its files are still on their way. */
export const staysOut = (a: App, u: Unsent): boolean => u.how !== "refused" && (u.way ? u.way.how === "queue" : !u.make && writingIn(a, u.chat) !== undefined && !!u.files?.some((f) => a.uploads.some((x) => x.id === f.id && x.state === "going")))
/** What to tell the server. Nothing if the bot isn't working, or if there is no answer that could be interrupted. */
export function wayIn(chat: string, how: How = mine(picked.get())): Way | undefined {
  const a = app.get(), answer = writingIn(a, chat)
  if (how === "interrupt") return answer === undefined ? undefined : { how, answer }
  return how === "queue" && (worksIn(a, chat) || a.unsent.some((u) => u.chat === chat && u.how !== "refused")) ? { how } : undefined
}
