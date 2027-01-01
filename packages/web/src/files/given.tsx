// Which of a person's bots can read a file of theirs. One tap gives it to another.
import type { KeptFile } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { useBots } from "../chats/lists.tsx"
import { Over } from "../chats/state.ts"
import { NoAnswer } from "../server.ts"
import { say } from "../words.ts"
import { share } from "./list.ts"

/** A switch for each bot. One that has it from its own chats keeps it until the file is deleted. */
export function Given({ of: f }: { of: KeptFile }) {
  const bots = useBots(), [turns, setTurns] = useState<Record<string, boolean>>({}), [problem, setProblem] = useState(""), under = useId(), busy = useRef(new Set<string>())
  async function turn(bot: string, on: boolean) {
    if (busy.current.has(bot)) return
    busy.current.add(bot)
    setProblem("")
    setTurns((t) => ({ ...t, [bot]: on }))
    try { await share(f.id, bot, on) } catch (e) {
      if (e instanceof Over) return
      setProblem(e instanceof NoAnswer ? say("Fenir can’t be reached. Whether this was changed isn’t known yet.") : (e as Error).message)
    } finally { busy.current.delete(bot); setTurns(({ [bot]: _, ...t }) => t) }
  }
  return <>
    <p className="muted">{say("A bot with this file can read it in all of its chats. What it remembers stays its own.")}</p>
    <ul className="given">{bots.map((b) => {
      const has = f.bots.find((x) => x.id === b.id), own = has !== undefined && !has.given, on = turns[b.id] ?? has !== undefined
      return <li key={b.id}><div><b id={`${under}${b.id}`}>{b.name}</b>{own && <p className="small muted" id={`${under}${b.id}why`}>{say("Has it from a chat, or made it")}</p>}</div>
        <button type="button" className="switch" role="switch" aria-checked={on} aria-disabled={own} aria-labelledby={`${under}${b.id}`} {...(own ? { "aria-describedby": `${under}${b.id}why` } : {})} onClick={() => { if (!own) void turn(b.id, !on) }} /></li>
    })}</ul>
    <p className="problem small" role="alert">{problem}</p>
  </>
}
