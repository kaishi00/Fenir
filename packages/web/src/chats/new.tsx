import { useRef } from "react"
import { useGlide } from "../motion.ts"
import { go } from "../places.ts"
import { arrows } from "../settings/settings.tsx"
import { say } from "../words.ts"
import { Face, useInColorOf } from "./bot.tsx"
import { Rows, useBots } from "./lists.tsx"

/** A session that hasn't begun. Its first message starts it. */
export function New({ bot: id }: { bot: string | undefined }) {
  const bots = useBots(), bot = bots.find((b) => b.id === id) ?? bots[0], group = useRef<HTMLDivElement>(null), inColorOf = useInColorOf()
  useGlide(group)
  if (!bot) return <p className="muted" role="status">{say("Loading your bots")}</p>
  return <div className="empty">
    <h2 className="lead">{bots.length > 1 ? say("Who is this session with?") : say("What’s on your mind?")}</h2>
    {bots.length > 1 && <div className="which" role="radiogroup" aria-label={say("Bot", "to choose one of them")} ref={group} onKeyDown={arrows}>
      {bots.map((b) => <button key={b.id} className="pick its" style={inColorOf(b)} role="radio" aria-checked={b === bot} tabIndex={b === bot ? 0 : -1} {...(b === bot ? { "data-chosen": "" } : {})} onClick={() => go({ id: "new", bot: b.id })}><Face bot={b} size="large" /><b>{b.name}</b></button>)}
    </div>}
    <p className="muted">{say("You start fresh with {bot}. Your ongoing chat with it stays as it is.", { bot: bot.name })}</p>
    <Rows of={bot.id} label={say("Earlier sessions with {bot}", { bot: bot.name })} />
  </div>
}
