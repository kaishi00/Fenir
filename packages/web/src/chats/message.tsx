// One message. A person's stands in a bubble, and a bot's answer on the page itself.
import type { AddedFile, Bot, Count, Message, Models, Resulted } from "@fenir/protocol"
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { WithIt } from "../files/files.tsx"
import { MadeFiles } from "../files/made.tsx"
import { move, rise } from "../motion.ts"
import { linkTo } from "../places.ts"
import { linkToTask, openTask } from "../frame/panels.ts"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { Sign, useSteady, type Doing, type State } from "../status.tsx"
import { Icon } from "../icon.tsx"
import { administered } from "./administers.tsx"
import { Approval } from "./approval.tsx"
import { Asks } from "./asks.tsx"
import { Ran } from "./ran.tsx"
import { Edited } from "./code.tsx"
import { openBrowser, Yours } from "./browser.tsx"
import { line } from "./connection.ts"
import { bringBack } from "./back.ts"
import { flights, fly, pace, pour } from "./flow.ts"
import { Looked } from "./looked.tsx"
import { Markdown } from "./markdown.tsx"
import { Forgot, RememberedBy, useMessageMenu } from "./remembered.tsx"
import { Came, SetBy } from "./reminders.tsx"
import { Suggested } from "./suggested.tsx"
import { MoreTogether } from "./tasks.tsx"
import type { Attached, Unsent } from "./saves.ts"
import { SkillCard, SkillsIn, With } from "./skills.tsx"
import { again, send, sentAt, tryAgain } from "./send.ts"
import { app, nameOf, unkept } from "./state.ts"
import { Walker } from "./walker.tsx"
import { dateOf, sameDay, timeOf } from "./when.ts"

/** `kept`: whether it is only on this device yet. Then it has no color, which comes in once Fenir has it. */
export const Said = memo(function Said({ id, text, files, skills, chat, bot, at, kept }: { id: string; text: string; files: (AddedFile | Attached)[] | undefined; skills?: Extract<Message, { from: "person" }>["skills"]; chat: string; /** Undefined while it is on its way. */ bot: string | undefined; at: number; kept: boolean }) {
  const bubble = useRef<HTMLParagraphElement>(null), all = useRef<HTMLDivElement>(null), dry = useRef(kept), was = useRef(kept), { menu, below } = useMessageMenu({ bot, chat, message: id, text, whose: "your message" })
  // A connection that is back hasn’t brought it there yet.
  dry.current = kept = kept || (bot === undefined && dry.current)
  useLayoutEffect(() => {
    const from = flights.get(id)
    flights.delete(id)
    if (!from) return
    if (bubble.current) fly(bubble.current, from, kept)
    move(all.current!.querySelector(".files"), [{ transformOrigin: `${forward() > 0 ? 100 : 0}% 100%`, transform: "translateY(60px) scale(.6)" }, { transformOrigin: `${forward() > 0 ? 100 : 0}% 100%`, transform: "none" }], 260)
  }, [id])
  useLayoutEffect(() => { if (was.current && !kept && bubble.current) pour(bubble.current); was.current = kept }, [kept])
  return <><div className="mine"><time className="on-hover small muted" dateTime={new Date(at).toISOString()}>{timeOf(at)}</time>{text.trim() && menu}<div className="mine-in" ref={all}>{files && <WithIt files={files} />}{text.trim() ? <p className="said" ref={bubble} data-words={text} data-kept={kept ? "" : undefined}><span className="unseen">You: </span>{text}</p> : <span className="unseen">You added this</span>}</div></div>{skills && <With skills={skills} />}{below}</>
})

/** Under a message that is still on its way. */
export function Way({ of: u }: { of: Unsent }) {
  const told = useStore(line, (l) => l.told), only = useStore(unkept)
  // Most are there sooner than anyone reads that they are on their way.
  const [slow, setSlow] = useState(() => Date.now() - u.created > 400)
  useEffect(() => { if (slow) return; const t = setTimeout(() => setSlow(true), 400); return () => clearTimeout(t) }, [slow])
  if (u.how === "refused") return <div className="not-sent" role="alert">
    <p><b>Not sent.</b> <span className="muted">{u.why}</span></p>
    <div className="buttons">
      <button className="button quiet-button" onClick={() => bringBack(u.id)}>Take it back</button>
      <button className="button first" onClick={() => tryAgain(u.id)}>Try again</button>
    </div>
  </div>
  if (!slow && !told && !only && u.how !== "unsure") return null
  const words = u.how === "unsure" ? (told ? "Not confirmed yet" : "Checking whether it arrived") : told ? "Waits for the connection" : "Sending"
  return <p className="way small muted" role="status">{words}{only && ". Keep this page open: this browser can’t save it"}</p>
}

const number = (n: number) => n.toLocaleString("en-US")
/** Counted, estimated and not known are never mixed up. */
export function tokens(c: Count | undefined): string {
  if (!c) return ""
  if (c.kind === "unknown") return "tokens not known"
  const n = c.tokens.input + c.tokens.output
  return c.kind === "final" ? `${number(n)} tokens` : `at least about ${number(n)} tokens`
}

type Answer = Extract<Message, { from: "model" }>
const ends: Partial<Record<Answer["state"], { sign: Doing; title: (empty: boolean) => string; more: (empty: boolean) => string }>> = {
  stopped: { sign: "stopped", title: (empty) => (empty ? "Stopped before it wrote anything." : "Stopped. What was written stays."), more: () => "" },
  interrupted: { sign: "failed", title: () => "The answer was cut off.", more: (empty) => `${empty ? "" : "What arrived is saved. "}Nothing is asked again unless you say so.` },
  failed: { sign: "failed", title: () => "There’s no answer.", more: () => "Your message is saved." },
  "too-long": { sign: "idle", title: () => "The answer reached the longest this model can write.", more: () => "" },
}

const now = { doing: { doing: "thinking", words: "thinking" }, writes: { doing: "writing", words: "writing" }, asks: { doing: "attention", words: "waiting for your answer" }, lost: { doing: "disconnected", words: "" } } as const
/** `site`: what it is reading, null while it searches the web, and undefined while it does neither. */
function Now({ lost, asks, wrote, model, site, queued, problem, until }: { problem: string | undefined; until: number | undefined; lost: boolean; asks: boolean; queued: boolean; wrote: boolean; model: string; site: string | null | undefined }) {
  const web = useMemo((): State | undefined => (queued ? { doing: "working", words: "Waiting for a browser to be free. As many are in use here as can run at once" } : site === undefined ? undefined : { doing: "working", words: site === null ? "Searching the web" : `Reading ${site}` }), [site, queued])
  const waits = problem !== undefined && !lost, s = useSteady(lost ? now.lost : asks ? now.asks : web ?? (wrote ? now.writes : now.doing))
  if (waits) return <p className="now small muted" role="status"><Sign of="attention" /><span>{problem} {until === undefined || until < Date.now() + 60_000 ? say("It tries again in a moment.") : sameDay(until, Date.now()) ? say("It tries again at {time}.", { time: timeOf(until) }) : say("It tries again on {day} at {time}.", { day: dateOf(until), time: timeOf(until) })}</span></p>
  return <p className="now small muted" data-s={s.doing}><Sign of={s.doing} />{lost ? "No connection. The answer goes on, and you’ll see it when it’s back." : s.doing === "working" ? s.words : `${model} is ${s.words}`}</p>
}

function Again({ of: m, word = "Ask again" }: { of: Message; word?: string }) {
  const [asking, setAsking] = useState(false), [problem, setProblem] = useState("")
  async function ask() {
    if (asking) return
    setAsking(true)
    setProblem("")
    try { await again(m.chat, m.id) } catch (e) { setProblem((e as Error).message) } finally { setAsking(false) }
  }
  return <><div className="buttons"><button className="button" aria-disabled={asking} onClick={() => void ask()}>{asking ? "Asking" : word}</button></div><p className="problem small" role="alert">{problem}</p></>
}
/** Under the last question, when the server stopped before it came to that one, or one of its files won’t come. */
export function Unanswered({ of }: { of: Message }) {
  const lost = of.from === "person" ? of.files?.filter((f) => f.state === "failed" || f.state === "gone") ?? [] : []
  if (lost.length) return <div className="ended"><Sign of="attention" /><div><p><b>This waits for you.</b><span className="muted">{lost.length === 1 ? `“${lost[0]!.name}” isn’t there to read.` : `${lost.length} of its files aren’t there to read.`} Add {lost.length === 1 ? "it" : "them"} again with a new message, or have this one answered without {lost.length === 1 ? "it" : "them"}.</span></p><Again of={of} word="Answer without" /></div></div>
  return <div className="ended"><Sign of="failed" /><div><p><b>This wasn’t answered.</b><span className="muted">Your message is saved. Nothing is asked again unless you say so.</span></p><Again of={of} /></div></div>
}

export const became = { queued: "It waits for its turn.", running: "It is working on it.", waiting: "It waits.", done: "It is done.", partly: "Part of it is done.", failed: "It didn’t get to the end.", stopped: "It was stopped." }
/** What Fenir says itself, such as what came of a task. What is only there for the bot isn't shown. */
export function Told({ of: m }: { of: Extract<Message, { from: "fenir" }> }) {
  const { card } = m, schedule = useStore(app, (a) => (card?.kind === "goal" ? a.data.chats[m.chat]?.task?.schedule : undefined))
  const bot = useStore(app, (a) => a.data.bots[a.data.chats[m.chat]?.bot ?? ""])
  if (card?.kind === "goal" || card?.kind === "told") return <article className="reply"><p className="reply-name"><b>{card.kind === "goal" ? "The task" : "Passed on from the chat"}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><Markdown text={m.text} live="" />{schedule && <a className="text-button" {...linkTo({ id: "soon", schedule })}>Its schedule</a>}</article>
  if (card?.kind === "found") return <article className="reply"><p className="reply-name"><b>What the check found</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <pre className="found" tabIndex={0} aria-label="What the check found">{m.text}</pre><details className="small"><summary>The command</summary><pre className="found">{card.command}</pre>{card.code !== null && <p className="muted">It ended with {card.code}.</p>}</details></article>
  if (card?.kind === "limit") return <article className="reply"><p className="reply-name"><b>Tasks</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><p>{m.text}</p>{(card.most !== undefined || card.now !== undefined) && <MoreTogether group={card.group} most={card.most} now={card.now} />}</article>
  if (card?.kind === "finding" || card?.kind === "question" || card?.kind === "answer") return <article className="reply">
    <p className="reply-name"><b>{card.title}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <p className="small muted">{card.kind === "question" ? "It asks this task:" : card.kind === "answer" ? "It answers this task:" : card.task === m.chat ? "It says that its finished work is wrong:" : "It found something:"}</p>
    <Markdown text={m.text} live="" />
  </article>
  if (card?.kind === "back") return <p className="remembered small muted"><Icon name="globe" size={16} /><span>You gave the browser back</span></p>
  if (card?.kind === "reminder") return <Came of={card} text={m.text} at={m.created} />
  if (card?.kind === "followed") return <article className="reply"><p className="reply-name"><b>{bot?.name}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><Markdown text={m.text} live="" />{m.did?.map((d, i) => d.kind === "schedule" && <SetBy key={i} of={d.schedule} bot={bot} />)}</article>
  if (card?.kind !== "task" && card?.kind !== "result") return null
  return <article className="reply">
    <p className="reply-name"><b>{card.title}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <p className="small muted">{card.why === "person" ? "It needs an answer from you. Write to it there." : card.why === "approval" ? "It asked you something first." : card.why === "unsaid" ? "It ended without saying whether all of it is done." : became[card.state]}</p>
    {m.text && <Markdown text={m.text} live="" />}
    {card.files && <MadeFiles of={card.files} />}
    {m.did?.map((d) => d.kind === "approval" && <Approval key={d.id} of={d} bot={bot} chat={card.task ?? m.chat} here="task" elsewhere />)}
    {card.kind === "result" && <Acts of={card} />}
    {(card.task !== null || (card.kind === "result" && card.schedule !== null)) && <div className="buttons links">{card.task !== null && <a className="text-button" {...linkToTask(card.task)}>Open the task</a>}
      {card.kind === "task" && card.task !== null && card.state === "done" && <button type="button" className="text-button" aria-label={say("Save as workflow: {title}", { title: card.title })} onClick={(e) => { send(card.task!, "/learn", ""); openTask(card.task!, e.currentTarget) }}>{say("Save as workflow")}</button>}
      {card.kind === "result" && card.schedule !== null && <a className="text-button" {...linkTo({ id: "soon", schedule: card.schedule })}>Its schedule</a>}</div>}
  </article>
}

/** Why the bot answers it without being asked: the person wanted that for this scheduled task. */
function Acts({ of }: { of: Resulted }) {
  const name = useStore(app, (a) => a.data.bots[of.for]?.name)
  return <p className="small muted">You wanted {name ?? "the bot"} to act on it: {of.act}</p>
}

/** `task`: whether it is in one, which goes on when someone writes to it. Not known until the chat is loaded. */
export const Reply = memo(function Reply({ of: m, bot, models, last, task, open }: { of: Answer; bot: Bot | undefined; models: Models | undefined; last: boolean; task: boolean | undefined; /** Whether the chat was before this came. */ open: RefObject<boolean> }) {
  const told = useStore(line, (l) => l.told), all = useRef<HTMLElement>(null)
  const first = useRef(true)
  const writing = m.state === "writing", came = useRef(writing || (last && sentAt.has(m.chat))) /* one can also be refused at once */, fresh = useRef(open.current), model = nameOf(models, m.model), end = ends[m.state], web = m.did?.find((d) => d.kind === "web"), count = tokens(m.count)
  useLayoutEffect(() => {
    if (!came.current) return
    pace(all.current!, first.current && !sentAt.has(m.chat))
    first.current = false
  }, [m.text])
  const queued = !!m.did?.some((d) => d.kind === "browsed" && d.queued), asks = !!m.did?.some((d) => (d.kind === "browsed" && d.yours) || d.kind === "approval" && d.of !== "resume" /* nothing waits for that */ && d.answer === "open")
  // Its last words finish their way in, and only then it is one text.
  const [settles, setSettles] = useState(writing)
  useEffect(() => {
    if (writing) { setSettles(true); return }
    // Not under someone’s selection or focus, which would be gone.
    const t = setInterval(() => { const s = getSelection(); if ((!s || s.isCollapsed || !s.containsNode(all.current!, true)) && !all.current!.contains(document.activeElement)) { clearInterval(t); setSettles(false) } }, 1200)
    return () => clearInterval(t)
  }, [writing])
  const card = useRef<HTMLDivElement>(null), { menu, below } = useMessageMenu({ bot: bot?.id, chat: m.chat, message: m.id, text: m.text, whose: "this answer" })
  useLayoutEffect(() => { if (came.current && end) rise(card.current) }, [end])
  return <article className="reply" ref={all} aria-busy={writing && m.problem === undefined /* or nobody hears why it waits */}>
    <p className="unseen">{bot?.name ?? "Fenir"}</p>
    {m.text && <Markdown text={m.text} live={writing ? "comes" : settles ? "settles" : ""} />}
    {m.did && <MadeFiles of={m.did.filter((d) => d.kind === "made")} />}
    {web && !writing && <Looked of={web} />}
    {m.did?.some((d) => d.kind === "command") && <Ran chat={m.chat} all={m.did.filter((d) => d.kind === "command")} />}
    {m.did?.map((d) => d.kind === "asks" ? !writing /* what it still does goes by what holds now */ && <Asks key={d.id} of={d} bot={bot} /> : d.kind === "approval" ? <Approval key={d.id} of={d} bot={bot} chat={m.chat} here={task ? "task" : "chat"} /> : d.kind === "browsed" ? writing && d.yours && bot ? <Yours key="browsed" chat={m.chat} bot={bot} /> : <p key="browsed" className="remembered small muted"><Icon name="globe" size={16} /><span>{writing ? "Uses its browser" : "Used its browser"}</span>{bot?.browser && last && <button type="button" className="text-button" onClick={() => openBrowser(m.chat)}>{writing ? "Watch" : "See the page"}</button>}</p> : d.kind === "edited" ? <Edited key="edited" of={d} writing={writing} task={task ? m.chat : undefined} /> : d.kind === "suggested" ? <Suggested key={d.id} of={d} bot={bot} /> : d.kind === "remembered" ? <RememberedBy key={d.memory} of={d} bot={bot} /> : d.kind === "skill-card" ? <SkillCard key={d.id} of={d} bot={bot} /> : d.kind === "forgot" && bot && <Forgot key={d.forget} bot={bot} forget={d.forget} count={d.count} until={d.until} undone={d.undone} />)}
    {m.did?.map((d) => d.kind === "left-out" && bot && <p key="left-out" className="small muted">{d.count === 1 ? "One important restriction" : `${d.count} important restrictions`} of yours didn’t fit beside this message, so {bot.name} may not have kept to {d.count === 1 ? "it" : "them"}. <a className="text-button" {...linkTo({ id: "memory", bot: bot.id })}>See what it remembers</a></p>)}
    {m.did?.map((d) => d.kind === "administered" && <p key={d.id} className="small muted">{administered(d)}</p>)}
    {m.did?.some((d) => d.kind === "skill") && <SkillsIn did={m.did} />}
    {/* One answer can do two things with the same one. They only ever come at the end. */}
    {m.did?.map((d, i) => d.kind === "schedule" && <SetBy key={i} of={d.schedule} bot={bot} />)}
    {m.did?.map((d, i) => d.kind === "task" && <p key={i} className="small muted">{became[d.state]} <a className="text-button" {...linkToTask(d.task)}>{d.title}</a></p>)}
    {end && <div className="ended" ref={card} role={came.current && end.sign === "failed" ? "alert" : undefined}>
      <Sign of={end.sign} />
      <div><p><b>{end.title(!m.text)}</b>{((task === false && end.more(!m.text)) || m.problem) && <span className="muted">{[m.state === "stopped" ? "" : m.problem, m.until && m.until > Date.now() ? `It can work again ${sameDay(m.until, Date.now()) ? "" : `on ${dateOf(m.until)} `}at ${timeOf(m.until)}.` : "", task === false ? end.more(!m.text) : ""].filter(Boolean).join(" ")}</span>}</p>
        {last && task !== undefined && m.state !== "too-long" && (task ? <p className="muted">Write to it to go on.</p> : <Again of={m} />)}</div>
    </div>}
    {writing && <Walker chat={m.chat} of={m.id} bot={bot} does={told ? "disconnected" : asks || m.problem !== undefined ? "attention" : queued || web?.now ? "working" : m.text ? "writing" : "thinking"} wrote={m.text !== ""} came={came.current && fresh.current}><Now asks={asks} lost={told} wrote={m.text !== ""} model={model} problem={m.problem} until={m.until} site={web?.now?.site} queued={queued} /></Walker>}
    {!writing && <div className="by"><p className={`small muted ${m.text ? "on-hover" : "" /* there is nothing to tab to */}`}><time dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time>{" "}<span>{[model, count].filter(Boolean).join(", ")}</span></p>{m.text && menu}</div>}
    {below}
  </article>
})
