// What the owner lets one other person's commands and browsers take of Fenir's computer. An empty field is no limit.
import { parsePortion, type Portion } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { askMine } from "../chats/state.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { say } from "../words.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, useList } from "./lists.ts"
import { Said } from "./settings.tsx"

const all = ["memory", "processes", "disk", "hours"] as const
const now = (p: Portion): Record<(typeof all)[number], string> => ({
  memory: p.memory === null ? say("Memory: no limit for one person") : say("Memory: at most {n, number}% of what all of them may use", { n: p.memory }),
  processes: p.processes === null ? say("Programs at once: no limit") : say("Programs at once: at most {n, number}", { n: p.processes }),
  disk: p.disk === null ? say("Files of commands: no limit") : say("Files of commands: at most {n, number} GB", { n: p.disk }),
  hours: p.hours === null ? say("How long a command may run: no limit") : say("How long a command may run: at most {n, plural, one {# hour} other {# hours}}", { n: p.hours }),
})
const names = () => ({ memory: say("Memory, in % of what all of them may use"), processes: say("Programs at once"), disk: say("GB for files of commands"), hours: say("Hours that a command may run") })

export function PortionPart() {
  const p = useList("portion"), [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const done = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  if (!p) return null
  const lines = now(p)
  return <section className="part"><h2>{say("This computer, for everyone else")}</h2>
    <p className="muted">{say("What the commands and browsers of one other person may take of Fenir’s computer, so that one that goes wrong doesn’t stop the others.")}</p>
    {open ? <Form now={p} onDone={done} /> : <><ul>{all.map((k) => <li key={k}>{lines[k]}</li>)}</ul>
      <div><button type="button" className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>{say("Change these limits")}</button></div></>}
    <Said>{said}</Said>
  </section>
}
function Form({ now: p, onDone }: { now: Portion; onDone: (words: string) => void }) {
  // Only what was typed: the others can change meanwhile, in another window.
  const [typed, setTyped] = useState<Partial<Record<(typeof all)[number], string>>>({}), shown = (k: (typeof all)[number]) => typed[k] ?? (p[k] === null ? "" : String(p[k])), first = useRef<HTMLInputElement>(null), more = useId(), name = names()
  const read = (): Portion => parsePortion(Object.fromEntries(all.map((k) => [k, shown(k).trim() ? Number(shown(k)) : null])))
  const { busy, problem, setProblem, send } = useSend(async () => { const next = parsePortion(await askMine("PUT", "/v1/portion", read())); put("portion", () => next) }, () => onDone(say("Saved. It counts from the next command on.")))
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { try { read() } catch { e.preventDefault(); setProblem(say("These are whole numbers from 1 on, and memory goes up to 100%.")); return first.current?.focus() } send(e) }}>
    <p className="small muted" id={more}>{say("Leave a field empty for no limit. New commands always wait while the disk is almost full, because Fenir itself needs some of it.")}</p>
    {all.map((k, i) => <Field key={k} label={name[k]} {...(i ? {} : { ref: first })} value={shown(k)} onChange={(v) => setTyped((t) => ({ ...t, [k]: v }))} inputMode="numeric" autoComplete="off" aria-describedby={more} />)}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "what was typed in") : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onDone("")}>{say("Cancel", "a button that changes nothing")}</button>}>{say("Save these limits")}</Submit>
  </form>
}
