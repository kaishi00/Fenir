// Where a choice of model goes: to one chat, to a session that is about to start, or to all that a bot does.
import { parseBot, parseChat, type Bot, type Chat, type Choice } from "@fenir/protocol"
import { useRef, useState } from "react"
import { askMine, putBots, putChat, sameChoice } from "./state.ts"

export type Where = {
  bot: Bot | undefined; chat: Chat | undefined
  /** What was picked for a session that is about to start, and what keeps it. Without `onPick` and `chat`, that one is still on its way. */
  picked?: Choice | null; onPick?: (c: Choice | null) => void
  /** For all that the bot does. */
  everywhere?: boolean
  onProblem: (why: string) => void
}
export function useChoice({ bot, chat, picked, onPick, everywhere = false, onProblem }: Where) {
  const [asked, setAsked] = useState<Choice>(), next = useRef<Choice>(undefined), saving = useRef(false), first = useRef(false)
  const now = asked ?? (chat ? chat.model : picked) ?? bot?.model ?? null
  // The first model a bot gets is for all it does, and so is what is set for it before one looks away. After that, a choice is for this chat only.
  const forBot = !!bot && (everywhere || !bot.model || first.current)
  async function choose(c: Choice): Promise<void> {
    onProblem("")
    if (!forBot && !chat) { onPick?.(sameChoice(c, bot?.model) ? null : c); return }
    setAsked(c)
    next.current = c
    if (saving.current) return // it goes when the one before is there, and one that came in between never does
    saving.current = true
    if (forBot) first.current = true
    let problem = ""
    for (let want; (want = next.current);) {
      next.current = undefined
      try {
        if (forBot) putBots([parseBot((await askMine("PATCH", `/v1/bots/${bot.id}`, { model: want }) as { bot: unknown }).bot)])
        else putChat(parseChat((await askMine("PATCH", `/v1/chats/${chat!.id}`, { model: sameChoice(want, bot?.model) ? null : want }) as { chat: unknown }).chat))
        problem = ""
      } catch (e) { problem = `${(e as Error).message} The model stays as it was.` }
    }
    saving.current = false
    setAsked(undefined)
    if (problem) onProblem(problem)
  }
  return {
    now, choose, saving: asked !== undefined, forBot, done: () => { first.current = false },
    /** A choice would go nowhere. */
    unknown: !chat && !onPick && !forBot,
  }
}
