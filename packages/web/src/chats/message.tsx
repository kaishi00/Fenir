// One message. A person's stands in a bubble, and a bot's answer on the page itself.
import type { AddedFile, Bot, Count, Message, Models, Resulted, Task } from "@fenir/protocol"
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { WithIt } from "../files/files.tsx"
import { MadeFiles } from "../files/made.tsx"
import { move, rise } from "../motion.ts"
import { linkTo } from "../places.ts"
import { linkToTask, openTask } from "../frame/panels.ts"
import { useStore } from "../store.ts"
import { forward, say } from "../words.ts"
import { Sign, taskSays, type Doing } from "../status.tsx"
import { Icon } from "../icon.tsx"
import { administered } from "./administers.tsx"
import { Approval } from "./approval.tsx"
import { Pop, through } from "./menu.tsx"
import { Asks } from "./asks.tsx"
import { Ran } from "./ran.tsx"
import { Edited } from "./code.tsx"
import { openBrowser, Yours } from "./browser.tsx"
import { line } from "./connection.ts"
import { bringBack } from "./back.ts"
import { flights, fly, pace, pour } from "./flow.ts"
import { Looked } from "./looked.tsx"
import { DidIt, didSay, Doing as Does, lastTold, Past, saysNow, Steps, toldIn } from "./work.tsx"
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
  return <><div className="mine"><time className="on-hover small muted" dateTime={new Date(at).toISOString()}>{timeOf(at)}</time>{text.trim() && menu}<div className="mine-in" ref={all}>{files && <WithIt files={files} />}{text.trim() ? <p className="said" ref={bubble} data-words={text} data-kept={kept ? "" : undefined}><span className="unseen">{say("You:", "before what the person wrote")} </span>{text}</p> : <span className="unseen">{say("You added this")}</span>}</div></div>{skills && <With skills={skills} />}{below}</>
})

/** Under a message that is still on its way. */
export function Way({ of: u }: { of: Unsent }) {
  const told = useStore(line, (l) => l.told), only = useStore(unkept)
  // Most are there sooner than anyone reads that they are on their way.
  const [slow, setSlow] = useState(() => Date.now() - u.created > 400)
  useEffect(() => { if (slow) return; const t = setTimeout(() => setSlow(true), 400); return () => clearTimeout(t) }, [slow])
  if (u.how === "refused") return <div className="not-sent" role="alert">
    <p><b>{say("Not sent.")}</b> <span className="muted">{u.why}</span></p>
    <div className="buttons">
      <button className="button quiet-button" onClick={() => bringBack(u.id)}>{say("Take it back")}</button>
      <button className="button first" onClick={() => tryAgain(u.id)}>{say("Try again")}</button>
    </div>
  </div>
  if (!slow && !told && !only && u.how !== "unsure") return null
  const words = u.how === "unsure" ? (told ? say("Not confirmed yet") : say("Checking whether it arrived")) : told ? say("Waits for the connection") : say("Sending", "a message")
  return <p className="way small muted" role="status">{words}{only && <>. {say("Keep this page open: this browser can’t save it")}</>}</p>
}

/** Counted, estimated and not known are never mixed up. */
export function tokens(c: Count | undefined): string {
  if (!c) return ""
  if (c.kind === "unknown") return say("tokens not known")
  const n = c.tokens.input + c.tokens.output
  return c.kind === "final" ? say("{n, plural, one {# token} other {# tokens}}", { n }) : say("{n, plural, one {at least about # token} other {at least about # tokens}}", { n })
}

type Answer = Extract<Message, { from: "model" }>
const ends: Partial<Record<Answer["state"], { sign: Doing; title: (empty: boolean) => string; more: (empty: boolean) => string }>> = {
  stopped: { sign: "stopped", title: (empty) => (empty ? say("Stopped before it wrote anything.") : say("Stopped. What was written stays.")), more: () => "" },
  interrupted: { sign: "failed", title: () => say("The answer was cut off."), more: (empty) => empty ? say("Nothing is asked again unless you say so.") : say("What arrived is saved. Nothing is asked again unless you say so.") },
  failed: { sign: "failed", title: () => say("There’s no answer."), more: () => say("Your message is saved.") },
  "too-long": { sign: "idle", title: () => say("The answer reached the longest this model can write."), more: () => "" },
}

/** What a model does while it uses no tool. */
const now = {
  doing: { doing: "thinking", says: (model: string) => say("{model} is thinking", { model }) }, writes: { doing: "writing", says: (model: string) => say("{model} is writing", { model }) },
  asks: { doing: "attention", says: (model: string) => say("{model} is waiting for your answer", { model }) }, lost: { doing: "disconnected", says: () => say("No connection. The answer goes on, and you’ll see it when it’s back.") },
} as const
const states = { doing: { doing: "thinking", words: "" }, writes: { doing: "writing", words: "" }, asks: { doing: "attention", words: "" }, lost: { doing: "disconnected", words: "" } } as const // the same ones each time
/** While its model can't be asked. */
function Waits({ problem, until }: { problem: string; until: number | undefined }) {
  return <p className="now small muted" role="status"><Sign of="attention" /><span>{problem} {until === undefined || until < Date.now() + 60_000 ? say("It tries again in a moment.") : sameDay(until, Date.now()) ? say("It tries again at {time}.", { time: timeOf(until) }) : say("It tries again on {day} at {time}.", { day: dateOf(until), time: timeOf(until) })}</span></p>
}
function Again({ of: m, word = say("Ask again") }: { of: Message; word?: string }) {
  const [asking, setAsking] = useState(false), [problem, setProblem] = useState("")
  async function ask() {
    if (asking) return
    setAsking(true)
    setProblem("")
    try { await again(m.chat, m.id) } catch (e) { setProblem((e as Error).message) } finally { setAsking(false) }
  }
  return <><div className="buttons"><button className="button" aria-disabled={asking} onClick={() => void ask()}>{asking ? say("Asking", "a bot again") : word}</button></div><p className="problem small" role="alert">{problem}</p></>
}
/** Under the last question, when the server stopped before it came to that one, or one of its files won’t come. */
export function Unanswered({ of }: { of: Message }) {
  const lost = of.from === "person" ? of.files?.filter((f) => f.state === "failed" || f.state === "gone") ?? [] : []
  if (lost.length) return <div className="ended"><Sign of="attention" /><div><p><b>{say("This waits for you.")}</b><span className="muted">{lost.length === 1 ? say("“{file}” isn’t there to read. Add it again with a new message, or have this one answered without it.", { file: lost[0]!.name }) : say("{n, plural, one {# of its files isn’t there to read. Add it again with a new message, or have this one answered without it.} other {# of its files aren’t there to read. Add them again with a new message, or have this one answered without them.}}", { n: lost.length })}</span></p><Again of={of} word={say("Answer without")} /></div></div>
  return <div className="ended"><Sign of="failed" /><div><p><b>{say("This wasn’t answered.")}</b><span className="muted">{say("Your message is saved. Nothing is asked again unless you say so.")}</span></p><Again of={of} /></div></div>
}

export const became = { queued: () => say("It waits for its turn."), running: () => say("It is working on it."), waiting: () => say("It waits."), done: () => say("It is done."), partly: () => say("Part of it is done."), failed: () => say("It didn’t get to the end."), stopped: () => say("It was stopped.") }
/** What Fenir says itself, such as what came of a task. What is only there for the bot isn't shown. */
export function Told({ of: m }: { of: Extract<Message, { from: "fenir" }> }) {
  const { card } = m, schedule = useStore(app, (a) => (card?.kind === "goal" ? a.data.chats[m.chat]?.task?.schedule : undefined))
  const bot = useStore(app, (a) => a.data.bots[a.data.chats[m.chat]?.bot ?? ""])
  if (card?.kind === "goal" || card?.kind === "told") return <article className="reply"><p className="reply-name"><b>{card.kind === "goal" ? say("The task") : say("Passed on from the chat")}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><Markdown text={m.text} live="" />{schedule && <a className="text-button" {...linkTo({ id: "soon", schedule })}>{say("Its schedule")}</a>}</article>
  if (card?.kind === "found") return <article className="reply"><p className="reply-name"><b>{say("What the check found")}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <pre className="found" tabIndex={0} aria-label={say("What the check found")}>{m.text}</pre><details className="small"><summary>{say("The command")}</summary><pre className="found">{card.command}</pre>{card.code !== null && <p className="muted">{say("It ended with {code}.", { code: String(card.code) })}</p>}</details></article>
  if (card?.kind === "limit") return <article className="reply"><p className="reply-name"><b>{say("Tasks", "of a bot")}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><p>{m.text}</p>{(card.most !== undefined || card.now !== undefined) && <MoreTogether group={card.group} most={card.most} now={card.now} />}</article>
  if (card?.kind === "finding" || card?.kind === "question" || card?.kind === "answer") return <article className="reply">
    <p className="reply-name"><b>{card.title}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <p className="small muted">{card.kind === "question" ? say("It asks this task:") : card.kind === "answer" ? say("It answers this task:") : card.task === m.chat ? say("It says that its finished work is wrong:") : say("It found something:")}</p>
    <Markdown text={m.text} live="" />
  </article>
  if (card?.kind === "event") return <article className="reply">
    <p className="reply-name"><b>{card.what}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p>
    <p className="small muted">{card.how === "came" ? say("This has happened.") : card.how === "late" ? say("This didn’t happen in time.") : card.how === "gone" ? say("Nothing comes from there any more.") : say("You didn’t want to wait for this.")}</p>
    {m.text && <Markdown text={m.text} live="" />}
    {card.whole && <p><a className="button small" href={`/v1/chats/${m.chat}/commands/${card.whole.id}/output`} download="output.txt" aria-label={say("Download all of it: {what}", { what: card.what })}>{say("Download all of it")}</a></p>}
  </article>
  if (card?.kind === "back") return <p className="remembered small muted"><Icon name="globe" size={16} /><span>{say("You gave the browser back")}</span></p>
  if (card?.kind === "long") return <article className="reply"><p className="reply-name"><b>{say("A check takes long")}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><p>{m.text}</p><a className="text-button" {...linkTo({ id: "soon", schedule: card.schedule })}>{say("Look at it")}</a></article>
  if (card?.kind === "reminder") return <Came of={card} text={m.text} at={m.created} />
  if (card?.kind === "followed") return <article className="reply"><p className="reply-name"><b>{bot?.name}</b><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time></p><Markdown text={m.text} live="" />{m.did?.map((d, i) => d.kind === "schedule" && <SetBy key={i} of={d.schedule} bot={bot} />)}</article>
  if (card?.kind !== "task" && card?.kind !== "result") return null
  const s = taskSays({ state: card.state, why: card.why } as Task)
  return <article className="reply came-of">
    <div className="reply-name"><Sign of={s.doing} />{card.task !== null ? <a className="to-task" {...linkToTask(card.task)}><b>{card.title}</b><Icon name="down" size={15} /></a> : <b>{card.title}</b>}<span className={s.doing === "done" && card.state === "done" ? "unseen" : "status"} data-s={s.doing}>{s.words}</span><time className="small muted" dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time>
      {card.kind === "task" && card.task !== null && card.state === "done" && <span className="more-of"><Pop button={<Icon name="more" size={18} />} label={say("More for “{title}”", { title: card.title })} side="right" kind="menu" look="little" inside={(shut) => <div role="menu" aria-label={say("More for “{title}”", { title: card.title })} onKeyDown={(e) => through(e, ".pick", "", () => {})}>
        <button type="button" className="pick" role="menuitem" onClick={(e) => { const from = e.currentTarget.closest("article")?.querySelector("a") ?? e.currentTarget; shut(); send(card.task!, "/learn", ""); openTask(card.task!, from) }}><Icon name="skill" />{say("Save as workflow")}</button>
      </div>} /></span>}</div>
    {card.why === "unsaid" && <p className="small muted">{say("It ended without saying whether all of it is done.")}</p>}
    {m.text && <Markdown text={m.text} live="" />}
    {card.files && <MadeFiles of={card.files} />}
    {m.did?.map((d) => d.kind === "approval" && <Approval key={d.id} of={d} bot={bot} chat={card.task ?? m.chat} here="task" elsewhere />)}
    {card.kind === "result" && <Acts of={card} />}
    {card.kind === "result" && card.schedule !== null && <div className="buttons links"><a className="text-button" {...linkTo({ id: "soon", schedule: card.schedule })}>{say("Its schedule")}</a></div>}
  </article>
}

/** Why the bot answers it without being asked: the person wanted that for this scheduled task. */
function Acts({ of }: { of: Resulted }) {
  const name = useStore(app, (a) => a.data.bots[of.for]?.name)
  return <p className="small muted">{name ? say("You wanted {bot} to act on it: {act}", { bot: name, act: of.act }) : say("You wanted the bot to act on it: {act}", { act: of.act })}</p>
}

/** `task`: whether it is in one, which goes on when someone writes to it. Not known until the chat is loaded. */
export const Reply = memo(function Reply({ of: m, bot, models, last, task, open }: { of: Answer; bot: Bot | undefined; models: Models | undefined; last: boolean; task: boolean | undefined; /** Whether the chat was before this came. */ open: RefObject<boolean> }) {
  const told = useStore(line, (l) => l.told), row = useRef<HTMLElement>(null)
  const first = useRef(true)
  const writing = m.state === "writing", came = useRef(writing || (last && sentAt.has(m.chat))) /* one can also be refused at once */, fresh = useRef(open.current), model = nameOf(models, m.model), end = ends[m.state], web = m.did?.find((d) => d.kind === "web"), count = tokens(m.count)
  useLayoutEffect(() => {
    if (!came.current) return
    pace(row.current!, first.current && !sentAt.has(m.chat))
    first.current = false
  }, [m.text])
  // What it says before it goes on working stands in the chat until something newer does. Then it is one of its steps.
  const all = toldIn(m), told1 = all.at(-1), says = saysNow(m) && !m.did?.some((d) => d.kind === "browsed" && d.queued), list = useId(), [steps, setSteps] = useState(false), [past, setPast] = useState<(typeof all)[number]>(), newest = useRef(told1), wasUp = useRef(false)
  if (newest.current?.from !== told1?.from) { if (writing && came.current && newest.current) setPast(all.find((t) => t.from === newest.current!.from)); newest.current = told1 }
  const did = m.work ? didSay(m.work, web?.pages.length ?? 0) : "", up = did !== "" && (!writing || says || wasUp.current || (m.said?.length ?? 0) > 2)
  wasUp.current = up
  // One that ended is among the steps, unless nobody knows how, or it never ran.
  const commands = m.did?.filter((d) => d.kind === "command").filter((c) => !m.work || (c.state !== "ended" && c.state !== "stopped")) ?? []
  const lost = told && writing, asks = !!m.did?.some((d) => (d.kind === "browsed" && d.yours) || d.kind === "approval" && d.of !== "resume" /* nothing waits for that */ && d.answer === "open"), does = lost ? "lost" : asks ? "asks" : says ? "writes" : "doing"
  const waits = writing && !lost && m.problem !== undefined
  // Its last words finish their way in, and only then it is one text.
  const [settles, setSettles] = useState(writing)
  useEffect(() => {
    if (writing) { setSettles(true); return }
    // Not under someone’s selection or focus, which would be gone.
    const t = setInterval(() => { const e = row.current, s = getSelection(); if (!e) return; /* it just left the page */ if ((!s || s.isCollapsed || !s.containsNode(e, true)) && !e.contains(document.activeElement)) { clearInterval(t); setSettles(false) } }, 1200)
    return () => clearInterval(t)
  }, [writing])
  const card = useRef<HTMLDivElement>(null), { menu, below } = useMessageMenu({ bot: bot?.id, chat: m.chat, message: m.id, text: lastTold(m), whose: "this answer" })
  useLayoutEffect(() => { if (came.current && end) rise(card.current) }, [end])
  return <article className="reply" ref={row} aria-busy={writing && m.problem === undefined /* or nobody hears why it waits */}>
    <p className="unseen">{bot?.name ?? "Fenir"}</p>
    {up && <DidIt of={m} words={did} live={came.current} open={steps} onOpen={() => setSteps(!steps)} list={list} />}
    {m.work && <Steps of={m} open={steps} id={list} shown={told1?.from} />}
    {past && past.from !== told1?.from && <Past key={past.from} of={past} onGone={() => setPast(undefined)} />}
    {told1 && <div className="its-words" key={told1.from} data-past={writing && !says ? "" : undefined}><Markdown text={told1.text} live={says && writing ? "comes" : settles ? "settles" : ""} /></div>}
    {m.did && <MadeFiles of={m.did.filter((d) => d.kind === "made")} />}
    {web && !writing && !m.work && <Looked of={web} />}
    {commands.length > 0 && <Ran chat={m.chat} all={commands} />}
    {m.did?.map((d) => d.kind === "asks" ? !writing /* what it still does goes by what holds now */ && <Asks key={d.id} of={d} bot={bot} /> : d.kind === "approval" ? <Approval key={d.id} of={d} bot={bot} chat={m.chat} here={task ? "task" : "chat"} /> : d.kind === "browsed" ? writing && d.yours && bot ? <Yours key="browsed" chat={m.chat} bot={bot} /> : <p key="browsed" className="remembered small muted"><Icon name="globe" size={16} /><span>{writing ? say("Uses its browser") : say("Used its browser")}</span>{bot?.browser && last && <button type="button" className="text-button" onClick={() => openBrowser(m.chat)}>{writing ? say("Watch", "a bot use its browser") : say("See the page")}</button>}</p> : d.kind === "edited" ? <Edited key="edited" of={d} writing={writing} task={task ? m.chat : undefined} /> : d.kind === "suggested" ? <Suggested key={d.id} of={d} bot={bot} /> : d.kind === "remembered" ? <RememberedBy key={d.memory} of={d} bot={bot} /> : d.kind === "skill-card" ? <SkillCard key={d.id} of={d} bot={bot} /> : d.kind === "forgot" && bot && <Forgot key={d.forget} bot={bot} forget={d.forget} count={d.count} until={d.until} undone={d.undone} />)}
    {m.did?.map((d) => d.kind === "left-out" && bot && <p key="left-out" className="small muted">{say("{n, plural, =1 {One important restriction of yours didn’t fit beside this message, so {bot} may not have kept to it.} one {# important restriction of yours didn’t fit beside this message, so {bot} may not have kept to it.} other {# important restrictions of yours didn’t fit beside this message, so {bot} may not have kept to them.}}", { n: d.count, bot: bot.name })} <a className="text-button" {...linkTo({ id: "memory", bot: bot.id })}>{say("See what it remembers")}</a></p>)}
    {m.did?.map((d) => d.kind === "administered" && <p key={d.id} className="small muted">{administered(d)}</p>)}
    {m.did?.some((d) => d.kind === "skill") && <SkillsIn did={m.did} />}
    {/* One answer can do two things with the same one. They only ever come at the end. */}
    {m.did?.map((d, i) => d.kind === "schedule" && <SetBy key={i} of={d.schedule} bot={bot} />)}
    {m.did?.map((d, i) => d.kind === "task" && <p key={i} className="small muted">{became[d.state]()} <a className="text-button" {...linkToTask(d.task)}>{d.title}</a></p>)}
    {end && <div className="ended" ref={card} role={came.current && end.sign === "failed" ? "alert" : undefined}>
      <Sign of={end.sign} />
      <div><p><b>{end.title(!m.text)}</b>{((task === false && end.more(!m.text)) || m.problem) && <span className="muted">{[m.state === "stopped" ? "" : m.problem, m.until && m.until > Date.now() ? sameDay(m.until, Date.now()) ? say("It can work again at {time}.", { time: timeOf(m.until) }) : say("It can work again on {date} at {time}.", { date: dateOf(m.until), time: timeOf(m.until) }) : "", task === false ? end.more(!m.text) : ""].filter(Boolean).join(" ")}</span>}</p>
        {last && task !== undefined && m.state !== "too-long" && (task ? <p className="muted">{say("Write to it to go on.")}</p> : <Again of={m} />)}</div>
    </div>}
    {writing && <Walker chat={m.chat} of={m.id} bot={bot} does={waits ? "attention" : does === "doing" && (m.work?.now?.tool || m.did?.some((d) => d.kind === "browsed" && d.queued)) ? "working" : states[does].doing} wrote={says} tool={(!waits && does === "doing" && m.work?.now?.tool) || null} came={came.current && fresh.current}>{waits ? <Waits problem={m.problem!} until={m.until} /> : <Does of={m} state={states[does]} words={now[does].says(model)} beads={!up} open={steps} onOpen={() => setSteps(!steps)} list={list} />}</Walker>}
    {!writing && <div className="by"><p className={`small muted ${m.text ? "on-hover" : "" /* there is nothing to tab to */}`}><time dateTime={new Date(m.created).toISOString()}>{timeOf(m.created)}</time>{" "}<span>{[model, count].filter(Boolean).join(", ")}</span></p>{m.text && menu}</div>}
    {below}
  </article>
})
