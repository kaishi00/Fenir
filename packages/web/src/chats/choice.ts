// Where a choice of model goes: to one chat, to a session that is about to start, or to all that a bot does.
import { parseBot, parseChat, type Bot, type Chat, type Choice } from "@fenir/protocol"
import { useRef, useState } from "react"
import { app, asMe, Over, putBots, putChat, sameChoice } from "./state.ts"

export type Where = {
  bot: Bot | undefined; chat: Chat | undefined
  /** What was picked for a session that is about to start, and what keeps it. Without `onPick` and `chat`, that one is still on its way. */
  picked?: Choice | null; onPick?: (c: Choice | null) => void
  /** Said beside the chosen one, where it isn't for a chat. */
  goes?: string
  side?: "left" | "right"
  /** What holds as long as none is chosen. Then it is only about which model, not about how it thinks. */
  otherwise?: string
  /** How it thinks can be chosen all the same. */
  tunes?: boolean
  /** For all that the bot does. */
  everywhere?: boolean
  onProblem: (why: string) => void
}
export function useChoice({ bot, chat, picked, onPick, everywhere = false, onProblem }: Where) {
  // `queue`: what waits for the one before it, with the chat it is for, or none if it is for the bot.
  const [asked, setAsked] = useState<Choice>(), [first, setFirst] = useState(false), queue = useRef<{ want: Choice; to: string | undefined }[]>([]), saving = useRef(false)
  const answers = chat?.model ?? bot?.model ?? null
  // One that waits is what the person chose, so it shows as chosen, and choosing the other one again takes it back.
  const now = asked ?? (chat?.next ? chat.next.model : chat ? chat.model : picked) ?? bot?.model ?? null
  // The first model a bot gets is for all it does, and so is what is set for it before one looks away. After that, a choice is for this chat only.
  const forBot = !!bot && (everywhere || first || (!bot.model && !asked))
  async function choose(c: Choice): Promise<void> {
    onProblem("")
    if (forBot || chat || asked) setAsked(c)
    if (!forBot && !chat) { onPick?.(sameChoice(c, bot?.model) ? null : c); return }
    if (forBot) setFirst(true)
    const to = forBot ? undefined : chat!.id
    queue.current = [...queue.current.filter((q) => q.to !== to), { want: c, to }] // one that came in between never goes
    if (saving.current) return
    saving.current = true
    const problems = new Map<string | undefined, string>(), ask = asMe()
    for (let q; (q = queue.current.shift());) {
      const { want, to } = q
      try {
        if (to === undefined) putBots([parseBot((await ask("PATCH", `/v1/bots/${bot!.id}`, { model: want }) as { bot: unknown }).bot)])
        else putChat(parseChat((await ask("PATCH", `/v1/chats/${to}`, { model: sameChoice(want, bot && app.get().data.bots[bot.id]?.model) ? null : want }) as { chat: unknown }).chat))
        problems.delete(to)
      } catch (e) {
        if (e instanceof Over) return
        problems.set(to, `${(e as Error).message} The model stays as it was.`)
      }
    }
    saving.current = false
    setAsked(undefined)
    if (problems.size) onProblem([...new Set(problems.values())].join(" "))
  }
  return {
    now, choose,
    /** The one that still answers, while the chosen one waits for this chat to be there in short. */
    until: chat?.next && !asked && !forBot ? answers : null, saving: asked !== undefined, forBot, done: () => setFirst(false),
    /** A choice would go nowhere. */
    unknown: !chat && !onPick && !forBot,
  }
}
