// What a bot comes back to by itself: whether it does, with which model, what it means to look at, and what it noted in an answer.
import { object, parseFollow, parseFollows, parseMessages, type Bot, type Choice, type Follow, type Followed, type Follows, type Message } from "@fenir/protocol"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { inShort } from "../settings/totals.ts"
import { store, useStore } from "../store.ts"
import { say } from "../words.ts"
import { line } from "./connection.ts"
import { linkToMessage } from "./load.ts"
import { ModelMenu } from "./model.tsx"
import { Slide } from "./slide.tsx"
import { app, askMine, Over } from "./state.ts"
import { comingDay, timeIn, zoneHere } from "./when.ts"
import { Titled } from "./why.tsx"
import { Steps } from "./work.tsx"

/** By person and bot, as the server said last, so that a profile that opens again shows it at once. */
const known = store<Record<string, Follows>>({})
const keyOf = (bot: string) => `${app.get().person ?? ""} ${bot}`
const keep = (key: string, f: Follows) => known.set({ ...known.get(), [key]: f })
const isOpen = (f: Follow) => f.state === "open" || f.state === "told"
const message = (e: unknown) => (e instanceof NoAnswer ? say("{problem} Try again when it’s back.", { problem: e.message }) : (e as Error).message)

/** When it looks next: a day, and the time if it is a set one. */
function next(f: Follow): string {
  if (f.next === null) return say("No check planned")
  const zone = zoneHere(), day = comingDay(f.next, zone)
  return f.exact && f.next === f.earliest ? say("Next check: {day}, {time}", { day, time: timeIn(f.next, zone) }) : say("Next check: {day}", { day })
}
/** Saves what the person says about one, and gives it as it is then. */
async function answer(f: Follow, what: "dismiss" | "reopen"): Promise<Follow> {
  const key = keyOf(f.bot), now = parseFollow(object(await askMine("POST", `/v1/follows/${f.id}/answer`, { what }), "answer").follow), has = known.get()[key]
  if (has) keep(key, { ...has, follows: has.follows.map((x) => (x.id === now.id ? now : x)) })
  return now
}
/** One press at a time. Nothing claims to be saved before it is. */
function useSaves() {
  const [saves, setSaves] = useState(false), [problem, setProblem] = useState("")
  async function run(f: () => Promise<unknown>): Promise<void> {
    if (saves) return
    setSaves(true)
    setProblem("")
    try { await f() } catch (e) { if (!(e instanceof Over)) setProblem(message(e)) } finally { setSaves(false) }
  }
  return { saves, problem, run }
}

/** One of them. `said`: it stands under the answer that noted it, and not on its bot's page. */
function One({ of: f, onChange, said = false }: { of: Follow; onChange?: (f: Follow) => void; said?: boolean }) {
  const { saves, problem, run } = useSaves(), open = isOpen(f), more = said ? "" : f.known || f.why
  const press = (what: "dismiss" | "reopen") => void run(async () => { const now = await answer(f, what); onChange?.(now) })
  return <>
    {said && <p className="small muted">{open ? say("Follow-up", "over what a bot noted to check later") : f.state === "dismissed" ? say("Not following") : say("Followed up")}</p>}
    <p>{f.state === "dismissed" ? <del className="muted">{f.what}</del> : f.what}</p>
    {open && <p className="small muted">{next(f)}{more && <><br />{more}</>}</p>}
    <div className="buttons">
      {open && <button type="button" className="text-button" aria-disabled={saves} aria-label={said ? say("Undo: stop following “{what}”", { what: f.what }) : say("Stop following “{what}”", { what: f.what })} onClick={() => press("dismiss")}>{saves ? say("Saving", "a button that was just pressed") : said ? say("Undo", "a button") : say("Stop following")}</button>}
      {f.state === "dismissed" && <button type="button" className="text-button" aria-disabled={saves} aria-label={say("Follow “{what}” again", { what: f.what })} onClick={() => press("reopen")}>{saves ? say("Saving", "a button that was just pressed") : say("Follow again")}</button>}
      {!said && <a className="text-button" {...linkToMessage(f.chat, f.message)}>{say("Open message")}</a>}
    </div>
    <p className="problem small" role="alert">{problem}</p>
  </>
}
/** Under the answer in which it noted something. */
export function Noted({ of: given }: { of: Follow }) {
  const [here, setHere] = useState<{ after: Follow; now: Follow }>() // what was just pressed shows before the message itself comes again
  return <div className="reminder"><One of={here?.after === given ? here.now : given} said onChange={(now) => setHere({ after: given, now })} /></div>
}
/** Over what it wrote by itself: a sign that says so, what it was about with where that is from, and what it did for it. */
export function ByItself({ of: card }: { of: Followed }) {
  const [open, setOpen] = useState(false), id = useId()
  return <>
    <p className="small muted remembered"><Icon name="again" size={16} /><span>{say("Proactive follow-up")}</span>{card.about?.map((x) => <a key={x.message} className="text-button" aria-label={say("Open the message about {what}", { what: x.what })} {...linkToMessage(x.chat, x.message)}>{x.what}</a>)}
      <button type="button" className="text-button did-it" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{say("What it did")}<Icon name="down" size={15} /></button></p>
    <DidForIt look={card.wake} open={open} id={id} />
  </>
}
/** Its look isn't among the chats, so this asks for it only once someone wants to see it. */
function DidForIt({ look, open, id }: { look: string; open: boolean; id: string }) {
  const [all, setAll] = useState<Extract<Message, { from: "model" }>[]>(), [problem, setProblem] = useState("")
  useEffect(() => {
    if (!open) return // each time anew, since something in it can have been forgotten
    let on = true
    setProblem("")
    askMine("GET", `/v1/chats/${look}/messages`).then((x) => { if (on) setAll(parseMessages(x).filter((m) => m.from === "model")) }, (e) => { if (on && !(e instanceof Over)) setProblem((e as Error).message) })
    return () => { on = false }
  }, [open, look])
  const did = all?.filter((m) => m.work)
  return <Slide open={open && !!(all || problem)} id={id}>{() => <>
    {did?.map((m) => <Steps key={m.id} of={m} open id={`${id}${m.id}`} shown={undefined} />)}
    {did?.length === 0 && <p className="small muted">{say("It used no tools.")}</p>}
    <p className="problem small" role="alert">{problem}</p>
  </>}</Slide>
}

const planOf: Record<string, string | undefined> = { claude: "Claude", chatgpt: "ChatGPT" }
const Turn = ({ name, on, saves, onPress, children }: { name: string; on: boolean; saves: boolean; onPress: () => void; children: ReactNode }) => {
  const id = useId()
  return <div className="turn"><div><b id={id}>{name}</b><p className="small muted" id={`${id}more`}>{children}</p></div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-disabled={saves} aria-labelledby={id} aria-describedby={`${id}more`} onClick={onPress} /></div>
}
/** On its page. */
export function FollowsUp({ bot }: { bot: Bot }) {
  const key = keyOf(bot.id), has = useStore(known, (k) => k[key]), here = useStore(app, (a) => a.data.chats[bot.chat]?.n), on = useStore(line, (l) => l.on), [lost, setLost] = useState(""), [trouble, setTrouble] = useState(""), { saves, problem, run } = useSaves(), all = useRef<HTMLUListElement>(null), asked = useRef(0), { name } = bot
  useGlide(all)
  async function look() {
    const mine = ++asked.current
    // Also those that were just left, which can be taken up again.
    try { const f = parseFollows(await askMine("GET", `/v1/bots/${bot.id}/follows?all=true`)); if (mine === asked.current) { keep(key, f); setLost("") } } catch (e) { if (mine === asked.current && !(e instanceof Over)) setLost((e as Error).message) }
  }
  useEffect(() => { void look() }, [key, here, on])
  const put = (what: { on?: boolean; model?: Choice | null; plan?: boolean }) => void run(async () => { const f = parseFollows(await askMine("PUT", `/v1/bots/${bot.id}/follows`, what)); asked.current++; keep(key, f); await look() })
  if (!has) return lost ? <section><p className="small" role="alert">{say("The follow-ups of {name} didn’t load.", { name })} <span className="muted">{lost}</span></p><div><button type="button" className="button" onClick={() => void look()}>{say("Try again")}</button></div></section> : null
  const open = has.follows.filter(isOpen), left = has.follows.filter((f) => f.state === "dismissed").slice(0, 3), plan = planOf[(has.model ?? bot.model)?.account ?? ""]
  return <section aria-label={say("Proactive follow-ups")}>
    <Turn name={say("Proactive follow-ups")} on={has.on} saves={saves} onPress={() => put({ on: !has.on })}>{has.on ? say("{name} reads your chats for things to follow up on, checks them when they’re due, can start work on them, and writes to you in its Bot Chat. Checks and that work used {tokens} tokens in the last 30 days.", { name, tokens: inShort(has.tokens) }) : say("When this is on, {name} reads your chats for things to follow up on, checks them when they’re due, can start work on them, and writes to you in its Bot Chat. This uses tokens while you’re away. Off, it uses none.", { name })}</Turn>
    {has.on && <>
      {has.waits === "model" && <p className="small" role="status">{say("{name} has no model, so nothing is checked.", { name })}</p>}
      {plan && <Turn name={say("Use your {plan} plan for this", { plan })} on={has.plan} saves={saves} onPress={() => put({ plan: !has.plan })}>{has.plan ? say("Follow-ups count toward your plan’s limits.") : say("{name}’s model is on your plan. Until you allow this or pick another model, nothing is checked.", { name })}</Turn>}
      {has.failing && <p className="small" role="status">{say("The last checks failed. {name} keeps trying. Another model may help.", { name })}</p>}
      <div><Titled label level="h3" name={say("Model for follow-ups")}>{say("A cheaper model costs less, but may miss details. Work that {name} starts uses the model for tasks.", { name })}</Titled>
        <div className="all-models"><ModelMenu bot={undefined} chat={undefined} picked={has.model} otherwise={say("Same as the bot")} tunes goes={say("for the follow-ups of {name}", { name })} side="left" onPick={(c) => { if (c) put({ model: c }) }} onProblem={setTrouble} /></div>
        {has.model && <div><button type="button" className="text-button" aria-disabled={saves} onClick={() => put({ model: null })}>{say("Use the bot’s model again")}</button></div>}</div>
      <h3 className="label">{say("Follow-ups", "a heading: what a bot checks later")}</h3>
      {!open.length && <p className="small muted">{say("None right now.")}</p>}
      <ul className="follows" ref={all}>{[...open, ...left].map((f) => <li key={f.id} data-glide={f.id}><One of={f} /></li>)}</ul>
    </>}
    <p className="problem small" role="alert">{problem || trouble}</p>
  </section>
}
