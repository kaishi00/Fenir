// Where the older part of a long chat ends, which the model gets in short. The person sees all of it, and can read what the model reads.
import { object, text } from "@fenir/protocol"
import { useId, useState } from "react"
import { Icon } from "../icon.tsx"
import { Markdown } from "./markdown.tsx"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"

/** Drawn anew for each summary, since a newer one ends further down. */
export function Recap({ chat, name }: { chat: string; name: string }) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState<string>(), [problem, setProblem] = useState(""), id = useId()
  async function load() {
    setProblem("")
    try {
      const { summary } = await askMine("GET", `/v1/chats/${chat}/summary`) as { summary: unknown }
      setSaid(summary === null ? "" : text(object(summary, "summary").text, "text"))
    } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) }
  }
  return <div className="recap">
    <button type="button" className="text-button small" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); if (!open && !said) void load() }}>{name} reads a summary of what is above<Icon name="down" size={15} /></button>
    <Slide open={open} id={id}>{() => <div className="recap-in">
      {said === undefined && !problem && <p className="small muted" role="status">Loading</p>}
      {said === "" && <p className="small muted">There is no summary right now. A new one comes by itself.</p>}
      {said && <><Markdown text={said} /><p className="small muted">This is what {name} goes on from. You still see everything.</p></>}
      <p className="problem small" role="alert">{problem}</p>
      {problem && <button type="button" className="button" onClick={() => void load()}>Try again</button>}
    </div>}</Slide>
  </div>
}
