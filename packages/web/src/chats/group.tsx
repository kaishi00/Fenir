// Tasks that a bot started for one thing: one line in the list, which opens to each of them, what they wait for, what
// they told each other, and one message to several of them.
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { linkToTask } from "../frame/panels.ts"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import { rise } from "../motion.ts"
import { Sign, stateOf, type Doing } from "../status.tsx"
import { useStore } from "../store.ts"
import { all as listed, allOf, rich, say } from "../words.ts"
import { line } from "./connection.ts"
import { draft, keep } from "./drafts.ts"
import { group as load, groups, limitOf } from "./load.ts"
import { Slide } from "./slide.tsx"
import { app, askMine, type App } from "./state.ts"
import { Budget, isOpen, isTask, many, useAsk, type Has } from "./tasks.tsx"
import { dayOf, sameDay, timeOf, zoneHere } from "./when.ts"

/** One that helps another of them counts with that one. */
const helps = (c: Has, all: Has[]) => all.some((x) => x.id === c.task.from)
/** In the same order, and those of one group together where the first of them stands, in the order in which they were started. A helper comes right after the one that it helps. */
export function inGroups(all: Has[]): Has[][] {
  const at = new Map<string, Has[]>(), lines: Has[][] = []
  for (const c of all) {
    const g = c.task.group, has = g === null ? undefined : at.get(g)
    if (has) { has.push(c); continue }
    const one = [c]
    lines.push(one)
    if (g !== null) at.set(g, one)
  }
  return lines.flatMap((g) => {
    const own = g.filter((c) => !helps(c, g))
    return own.length < 2 ? g.map((c) => [c]) : [[...own.toSorted((x, y) => x.created - y.created).flatMap((c) => [c, ...g.filter((h) => h.task.from === c.id)])]]
  }).toSorted((x, y) => Math.min(...x.map((c) => all.indexOf(c))) - Math.min(...y.map((c) => all.indexOf(c))))
}

/** What the whole is doing is what one most wants to know of any of them. */
const first: Doing[] = ["attention", "disconnected", "working", "thinking", "writing", "waiting", "queued", "failed", "stopped", "unread", "done", "idle"]
function together(a: App, all: Has[], told: boolean): string {
  const open = all.filter(isOpen), states = (open.length ? open : all).map((c) => { const s = stateOf(a, c.id, told); return s.doing === "idle" ? { doing: "done" as const, words: "" } : s })
  const s = states.toSorted((x, y) => first.indexOf(x.doing) - first.indexOf(y.doing))[0]!
  return `${s.doing} ${s.doing === "attention" || s.doing === "disconnected" ? s.words : ""}`
}

/** `all`: at least two of them, and their helpers. `here`: the chat that the list stands beside. */
export function Group({ id, all, here, row }: { id: string; all: Has[]; here: string; row: (c: Has, more?: ReactNode) => ReactNode }) {
  const [open, setOpen] = useState(() => all.some((c) => c.id === here)), told = useStore(line, (l) => l.told), [doing, ...words] = useStore(app, (a) => together(a, all, told)).split(" "), own = all.filter((c) => !helps(c, all)), done = own.filter((c) => c.task.state === "done").length, inside = useId()
  const title = own.find((c) => c.task.topic)?.task.topic ?? listed(own.map((c) => c.title))
  return <li className="of-group"><button type="button" className="group-line" aria-expanded={open} aria-controls={inside} onClick={() => setOpen(!open)}>
    <Sign of={doing as Doing} /><b>{title}</b>
    <span className="status" data-s={doing}>{words.join(" ") && <span>{words.join(" ")}</span>}<span className="when">{done === own.length ? say("All {n, number} done", { n: done }) : say("{done, number} of {n, number} done", { done, n: own.length })}</span><Icon name="down" size={15} /></span>
  </button><Slide open={open} id={inside}>{() => <Inside id={id} all={all} own={own} row={row} />}</Slide></li>
}

function Inside({ id, all, own, row }: { id: string; all: Has[]; own: Has[]; row: (c: Has, more?: ReactNode) => ReactNode }) {
  const g = useStore(groups, (x) => x[id]), on = useStore(line, (l) => l.on), { problem, ask } = useAsk(), last = Math.max(...all.map((c) => c.n)), [tells, setTells] = useState(false), [writes, setWrites] = useState(() => !!draft(box(id))), [sent, setSent] = useState(""), [older, setOlder] = useState(false), writer = useRef<HTMLButtonElement>(null)
  // What they told each other comes with their steps, and a few of those at once are one look.
  useEffect(() => { const t = setTimeout(() => void load(id), groups.get()[id] ? 600 : 0); return () => clearTimeout(t) }, [id, last, on])
  const shut = (words = "") => { flushSync(() => { setWrites(false); setSent(words) }); writer.current?.focus() }
  return <div className="in-group">
    <ul className="rows tasks">{all.map((c) => row(c, <Needs chat={c} helps={all.find((x) => x.id === c.task.from)} />))}</ul>
    {g && <><div className="budget small muted">{rich("{n} tokens used. Limit: <b></b>", { n: many(g.used), b: () => <Budget now={g.most} whose={say("these tasks")} side="left" onChoose={(most) => void ask("budget", async () => { const now = limitOf((await askMine("PATCH", `/v1/groups/${id}`, { most }) as { group: unknown }).group); groups.set({ ...groups.get(), [id]: { ...groups.get()[id]!, ...now } }) })} /> })}</div><p className="problem small" role="alert">{problem}</p></>}
    {!!g?.told.length && <div><button type="button" className="quiet limits-of-all" aria-expanded={tells} onClick={() => setTells(!tells)}><span>{say("What they told each other")}</span><Icon name="down" size={15} /></button>
      <Slide open={tells}>{() => <><ul className="told-each-other">{g.told.map((m) => <li key={m.id}><p className="small muted">{said[m.kind](m.from === null ? say("A deleted task") : nameOf(all, m.from), nameOf(all, m.to))}, {sameDay(m.created, Date.now()) ? timeOf(m.created) : dayOf(m.created, true)}</p><p className="words">{m.text}</p></li>)}</ul>
        {g.next && <button type="button" className="button" aria-disabled={older} onClick={() => { if (!older) { setOlder(true); void load(id, true).finally(() => setOlder(false)) } }}>{older ? say("Loading", "while something comes from the server") : say("Show older ones")}</button>}</>}</Slide></div>}
    {writes ? <Write id={id} all={own} onClose={shut} /> : <div><button type="button" className="button" ref={writer} onClick={() => { setSent(""); setWrites(true) }}>{say("Write to several")}</button></div>}
    <p className="small muted" role="status">{sent}</p>
  </div>
}
const nameOf = (all: Has[], id: string) => all.find((c) => c.id === id)?.title ?? say("Another task")
const said = {
  finding: (from: string, to: string) => say("“{from}” told “{to}”", { from, to }),
  question: (from: string, to: string) => say("“{from}” asked “{to}”", { from, to }),
  answer: (from: string, to: string) => say("“{from}” answered “{to}”", { from, to }),
}

/** What one of them waits for, and how the rest goes on without that. */
function Needs({ chat, helps: of }: { chat: Has; helps: Has | undefined }) {
  const { task: t } = chat, { busy, problem, ask } = useAsk(), on = useStore(app, (a) => listed((t.waits ?? []).map((id) => a.data.chats[id]?.title ?? say("Another task")))), person = t.state === "waiting" && t.why === "person", others = t.state === "waiting" && t.why === "others", blocked = t.why === "before", needs = useStore(app, (a) => listed((t.needs ?? []).map((id) => a.data.chats[id]?.title ?? say("Another task"))))
  const press = (what: "begin" | "without", words: string) => <button type="button" className="text-button" aria-disabled={!!busy} aria-label={say("{button}: “{name}”", { button: words, name: chat.title })} onClick={() => void ask(what, () => askMine("POST", `/v1/tasks/${chat.id}/${what}`))}>{words}</button>
  if (!of && !person && !others && !blocked && !problem) return null
  return <div className="needs small muted">
    {of && <span>{say("Helps “{name}”", { name: of.title })}</span>}
    {others && <><span>{say("{n, plural, one {Waits for “{names}”} other {Waits for these: {names}}}", { n: t.waits?.length ?? 1, names: on })}</span>{press("begin", t.begun ? say("Go on without them") : say("Begin now"))}</>}
    {blocked && <>{!!t.needs?.length && <span>{say("{n, plural, one {Needs “{names}”} other {Needs these: {names}}}", { n: t.needs.length, names: needs })}</span>}{press("begin", say("Begin now"))}</>}
    {person && !of && press("without", say("Go on without it"))}
    <span className="problem" role="alert">{problem}</span>
  </div>
}

const box = (id: string) => `group ${id}`
/** The same words to some of them, or all. The IDs are made once for the same words, so that asking again after no answer says nothing twice. */
function Write({ id, all, onClose }: { id: string; all: Has[]; onClose: (said?: string) => void }) {
  const [text, setText] = useState(() => draft(box(id))), [to, setTo] = useState(() => all.filter(isOpen).map((c) => c.id)), ids = useRef(new Map<string, string>()), { busy, problem, ask } = useAsk(), form = useRef<HTMLFormElement>(null), input = useRef<HTMLTextAreaElement>(null), name = useId(), chosen = all.filter((c) => to.includes(c.id))
  useEffect(() => { rise(form.current); input.current?.focus() }, [])
  const close = (said?: string) => { keep(box(id), ""); onClose(said) }
  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim() || !chosen.length) return
    const idOf = (task: string) => { const has = ids.current.get(task) ?? newId(); ids.current.set(task, has); return has }
    if (await ask("sending", async () => { await askMine("POST", `/v1/groups/${id}/messages`, { text, zone: zoneHere(), to: chosen.map((c) => ({ task: c.id, id: idOf(c.id) })) }) })) close(say("{n, plural, one {Sent to “{names}”.} other {Sent to these: {names}.}}", { n: chosen.length, names: listed(chosen.map((c) => c.title)) }))
  }
  return <form className="fact" ref={form} onSubmit={(e) => void send(e)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close() } }}>
    <label htmlFor={name} className="label">{say("Message to several tasks")}</label>
    <textarea id={name} ref={input} className="input" rows={2} value={text} readOnly={!!busy} onChange={(e) => { setText(e.target.value); keep(box(id), e.target.value); ids.current.clear() }} />
    <fieldset className="ticks"><legend className="small muted">{say("Who gets it")}</legend>{all.map((c) => <label key={c.id}><input type="checkbox" checked={to.includes(c.id)} disabled={!!busy} onChange={(e) => setTo(e.target.checked ? [...to, c.id] : to.filter((x) => x !== c.id))} /><span>{c.title}</span></label>)}</fieldset>
    <div className="buttons"><button className="button first" aria-disabled={!text.trim() || !chosen.length || !!busy}>{busy ? say("Sending", "a chat's or task's state") : say("Send", "a button")}</button><button type="button" className="button quiet-button" onClick={() => close()}>{say("Cancel", "a button")}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </form>
}

/** In what is known about one of them: the others, by name. */
export function WithOthers({ chat, group }: { chat: Has; group: string }) {
  const chats = useStore(app, (a) => a.data.chats), others = Object.values(chats).filter(isTask).filter((c) => c.task.group === group && c.id !== chat.id).toSorted((x, y) => x.created - y.created)
  if (!others.length) return <p className="small muted">{say("It counts with the others that its bot started for the same thing.")}</p>
  return <p className="small muted with-others">{rich("It belongs together with <others></others>, and its tokens count with theirs.", { others: () => allOf(others.map((c) => <a key={c.id} {...linkToTask(c.id)}>{c.title}</a>)) })}</p>
}
