// What a bot asks before it does it. It waits meanwhile, and only a press here is a yes.
import { object, text, type Bot, type Did } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { rise } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { openBrowser } from "./browser.tsx"
import { askMine, Over } from "./state.ts"

type Question = Extract<Did, { kind: "approval" }>
const yes = { once: "Allow once", chat: "Allow in this chat", always: "Always allow" } as const
const ended = { once: "You allowed it once.", chat: "You allowed it in this chat.", always: "You allowed it for good.", declined: "You said no.", withdrawn: "Nobody allowed it, so it wasn’t done." } as const

export function Approval({ of: given, bot }: { of: Question; bot: Bot | undefined }) {
  const [here, setHere] = useState<Question["answer"]>(), [saying, setSaying] = useState<keyof typeof yes | "declined">(), [problem, setProblem] = useState(""), card = useRef<HTMLDivElement>(null), end = useRef<HTMLParagraphElement>(null), pressed = useRef(false), first = useRef(given.answer === "open")
  const answer = given.answer === "open" ? here ?? "open" : given.answer
  useLayoutEffect(() => { if (first.current) rise(card.current) }, [])
  useLayoutEffect(() => { if (answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [answer])
  async function say(what: keyof typeof yes | "declined"): Promise<void> {
    if (saying) return
    pressed.current = true
    setSaying(what)
    setProblem("")
    try {
      const got = text(object(object(await askMine("POST", `/v1/approvals/${given.id}`, { answer: what }), "answer").approval, "approval").answer, "answer")
      if (got in ended) setHere(got as Question["answer"])
    } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. The first answer counts.` : (e as Error).message)
    } finally { setSaying(undefined) }
  }
  if (answer !== "open") return <p className="small muted asked" ref={end} tabIndex={-1}>{given.title} <b>{ended[answer]}</b></p>
  return <div className="suggested" ref={card} role="group" aria-label={`${bot?.name ?? "Fenir"} asks first`}>
    <p role="alert"><b>{given.title}</b></p>
    <p className="small muted">{given.of === "site" ? "What it does there counts as done by you. " : ""}A message instead of an answer means no.</p>
    <div className="buttons">{given.may.map((m, i) => <button key={m} type="button" className={i ? "button" : "button first"} aria-disabled={!!saying} onClick={() => void say(m)}>{saying === m ? "Allowing" : yes[m]}</button>)}
      <button type="button" className="button" aria-disabled={!!saying} onClick={() => void say("declined")}>{saying === "declined" ? "Saying no" : "No"}</button></div>
    {given.of === "site" && <div><button type="button" className="text-button" onClick={openBrowser}>See the page</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
