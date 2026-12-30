import { useRef } from "react"
import { useGlide } from "../motion.ts"
import { go } from "../places.ts"
import { arrows } from "../settings/settings.tsx"
import { Face } from "./bot.tsx"
import { Rows, useBots } from "./lists.tsx"

/** A session that hasn't begun. Its first message starts it. */
export function New({ bot: id }: { bot: string | undefined }) {
  const bots = useBots(), bot = bots.find((b) => b.id === id) ?? bots[0], group = useRef<HTMLDivElement>(null)
  useGlide(group)
  if (!bot) return <p className="muted" role="status">Loading your bots</p>
  return <div className="empty">
    <h2 className="lead">{bots.length > 1 ? "Who is this session with?" : "What’s on your mind?"}</h2>
    {bots.length > 1 && <div className="which" role="radiogroup" aria-label="Bot" ref={group} onKeyDown={arrows}>
      {bots.map((b) => <button key={b.id} className="pick" role="radio" aria-checked={b === bot} tabIndex={b === bot ? 0 : -1} {...(b === bot ? { "data-chosen": "" } : {})} onClick={() => go({ id: "new", bot: b.id })}><Face bot={b} size="large" /><b>{b.name}</b></button>)}
    </div>}
    <p className="muted">You start fresh with {bot.name}. Your ongoing chat with it stays as it is.</p>
    <Rows of={bot.id} label={`Earlier sessions with ${bot.name}`} />
  </div>
}
