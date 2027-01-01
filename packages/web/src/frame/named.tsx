// What a place is called, and what stands before its name, where it is one of several.
import { BusyFace, Face } from "../chats/bot.tsx"
import { titleOf } from "../chats/lists.tsx"
import { app, chatIn, inOrder } from "../chats/state.ts"
import { Icon } from "../icon.tsx"
import { places, type Place } from "../places.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"

export const skillPage = (at: string): string => (at === "new" ? say("Write a skill") : at === "import" ? say("Import a skill") : say("Skill", "the page of one"))
export function useName(p: Place): string {
  return useStore(app, (a) => {
    if (p.id === "chat") { const c = chatIn(a, p.chat); return c ? titleOf(c, a.data.bots[c.bot]) : say("Chat", "one that isn't loaded yet") }
    if (p.id === "new") return say("New session")
    if (p.id === "bot") return say("New bot")
    if (p.id === "soon") return p.schedule ? say("Scheduled task") : say("Coming up")
    if (p.id === "skill") return skillPage(p.skill)
    if (p.id === "memory") { const bot = a.data.bots[p.bot]; return bot ? say("What {bot} remembers", { bot: bot.name }) : say("What it remembers") }
    return places.find((x) => x.id === p.id)!.name
  })
}
export function Before({ of: p }: { of: Place }) {
  const bot = useStore(app, (a) => a.data.bots[(p.id === "chat" ? chatIn(a, p.chat)?.bot : p.id === "memory" ? p.bot : p.id === "new" ? p.bot ?? inOrder(a.data.bots)[0]?.id : undefined) ?? ""])
  if (p.id === "chat") return <BusyFace bot={bot} chat={p.chat} size="small" />
  if (bot) return <Face bot={bot} size="small" />
  return <Icon name={p.id === "bot" ? "plus" : p.id === "soon" ? "bell" : p.id === "skill" ? "skill" : places.find((x) => x.id === p.id)?.icon ?? "chats"} />
}
