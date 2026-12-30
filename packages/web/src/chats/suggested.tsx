// A line that a bot would like to have, about the person or in its own personality. Nothing changes until they agree.
import { most, object, text, type Bot, type Did } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { refresh } from "../settings/lists.ts"
import { rise } from "../motion.ts"
import { askMine, Over } from "./state.ts"

type Suggestion = Extract<Did, { kind: "suggested" }>
export function Suggested({ of: given, bot }: { of: Suggestion; bot: Bot | undefined }) {
  // What was just answered shows at once, also before the message itself comes again.
  const [here, setHere] = useState<Suggestion["answer"]>(), [edits, setEdits] = useState<string>(), [saying, setSaying] = useState<"add" | "no">(), [gone, setGone] = useState(false), [problem, setProblem] = useState("")
  const card = useRef<HTMLDivElement>(null), end = useRef<HTMLParagraphElement>(null), input = useRef<HTMLTextAreaElement>(null), pressed = useRef(false)
  const answer = given.answer === "open" ? here ?? "open" : given.answer, me = given.to === "profile", name = bot?.name ?? "Fenir", place = me ? "what your bots know about you" : `${name}’s personality`
  useLayoutEffect(() => { if (answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [answer])
  useLayoutEffect(() => { if (edits !== undefined) { input.current?.focus(); input.current?.select() } }, [edits !== undefined])
  async function say(add: boolean, anew = false): Promise<void> {
    if (saying) return
    pressed.current = true
    setSaying(add ? "add" : "no")
    setProblem("")
    try {
      const x = object(await askMine("POST", `/v1/suggestions/${given.id}`, { add, ...(add && edits !== undefined && edits.trim() !== given.line ? { line: edits } : {}), ...(anew ? { anew } : {}) }), "answer")
      if (x.missing === true) { setGone(true); return }
      setHere(text(object(x.suggestion, "suggestion").answer, "answer") === "added" ? "added" : "declined")
      if (me) refresh("profile")
    } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. It’s never added twice.` : (e as Error).message)
    } finally { setSaying(undefined) }
  }
  if (answer !== "open") return <p className="small muted" ref={end} tabIndex={-1}>{answer === "added" ? <>Added to {place}. {me && <a className="text-button" {...linkTo({ id: "settings", tab: "about" })}>Open About you</a>}</> : `Not added to ${place}.`}</p>
  const button = (what: string, on: () => void, first = false) => <button type="button" className={first ? "button first" : "button"} aria-disabled={!!saying} onClick={on}>{what}</button>
  return <div className="suggested" ref={card} role="group" aria-label={`${name}’s suggestion`}>
    <p className="small muted">{given.replaces === null ? `${name} would add this to ${place}:` : `${name} would change a line in ${place}:`}</p>
    {given.replaces !== null && <p><span className="small muted">Now</span><del>{given.replaces}</del></p>}
    {edits === undefined ? <p>{given.replaces !== null && <span className="small muted">Then</span>}<b>{given.line}</b></p>
      : <textarea ref={input} className="input" aria-label="The line" value={edits} maxLength={most.line} rows={2} onChange={(e) => { setProblem(""); setEdits(e.target.value.replace(/\n/g, " ")) }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setEdits(undefined) } }} />}
    {gone && <p className="small" role="alert"><b>The line it would replace isn’t there any more.</b> <span className="muted">Nothing was changed. You can still add the new one.</span></p>}
    <div className="buttons">{button(saying === "add" ? "Adding" : gone ? "Add it anyway" : given.replaces === null ? "Add" : "Change it", () => { if (edits === undefined || edits.trim()) return void say(true, gone); setProblem("Write the line first."); input.current?.focus() }, true)}
      {edits === undefined && button("Edit", () => setEdits(given.line))}{button(saying === "no" ? "Saying no" : "No", () => void say(false))}</div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
