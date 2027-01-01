// What is said in a recording: how far it is with being written out, its words, and the language that it was heard in.
import { object, text, type AddedFile } from "@fenir/protocol"
import { useEffect, useState, type ReactNode } from "react"
import { ask } from "../server.ts"
import { languageOf } from "../settings/languages.ts"
import { refresh, useList } from "../settings/lists.ts"
import { number, rich, say } from "../words.ts"

const part = (of100: number) => number(of100 / 100, { style: "percent" })
export const writingOut = (through: number | undefined): string => (through === undefined ? say("Writing out what is said") : say("Writing out what is said, {done}", { done: part(through) }))

/** Null: go on without it. */
const hear = (f: { id: string }, language?: string | null) => ask("PUT", `/v1/files/${f.id}/heard`, { language })
type Sound = Extract<AddedFile, { id: string }>

/** What it was heard as, and any other to hear it as once more. */
export function Language({ of: f }: { of: Sound }) {
  const h = f.heard, all = useList("hearing"), [asked, setAsked] = useState<string>(), [problem, setProblem] = useState("")
  if (!all?.on || !h || h.state === "waits") return null
  async function change(to: string) {
    setAsked(to)
    setProblem("")
    try { await hear(f, to) } catch (e) { setProblem((e as Error).message) } finally { setAsked(undefined) }
  }
  const others = all.languages.filter((l) => !all.mine.includes(l)), unknown = !h.language || !all.languages.includes(h.language)
  return <><select className="heard-as" aria-label={say("Language of {name}", { name: f.name })} title={say("If this is wrong, choose the right one")} value={asked ?? h.language ?? ""} disabled={asked !== undefined} onChange={(e) => void change(e.target.value)}>
    {unknown && <option value={h.language ?? ""} disabled>{h.language ? languageOf(h.language) : say("Try a language")}</option>}
    {all.mine.map((l) => <option key={l} value={l}>{languageOf(l)}</option>)}
    <optgroup label={say("Others", "languages")}>{others.map((l) => <option key={l} value={l}>{languageOf(l)}</option>)}</optgroup>
  </select>{problem && <span className="problem" role="alert">{problem}</span>}</>
}

export function Heard({ of: f }: { of: Sound }) {
  const h = f.heard, all = useList("hearing"), [asked, setAsked] = useState(false), [problem, setProblem] = useState(""), fetching = h?.state === "waits" ? all?.fetching : undefined
  useEffect(() => {
    if (!fetching) return
    const timer = setTimeout(() => refresh("hearing"), 2000)
    return () => clearTimeout(timer)
  }, [fetching])
  if (!h || (h.state === "done" && f.voice && !h.problem)) return null
  async function press(language?: null) {
    if (asked) return
    setAsked(true)
    setProblem("")
    try { await hear(f, language) } catch (e) { setProblem((e as Error).message) } finally { setAsked(false) }
  }
  const skip = (inside: ReactNode) => <button type="button" className="text-button" onClick={() => void press(null)}>{inside}</button>
  return <div className="small">
    {h.state === "done" ? <>{h.problem && <p className="muted" role="status">{h.problem}</p>}{!f.voice && <Words of={f} />}</> : <p className="muted" role="status">{h.state === "waits" ? fetching ? rich("{writing}. Fenir first downloads what it needs for that, {got}. <skip>Go on without it</skip>", { writing: writingOut(h.through), got: part(Math.floor((fetching.got / fetching.size) * 100)), skip }) : <>{(h.problem ?? all?.problem) ? `${h.problem ?? all!.problem} ` : ""}{rich("{writing}. <skip>Go on without it</skip>", { writing: writingOut(h.through), skip })}</>
      : h.state === "none" ? say("Nobody was heard in it.")
      : <>{h.problem} {all?.on !== false && <button type="button" className="text-button" aria-label={say("Write it out: {name}", { name: f.name })} onClick={() => void press()}>{say("Write it out")}</button>}</>}</p>}
    {problem && <p className="problem" role="alert">{problem}</p>}
  </div>
}

/** Only loaded once one wants to read it. */
function Words({ of: f }: { of: Sound }) {
  const [open, setOpen] = useState(false), [words, setWords] = useState<string>(), [problem, setProblem] = useState("")
  useEffect(() => {
    if (!open) return
    let here = true
    setProblem("")
    ask("GET", `/v1/files/${f.id}/heard`).then((x) => { if (here) setWords(text(object(x, "answer").text, "text")) }, (e) => { if (here) setProblem((e as Error).message) })
    return () => { here = false }
  }, [open, f.id, f.heard?.language])
  return <details className="words" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{say("What is said in it")}</summary>
    {problem ? <p className="broken" role="alert">{problem}</p> : <p className="lines" tabIndex={0} role="group" aria-label={say("What is said in {name}", { name: f.name })}>{words ?? say("Loading", "what is said")}</p>}</details>
}
