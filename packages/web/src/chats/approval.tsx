// What a bot asks before it does it. It waits meanwhile, and only a press here is a yes.
import { object, text, type Bot, type Did } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { contentOf } from "../files/files.tsx"
import { openChanges } from "../frame/panels.ts"
import { rise } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { openBrowser } from "./browser.tsx"
import { and } from "./reminders.tsx"
import { Code } from "./rich/code.tsx"
import { app, askMine, Over } from "./state.ts"
import { useStore } from "../store.ts"

type Question = Extract<Did, { kind: "approval" }>
type Yes = Question["may"][number]
/** It is about what a task changed in a repository. */
const inCode = (q: Question) => q.of === "push" || q.of === "merge"
/** What each press says. `here`: "session" or "task", whichever it is asked in. */
const says = (q: Question, here: string, giver?: string): Record<Yes | "declined", string> => ({
  once: q.of === "at-browser" ? "It’s done" : q.of === "resume" ? "Go on" : q.of === "push" ? "Push it" : q.of === "merge" ? "Bring it in" : q.of === "repository" ? "Add it" : q.of === "older" ? "Begin anyway" : q.of === "access" ? "Change it" : "Run once", chat: q.of === "file" ? "Give it the file" : `For this ${here}`, always: q.of === "browser" ? "Allow from now on" : `${q.of === "push" ? "Always for this repository" : q.of === "command" ? "Always run exactly this" : q.of === "machine" ? "Always on this machine" : q.value.includes(" ") ? "Always allow these sites" : "Always allow this site"}${giver ? ` for ${giver}` : ""}`,
  happened: "It worked", again: "Run it again", declined: q.of === "at-browser" ? "Go on without it" : q.of === "resume" ? "Leave it stopped" : q.of === "doubt" ? "Leave it" : q.of === "file" ? "Don’t give it" : q.of === "browser" ? "Don’t allow" : q.of === "push" ? "Don’t push" : q.of === "merge" ? "Not yet" : q.of === "repository" ? "Don’t add it" : q.of === "access" ? "Leave it as it is" : "Don’t run",
})
const ended = (q: Question, here: string, giver?: string): Record<Exclude<Question["answer"], "open">, string> => ({
  once: q.of === "access" ? "You had it changed." : q.of === "at-browser" ? "You said that it’s done." : q.of === "resume" ? "You let it go on." : "You allowed it once.", chat: `You allowed it for this ${here}.`, always: giver ? `You allowed it for all work from ${giver}.` : "You allowed it for good.", happened: "You said that it worked.", again: "You had it run again.",
  declined: q.of === "at-browser" ? "You had it go on without." : q.of === "resume" ? "You left it stopped." : q.of === "doubt" ? "You left it at that." : q.of === "file" ? "You said no, so the site didn’t get it." : q.of === "browser" ? "You said no, so it wasn’t used." : q.of === "repository" ? "You said no, so it wasn’t added." : q.of === "access" ? "You said no, so nothing was changed." : inCode(q) ? "You said no, so it wasn’t done." : "You said no, so it didn’t run.", withdrawn: q.of === "access" ? "Nobody allowed it, so nothing was changed." : q.of === "at-browser" ? "Nobody said whether it’s done." : q.of === "resume" ? "Nobody said yes, so it stayed stopped." : q.of === "doubt" ? "Nobody said, so it didn’t run again." : q.of === "file" ? "Nobody allowed it, so the site didn’t get it." : q.of === "browser" ? "Nobody allowed it, so it wasn’t used." : q.of === "repository" ? "Nobody allowed it, so it wasn’t added." : q.of === "older" ? "Nobody allowed it, so nothing was begun." : inCode(q) ? "Nobody allowed it, so it wasn’t done." : "Nobody allowed it, so it didn’t run.",
})

export function Approval({ of: given, bot, chat, here: where, elsewhere = false }: { of: Question; bot: Bot | undefined; chat: string; here: string; /** It is asked in another chat than the one that shows it, so nothing that is written here answers it. */ elsewhere?: boolean }) {
  const giver = useStore(app, (a) => (given.giver === undefined ? undefined : and((given.givers ?? [given.giver]).map((g) => a.data.bots[g]?.name ?? "the other bot")))), its = bot?.name ?? "this bot"
  const names = says(given, where, giver), how = ended(given, where, giver), command = given.command ?? (given.of === "command" ? given.value : undefined)
  const [here, setHere] = useState<Question["answer"]>(), [saying, setSaying] = useState<Yes | "declined">(), [problem, setProblem] = useState(""), card = useRef<HTMLDivElement>(null), end = useRef<HTMLParagraphElement>(null), pressed = useRef(false), first = useRef(given.answer === "open")
  const answer = given.answer === "open" ? here ?? "open" : given.answer
  useLayoutEffect(() => { if (first.current) rise(card.current) }, [])
  useLayoutEffect(() => { if (answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [answer])
  async function say(what: Yes | "declined"): Promise<void> {
    if (saying) return
    pressed.current = true
    setSaying(what)
    setProblem("")
    try {
      const got = text(object(object(await askMine("POST", `/v1/approvals/${given.id}`, { answer: what }), "answer").approval, "approval").answer, "answer")
      if (got in how) setHere(got as Question["answer"])
    } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. The first answer counts.` : (e as Error).message)
    } finally { setSaying(undefined) }
  }
  if (answer !== "open") return <p className="small muted asked" ref={end} tabIndex={-1}>{given.title} <b>{how[answer]}</b></p>
  return <div className="suggested" ref={card} role="group" aria-label={`${bot?.name ?? "Fenir"} asks first`}>
    <p role="alert"><b>{given.title}</b></p>
    {inCode(given) ? <p className="small">{command}{given.of === "push" && <><br /><span className="muted">To {given.value}</span></>}</p> : given.of === "older" ? <p className="small" style={{ whiteSpace: "pre-line" }}>{command}<br /><span className="muted">The newest is at {given.value}</span></p> : command !== undefined && <Code kind={given.of === "resume" ? "Passed on to it" : "Command"} text={command} open />}
    {given.of === "site" && given.value.includes(" ") && <p className="small">It reaches {given.value.split(" ").join(", ")}.</p>}
    {given.of === "repository" && <Code kind={/^(?:~?[/\\]|\w:[/\\])/.test(given.value) ? "Folder" : "Address"} text={given.value} open />}
    {given.of === "file" && <p className="small"><a href={contentOf(given.value.split(" ")[1]!)} download={given.value.split(" ").slice(2).join(" ")}>Download it</a> to see what is in it.</p>}
    <p className="small muted">{given.of === "command" ? `${given.boxed ? given.web ? "It changes only its own folder. What it finds can go out to any site." : "It changes only its own folder, and reaches only the sites above, if any." : "It can do all that your own account on that computer can."} If you always allow it, that counts ${giver ? `whenever ${its} works for ${giver}` : `in all chats of ${its}`}, and each ${giver ? "task" : "chat"} runs it in a folder of its own. ` : given.of === "machine" ? "It can do all that the account there can. " : given.of === "access" ? "It counts for everyone here, and nobody gets in without signing in. You can change it at any time in Settings, under Remote access. " : given.of === "at-browser" ? "The browser is yours until then, and nothing you type is read. It waits for as long as you need. " : given.of === "resume" ? "Only you can let it go on. " : given.of === "doubt" ? "Look first, if doing it twice would do harm. " : given.of === "file" ? `You didn’t send or name this file here, so it asks. Your yes counts for this file and this site, in this ${where}. ` : given.of === "browser" ? `You are asked only once for these two. You can take it back in the profile of ${its}. ` : given.of === "push" ? `Others who can see that repository will see it. If you always allow it, that counts for pull requests there too${giver ? `, whenever ${its} works for ${giver}` : ""}. ` : given.of === "merge" ? "It’s for exactly the changes that there are now. " : given.of === "repository" ? "You didn’t write this folder or address here, so it asks. Your bots can then work in copies of it. You can change or remove it in Settings. " : given.of === "older" ? "What changed there since then would be missing. Fenir tries once more before it begins, so you can also press it when the connection is back. Until then it waits and keeps trying, and you can stop it at any time. " : given.web ? "What it finds there can go out to any site. It changes only its own folder. " : "Apart from these it reaches nothing, and it changes only its own folder. "}{given.of === "at-browser" ? "" : elsewhere ? "Only a button here answers it, and a message doesn’t." : given.of === "resume" ? "A message instead of an answer leaves it stopped." : given.of === "doubt" ? "A message instead of an answer leaves it at that." : "A message instead of an answer means no."}</p>
    <div className="buttons">{given.of === "at-browser" && bot?.browser && <button type="button" className="button first" onClick={() => openBrowser(given.value)}>Open the browser</button>}{given.may.map((m, i) => <button key={m} type="button" className={i || given.of === "at-browser" ? "button" : "button first"} aria-disabled={!!saying} onClick={() => void say(m)}>{saying === m ? "Saving" : names[m]}</button>)}
      {given.of !== "older" && <button type="button" className="button" aria-disabled={!!saying} onClick={() => void say("declined")}>{saying === "declined" ? "Saving" : names.declined}</button>}{inCode(given) && where === "task" && <button type="button" className="text-button" onClick={() => openChanges(chat)}>See the changes</button>}</div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
