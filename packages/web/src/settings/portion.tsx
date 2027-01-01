// What the owner sets several numbers for at once: what one other person's commands and browsers take of Fenir's computer, and how large skills are. An empty field is no limit.
import { largestSkill, leastVersions, parsePortion, parseSkillLimits, type Portion, type SkillLimits } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { askMine } from "../chats/state.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { say } from "../words.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, useList } from "./lists.ts"
import { Said } from "./settings.tsx"

type Texts<K extends string> = Record<K, string>

export function PortionPart() {
  const p = useList("portion")
  return p && <Part now={p} keys={["memory", "processes", "disk", "hours"]} title={say("This computer, for everyone else")} button={say("Change these limits")}
    intro={say("What the commands and browsers of one other person may take of Fenir’s computer, so that one that goes wrong doesn’t stop the others.")}
    lines={{
      memory: p.memory === null ? say("Memory: no limit for one person") : say("Memory: at most {n, number}% of what all of them may use", { n: p.memory }),
      processes: p.processes === null ? say("Programs at once: no limit") : say("Programs at once: at most {n, number}", { n: p.processes }),
      disk: p.disk === null ? say("Files of commands: no limit") : say("Files of commands: at most {n, number} GB", { n: p.disk }),
      hours: p.hours === null ? say("How long a command may run: no limit") : say("How long a command may run: at most {n, plural, one {# hour} other {# hours}}", { n: p.hours }),
    }}
    names={{ memory: say("Memory, in % of what all of them may use"), processes: say("Programs at once"), disk: say("GB for files of commands"), hours: say("Hours that a command may run") }}
    hint={say("Leave a field empty for no limit. New commands always wait while the disk is almost full, because Fenir itself needs some of it.")}
    wrong={say("These are whole numbers from 1 on, and memory goes up to 100%.")} saved={say("Saved. It counts from the next command on.")}
    read={parsePortion} save={async (next: Portion) => { const now = parsePortion(await askMine("PUT", "/v1/portion", next)); put("portion", () => now) }} />
}
export function SkillLimitsPart() {
  const l = useList("skill-limits")
  return l && <Part now={l} keys={["files", "mb", "versions"]} title={say("Skills, for everyone")} button={say("Change the limits for skills")}
    intro={say("How large a skill that someone imports can be, and how many of its older versions stay.")}
    lines={{
      files: l.files === null ? say("Files in a skill: no limit") : say("Files in a skill: at most {n, number}", { n: l.files }),
      mb: say("Size of a skill: at most {n, number} MB", { n: l.mb ?? largestSkill }),
      versions: l.versions === null ? say("Versions of a skill: all are kept") : say("Versions of a skill: the last {n, number} are kept", { n: l.versions }),
    }}
    names={{ files: say("Files in a skill"), mb: say("MB for a skill"), versions: say("Versions of a skill that are kept") }}
    hint={say("Leave a field empty for no limit. Without one, a skill can have up to {mb, number} MB, because Fenir reads all of it at once and everyone waits meanwhile. The version before the last change always stays, so that it can be taken back. With a lower number nothing goes at once. But from then on each change to a skill that has more removes its oldest version for good, for everyone in the household. An imported skill always keeps its original.", { mb: largestSkill })}
    wrong={say("These are whole numbers: files from 1 on, MB from 1 to {mb, number}, and versions from {versions, number} on.", { mb: largestSkill, versions: leastVersions })} saved={say("Saved. Skills that are there already stay as they are until they’re changed.")}
    read={parseSkillLimits} save={async (next: SkillLimits) => { const now = parseSkillLimits(await askMine("PUT", "/v1/skill-limits", next)); put("skill-limits", () => now) }} />
}

type Limits<K extends string> = Record<K, number | null>
/** `keys`: in the order they are shown. `lines`: each as it is now. `names`: of the fields. `hint`, `wrong`, `saved`: what the form says above them, when they can't be used and afterward. `read`: throws if they can't be used. */
type Given<K extends string, T extends Limits<K>> = { now: T; keys: readonly K[]; title: string; intro: string; button: string; lines: Texts<K>; names: Texts<K>; hint: string; wrong: string; saved: string; read(x: unknown): T; save(next: T): Promise<void> }
function Part<K extends string, T extends Limits<K>>(o: Given<K, T>) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const done = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part"><h2>{o.title}</h2>
    <p className="muted">{o.intro}</p>
    {open ? <Form {...o} onDone={done} /> : <><ul>{o.keys.map((k) => <li key={k}>{o.lines[k]}</li>)}</ul>
      <div><button type="button" className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>{o.button}</button></div></>}
    <Said>{said}</Said>
  </section>
}
function Form<K extends string, T extends Limits<K>>({ now, keys, names, hint, wrong, saved, read, save, onDone }: Given<K, T> & { onDone: (words: string) => void }) {
  // Only what was typed: the others can change meanwhile, in another window.
  const [typed, setTyped] = useState<Partial<Texts<K>>>({}), shown = (k: K): string => typed[k] ?? (now[k] === null ? "" : String(now[k])), first = useRef<HTMLInputElement>(null), more = useId()
  const next = (): T => read(Object.fromEntries(keys.map((k) => [k, shown(k).trim() ? Number(shown(k)) : null])))
  const { busy, problem, setProblem, send } = useSend(() => save(next()), () => onDone(saved))
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { try { next() } catch { e.preventDefault(); setProblem(wrong); return first.current?.focus() } send(e) }}>
    <p className="small muted" id={more}>{hint}</p>
    {keys.map((k, i) => <Field key={k} label={names[k]} {...(i ? {} : { ref: first })} value={shown(k)} onChange={(v) => setTyped((t) => ({ ...t, [k]: v }))} inputMode="numeric" autoComplete="off" aria-describedby={more} />)}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "what was typed in") : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onDone("")}>{say("Cancel", "a button that changes nothing")}</button>}>{say("Save these limits")}</Submit>
  </form>
}
