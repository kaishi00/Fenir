// What a bot asks about before it remembers or forgets it: it read something from outside in this chat, and the person
// asked for it without saying what. A page could have filled that in. So the person decides, and until then nothing changes.
import { object, text, type Bot, type Did } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { askMine, Over } from "./state.ts"

type Ask = Extract<Did, { kind: "asks" }>
const does = { remember: { asks: "remember this", yes: "Remember it", doing: "Remembering" }, correct: { asks: "change what it remembers", yes: "Change it", doing: "Changing" }, forget: { asks: "forget this", yes: "Forget it", doing: "Forgetting" } } as const
const ended: Record<Ask["what"], Record<"done" | "declined", string>> = {
  remember: { done: "Remembered", declined: "Not remembered" }, correct: { done: "Changed to", declined: "Not changed to" }, forget: { done: "Forgotten", declined: "Not forgotten" },
}

export function Asks({ of: given, bot }: { of: Ask; bot: Bot | undefined }) {
  // What was just answered shows at once, also before the message itself comes again.
  const [here, setHere] = useState<Ask["answer"]>(), [saying, setSaying] = useState<"done" | "declined">(), [problem, setProblem] = useState("")
  const end = useRef<HTMLParagraphElement>(null), pressed = useRef(false), answer = given.answer === "open" ? here ?? "open" : given.answer, name = bot?.name ?? "Fenir", d = does[given.what]
  useLayoutEffect(() => { if (answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [answer])
  async function say(answer: "done" | "declined"): Promise<void> {
    if (saying) return
    pressed.current = true
    setSaying(answer)
    setProblem("")
    try {
      const x = object(object(await askMine("POST", `/v1/asks/${given.id}`, { answer }), "answer").ask, "ask")
      setHere(text(x.answer, "answer") === "done" ? "done" : "declined") // another device may have been first
    } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. It’s never done twice.` : (e as Error).message)
    } finally { setSaying(undefined) }
  }
  if (answer !== "open") {
    const about = given.what === "forget" ? (answer === "done" ? "" : [given.text, ...given.replaces].filter(Boolean).join(". ")) : given.text
    return <p className="remembered small muted" ref={end} tabIndex={-1}><Icon name="keep" size={16} /><span>{ended[given.what][answer]}{about ? <>: {answer === "done" ? <b>{about}</b> : about}</> : "."}</span></p>
  }
  return <div className="suggested" role="group" aria-label={`${name} asks to ${d.asks}`}>
    <p className="small muted">{name} would {d.asks}. It read something from outside in this chat, so it asks whether that’s what you meant:</p>
    {given.what === "correct" ? <>{given.replaces.map((r) => <p key={r}><span className="small muted">Now</span><del>{r}</del></p>)}<p><span className="small muted">Then</span><b>{given.text}</b></p></>
      : given.what === "forget" ? <>{given.text !== null && <p><span className="small muted">All that it remembers about</span><b>{given.text}</b></p>}{given.replaces.map((r) => <p key={r}><b>{r}</b></p>)}</> : <p><b>{given.text}</b></p>}
    <div className="buttons"><button type="button" className="button first" aria-disabled={!!saying} onClick={() => void say("done")}>{saying === "done" ? d.doing : d.yes}</button>
      <button type="button" className="button" aria-disabled={!!saying} onClick={() => void say("declined")}>{saying === "declined" ? "Saying no" : "No"}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
