// A bot's tasks: work it does by itself, each in a chat of its own. Beside a chat they are a list, on Home the open
// ones, and in a task itself one line says what it is doing and what it needs.
import { list, object, parseChat, parseNext, type Bot, type Chat, type Task } from "@fenir/protocol"
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import { rise } from "../motion.ts"
import { Sign, taskSays, useDoing } from "../status.tsx"
import { useList } from "../settings/lists.ts"
import { linkToTask, openChanges, panels, resize } from "../frame/panels.ts"
import { place } from "../places.ts"
import { useStore } from "../store.ts"
import { all as listed, say } from "../words.ts"
import { line } from "./connection.ts"
import { worksInCode } from "./code.tsx"
import { draft, keep } from "./drafts.ts"
import { Group, inGroups, WithOthers } from "./group.tsx"
import { limitAll, moreTasks, tasks as load, taskPages, type Limits } from "./load.ts"
import { Slide } from "./slide.tsx"
import { plain } from "./split.ts"
import { fits, Menu } from "./menu.tsx"
import { app, askMine, isTaskOf, messagesIn, Over, putChat, waitsFor } from "./state.ts"
import { dayOf, timeOf } from "./when.ts"

export type Has = Chat & { task: Task }
const isOne = (c: Chat): c is Has => c.kind === "task" && !!c.task
const isOpen = (c: Has) => c.task.ended === null
/** It goes on only once the person does something. */
export const needsYou = (t: Task) => t.state === "waiting" && t.why !== "model" && t.why !== "stopped-twice" && t.why !== "others" && t.why !== "event"
export const many = (n: number) => (n >= 1e6 ? `${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })} million` : n.toLocaleString("en-US"))

/** The open ones first, and among them those that need the person. The finished ones after them, the latest first. */
export function useTasks(bot?: string): Has[] {
  const chats = useStore(app, (a) => a.data.chats)
  return useMemo(() => {
    const rank = (c: Has) => (!isOpen(c) ? 2 : needsYou(c.task) ? 0 : 1)
    return Object.values(chats).filter(isOne).filter((c) => bot === undefined || isTaskOf(c, bot))
      .sort((x, y) => rank(x) - rank(y) || (isOpen(x) ? x.created - y.created : y.active - x.active) || (x.id < y.id ? 1 : -1))
  }, [chats, bot])
}

/** What a change of a task came to, for whoever is still here. `busy`: one is on its way. */
export function useAsk() {
  const [busy, setBusy] = useState(""), [problem, setProblem] = useState("")
  async function ask(what: string, f: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false
    setBusy(what)
    setProblem("")
    try { const x = await f(); if (x !== undefined) putChat(parseChat(object(x, "answer").chat)); return true } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message); return false } finally { setBusy("") }
  }
  return { busy, problem, ask }
}

/** One task. `by`: who does it, if it isn't the bot that the list is of. `more`: what stands under it. */
export function TaskRow({ chat, by, here = false, more }: { chat: Has; by?: string | undefined; here?: boolean; more?: ReactNode }) {
  const now = useDoing(chat.id), s = now.doing === "idle" ? taskSays(chat.task) : now, words = plain(chat.task.last ?? "") || (isOpen(chat) ? plain(chat.task.goal.slice(0, 200)) : "")
  return <li><a {...linkToTask(chat.id)} {...(here ? { "aria-current": "page" as const, "data-here": "" } : {})}>
    <Sign of={s.doing} /><b>{chat.title}</b>
    {by && <span className="small muted whose">{by}</span>}
    <span className="status" data-s={s.doing}><span className={(s.doing === "done" || s.doing === "unread") && chat.task.state === "done" ? "unseen" : ""}>{s.words}</span>{!isOpen(chat) && <span className="when">{dayOf(chat.active, true)}</span>}</span>
    <span className="last muted">{words}</span>
  </a>{more}</li>
}

/** Beside a chat: all of its bot's, whichever chat they came from, also what another bot does for it. */
export function Tasks({ chat, bot }: { chat: Chat; bot: Bot }) {
  const all = useTasks(bot.id), bots = useStore(app, (a) => a.data.bots), page = useStore(taskPages, (p) => p[bot.id]), told = useStore(line, (l) => l.told), [words, setWords] = useState(""), [adds, setAdds] = useState(() => !!draft(startOf(bot))), [getting, setGetting] = useState(false), adder = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!page) void load(bot.id) }, [bot.id, !page])
  const find = words.trim(), found = useFound(bot.id, find), here = all.filter((c) => fits(find, `${c.title} ${c.task.goal} ${c.task.last ?? ""}`)).map((c) => c.id)
  const shown = find ? all.filter((c) => found?.all.includes(c.id) || here.includes(c.id)) : all
  // Those for one thing are one line, where the first of them would stand. In a search each stands by itself.
  const lines = find ? shown.map((c) => [c]) : inGroups(shown), open = lines.filter((g) => g.some(isOpen)), ended = lines.filter((g) => !g.some(isOpen))
  const row = (c: Has, more?: ReactNode) => <TaskRow key={c.id} chat={c} by={c.bot === bot.id ? undefined : bots[c.bot]?.name} here={c.id === chat.id} more={more} />
  const rows = (some: Has[][]) => <ul className="rows tasks">{some.map((g) => (g.length === 1 ? row(g[0]!) : <Group key={g[0]!.task.group} id={g[0]!.task.group!} all={g} here={chat.id} row={row} />))}</ul>
  const shut = () => { flushSync(() => setAdds(false)); requestAnimationFrame(() => adder.current?.focus()) }
  return <div className="about">
    <div className="known-top">
      <div className="find"><Icon name="look" size={18} /><input className="input" type="search" aria-label={`Search ${bot.name}’s tasks`} placeholder="Search" value={words} autoComplete="off" onChange={(e) => setWords(e.target.value)} /></div>
      <button type="button" className="button" ref={adder} aria-expanded={adds} onClick={() => setAdds(!adds)}><Icon name="plus" size={16} />New task</button>
    </div>
    {adds && <Start from={chat.kind === "task" ? bot.chat : chat.id} bot={bot} onClose={shut} />}
    {open.length > 0 && <section><h3 className="label">Open</h3>{rows(open)}</section>}
    {ended.length > 0 && <section><h3 className="label">Finished</h3>{rows(ended)}</section>}
    {!shown.length && <p className="muted" role="status">{find ? (found || told ? `No task about “${find}”.` : "Searching") : page ? `None yet. ${bot.name} starts one when you ask for something that takes longer, and you can go on talking meanwhile.` : told ? "They haven’t been loaded on this device yet. They come when the connection is back." : "Loading"}</p>}
    {(find ? found?.next : page?.next) && <div><button type="button" className="button" aria-disabled={getting} onClick={() => { if (!getting) { setGetting(true); void (find ? found!.more() : moreTasks(bot.id)).finally(() => setGetting(false)) } }}>{getting ? "Loading" : "Show older ones"}</button></div>}
    {page && <LimitsOfAll now={page.limits} />}
  </div>
}
type Found = { words: string; all: string[]; next: string | null }
/** What the server finds, also in what was said in them, a page at a time. Undefined until it has answered for these words. Without a connection, what is here is looked through, and the server once it is back. */
function useFound(bot: string, words: string): Found & { more: () => Promise<void> } | undefined {
  const [found, setFound] = useState<Found>(), on = useStore(line, (l) => l.on), has = found?.words === words, now = useRef(words)
  now.current = words
  async function page(before?: string): Promise<void> {
    try {
      const x = await askMine("GET", `/v1/tasks?bot=${bot}&words=${encodeURIComponent(words)}${before === undefined ? "" : `&before=${before}`}`), some = list(object(x, "answer").tasks, "tasks", parseChat), next = parseNext(x)
      for (const c of some) putChat(c)
      if (now.current === words) setFound((f) => ({ words, next, all: [...(before !== undefined && f?.words === words ? f.all : []), ...some.map((c) => c.id)] }))
    } catch { /* it is asked again with the connection, or at a press */ }
  }
  useEffect(() => {
    if (!words || has) return
    const t = setTimeout(() => void page(), 200)
    return () => clearTimeout(t)
  }, [bot, words, on, has])
  return has ? { ...found, more: () => page(found.next!) } : undefined
}

const steps = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64], budgets = [1, 2, 4, 8, 16, 32, 64].map((n) => n * 1e6)
/** `all`, and what holds now if that is another one. */
const also = (all: number[], now: number | null) => (now === null || all.includes(now) ? all : [...all, now].sort((x, y) => x - y))
/** How many tokens something may use. `whose`: said after the number, for who doesn't see where this stands. */
export function Budget({ now, whose, side = "right", onChoose }: { now: number | null; whose: string; side?: "left" | "right"; onChoose: (most: number | null) => void }) {
  const shown = now === null ? "No limit" : `${many(now)} tokens`
  return <Menu side={side} label={`${shown}, change for ${whose}`} button={<><b>{shown}</b><Icon name="down" size={15} /></>} items={[...also(budgets, now).map((x) => ({ id: String(x), name: `${many(x)} tokens` })), { id: "none", name: "No limit" }]} chosen={now === null ? "none" : String(now)} onChoose={(x) => onChoose(x === "none" ? null : Number(x))} />
}
/** What holds for all of the person's tasks, whichever bot does them. */
function LimitsOfAll({ now }: { now: Limits }) {
  const { problem, ask } = useAsk(), [open, setOpen] = useState(false)
  const change = (to: Partial<Limits>, f: () => Promise<unknown>) => void ask("saving", async () => { await f(); limitAll(to) })
  const budget = (which: "one" | "together", says: string) => <><div className="small muted">{says}</div>
    <Budget now={now[which]} whose={which === "one" ? "a task on its own" : "tasks that belong together"} onChoose={(most) => change({ [which]: most }, () => askMine("PATCH", "/v1/tasks/budget", { [which]: most }))} /></>
  return <section><button type="button" className="quiet limits-of-all" aria-expanded={open} onClick={() => setOpen(!open)}><span>{say("Limits for tasks")}</span><b>{say("{n, number} at once", { n: now.atOnce })}</b><Icon name="down" size={15} /></button><Slide open={open}>{() => <div className="at-once"><div className="small muted">How many of all your tasks run. The others wait for their turn.</div>
    <Menu side="right" label={`${now.atOnce} at once, change`} button={<><b>{now.atOnce} at once</b><Icon name="down" size={15} /></>} items={also(steps, now.atOnce).map((x) => ({ id: String(x), name: String(x) }))} chosen={String(now.atOnce)} onChoose={(x) => change({ atOnce: Number(x) }, () => askMine("PUT", "/v1/tasks/at-once", { n: Number(x) }))} />
    {budget("together", "What tasks that belong together may use")}
    {budget("one", "What a task on its own may use")}
    <p className="small muted">At its limit a task waits with all that it did, and you are asked.</p></div>}</Slide>
    <p className="problem small" role="alert">{problem}</p></section>
}

/** What is written for a new task is kept on this device, so that Back or another chat takes nothing of it away. */
const startOf = (bot: Bot) => `new task ${bot.id}`, restOf = (bot: Bot) => `${startOf(bot)}, the rest`
/** What goes with it. The ID too, since it can be on its way already when its form closes, and is no second one then. */
type Rest = { id: string; from: string; repository: string }
function rest(bot: Bot, here: string): Rest {
  try { if (draft(startOf(bot))) { const { id, from, repository } = JSON.parse(draft(restOf(bot))) as Rest; return { id, repository, from: app.get().data.chats[from] ? from : here } } } catch { /* nothing was kept */ }
  return { id: newId(), from: here, repository: "" }
}
/** What a person starts themselves. The ID is made once, so that asking again after no answer starts no second one. */
function Start({ from: here, bot, onClose: shut }: { from: string; bot: Bot; onClose: () => void }) {
  const [was] = useState(() => rest(bot, here)), { from } = was, [goal, setGoal] = useState(() => draft(startOf(bot))), [task, setTask] = useState(was.id), { busy, problem, ask } = useAsk(), repositories = useList("repositories"), [picked, setPicked] = useState(was.repository), repository = repositories?.find((r) => r.id === picked), id = useId(), box = useRef<HTMLFormElement>(null), input = useRef<HTMLTextAreaElement>(null)
  const inWhich = repository?.name ?? (!picked ? "No repository" : repositories ? "One that was removed" : "Loading")
  const onClose = () => { keep(startOf(bot), ""); keep(restOf(bot), ""); shut() }
  const save = (goal: string, repository: string, id: string) => { setTask(id); keep(startOf(bot), goal); keep(restOf(bot), goal && JSON.stringify({ id, from, repository } satisfies Rest)) }
  useEffect(() => { if (goal) save(goal, picked, task); rise(box.current); input.current?.focus() }, [])
  async function start(e?: React.FormEvent) {
    e?.preventDefault()
    if (goal.trim() && await ask("starting", () => askMine("POST", "/v1/tasks", { id: task, from, goal, ...(picked ? { repository: picked } : {}) /* the server says so if it is gone */ })) && rest(bot, here).id === task /* or something else is written there by now */) onClose()
  }
  return <form className="fact" ref={box} onSubmit={(e) => void start(e)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose() } }}>
    <label htmlFor={id} className="label">What {bot.name} should do</label>
    <textarea id={id} ref={input} className="input" rows={3} maxLength={8000} readOnly={!!busy} value={goal} placeholder="Find a week in Portugal in May that fits our budget" aria-describedby={`${id}more`} onChange={(e) => { setGoal(e.target.value); save(e.target.value, picked, newId()) }} />
    <p className="small muted" id={`${id}more`}>It gets only what you write here, and none of this chat.{picked && " It works in a copy, on a branch of its own."}</p>
    {(!!repositories?.length || picked) && <div className="in-repository"><span className="small muted">Works in</span><Menu side="left" label={`${inWhich}, change`} button={<><b>{inWhich}</b><Icon name="down" size={15} /></>} items={[{ id: "", name: "No repository" }, ...(repositories ?? []).map((r) => ({ id: r.id, name: r.name }))]} chosen={picked} onChoose={(x) => { if (busy) return; /* as with the words: it is on its way with what was chosen */ setPicked(x); save(goal, x, newId()) }} /></div>}
    <div className="buttons"><button className="button first" aria-disabled={!goal.trim() || !!busy}>{busy ? "Starting" : "Start"}</button><button type="button" className="button quiet-button" onClick={onClose}>Cancel</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </form>
}

const stopIt = (chat: string) => askMine("POST", `/v1/tasks/${chat}/stop`), more = 2_000_000
/** Under what Fenir says when the tasks for one thing have used all that they may use together. */
export function MoreTogether({ group, most, now }: { group: string; most?: number | undefined; now?: number | null | undefined }) {
  const { problem, ask, busy } = useAsk()
  const allow = (what: string, most: number | null) => void ask(what, async () => { await askMine("PATCH", `/v1/groups/${group}`, { most }) })
  if (most === undefined) return <><div className="budget small muted">They go on, and may use together <Budget now={now ?? null} whose="these tasks" side="left" onChoose={(n) => allow("other", n)} /></div><p className="problem small" role="alert">{problem}</p></>
  return <><div className="buttons"><button type="button" className="button first" aria-disabled={!!busy} onClick={() => allow("more", most + more)}>{busy === "more" ? "Allowing" : `Allow ${many(more)} more`}</button><button type="button" className="button" aria-disabled={!!busy} onClick={() => allow("all", null)}>{busy === "all" ? "Allowing" : "No limit"}</button></div><p className="problem small" role="alert">{problem}</p></>
}
const isFull = (t: { most: number | null; used: number }) => t.most !== null && t.used >= t.most
const useHelped = (task: string) => useStore(app, (a) => Object.values(a.data.chats).some((c) => c.task?.from === task))
/** In a task, above the box to write in: what it is doing and what it needs. */
export function TaskLine({ chat }: { chat: Has }) {
  const { task: t } = chat, at = useStore(place), now = useDoing(chat.id), s = t.ended === null && now.doing !== "idle" ? now : taskSays(t), { busy, problem, ask } = useAsk(), page = useStore(taskPages, (p) => p[chat.bot]), files = useStore(app, (a) => waitsFor(messagesIn(a, chat.id)) > 0), sees = useStore(panels, (p) => p.open === "changes" && p.task === undefined && at.id === "chat" && at.chat === chat.id)
  const own = t.most, full = t.state === "waiting" && isFull(t), helped = useHelped(chat.id), lead = useStore(app, (a) => a.data.chats[t.from]?.task), ofLead = t.why === "limit" && !full && !!lead && isFull(lead), together = t.why === "limit" && !full && !ofLead, needs = useStore(app, (a) => listed((t.needs ?? []).map((id) => a.data.chats[id]?.title ?? say("Another task")))), others = useStore(app, (a) => (t.waits ?? []).map((id) => a.data.chats[id]).map((c) => (c ? `“${c.title}”` : "another one")).join(", "))
  const says = t.state === "queued" ? files ? "It begins once its files are here." : `It begins when another one is finished.${page ? ` ${page.limits.atOnce} run at once.` : ""}`
    : t.state === "waiting" ? (t.why === "person" ? "Write to it, and it goes on." : t.why === "approval" ? "It asked something above, and goes on when you answer." : t.why === "browser" ? "You have its browser. It goes on once you give that back." : full ? `It has used ${many(t.used)} tokens${helped ? " with its helpers" : ""}, and may use ${many(own ?? t.used)}.` : t.why === "others" ? t.begun ? `It goes on once it has heard from these: ${others}.` : `It begins once these have ended: ${others}.` : t.why === "event" ? `It goes on by itself once this has happened: ${(t.expects ?? []).join(", ")}.` : ofLead ? "The task that it helps has used all that it may use. You can allow more there." : together ? "The tasks for this have used all that they may use together. You can allow more in the chat it belongs to." : t.why === "model" ? `Its model can’t be used now.${t.until && t.until > Date.now() ? ` It tries again at ${timeOf(t.until)}.` : ""}` : t.until && t.until > Date.now() ? say("Fenir stopped unexpectedly more than once in the same step. It tries again at {time}.", { time: timeOf(t.until) }) : say("Fenir stopped unexpectedly more than once in the same step. It tries again in a moment."))
      : t.state === "stopped" ? "It goes on only if you write to it." : t.state === "partly" && t.why === "unsaid" ? "It ended without saying whether all of it is done." : t.why === "before" ? t.can ? say("What it needed is done now, so it can begin.") : t.needs?.length ? say("{n, plural, one {It can’t begin yet, because “{names}” isn’t done.} other {It can’t begin yet, because these aren’t done: {names}.}}", { n: t.needs.length, names: needs }) : say("It never began, because a task that it needed is deleted.") : ""
  return <div className="task-line"><p role="status"><span className="status" data-s={s.doing}><Sign of={s.doing} />{s.words}</span>{says && <span className="small muted">{says}</span>}</p>
    <div className="buttons">
      {worksInCode(chat) && <button type="button" className="button" data-panel="changes" aria-expanded={sees} onClick={() => (sees ? resize({ open: "" }, false) : openChanges(chat.id))}>Changes</button>}
      {(t.why === "others" || t.why === "before") && <button type="button" className="button" aria-disabled={!!busy} onClick={() => void ask("begin", () => askMine("POST", `/v1/tasks/${chat.id}/begin`))}>{t.begun ? busy === "begin" ? "Going on" : "Go on without them" : busy === "begin" ? "Beginning" : "Begin now"}</button>}
      {t.why === "event" && <button type="button" className="button" aria-disabled={!!busy} onClick={() => void ask("begin", () => askMine("POST", `/v1/tasks/${chat.id}/begin`))}>{busy === "begin" ? "Going on" : "Go on without it"}</button>}
      {t.state === "waiting" && (t.why === "stopped-twice" || (t.why === "model" && t.until)) && <button type="button" className="button" aria-disabled={!!busy} onClick={() => void ask("begin", () => askMine("POST", `/v1/tasks/${chat.id}/begin`))}>{say("Try now")}</button>}
      {full && own !== null && <><button type="button" className="button first" aria-disabled={!!busy} onClick={() => void ask("more", () => askMine("PATCH", `/v1/tasks/${chat.id}`, { most: Math.max(own, t.used) + more }))}>{busy === "more" ? "Allowing" : `Allow ${many(more)} more`}</button>
        <button type="button" className="button" aria-disabled={!!busy} onClick={() => void ask("all", () => askMine("PATCH", `/v1/tasks/${chat.id}`, { most: null }))}>{busy === "all" ? "Allowing" : "No limit"}</button></>}
      {t.ended === null && <button type="button" className="button" aria-disabled={!!busy} onClick={() => void ask("stop", () => stopIt(chat.id))}>{busy === "stop" ? "Stopping" : "Stop the task"}</button>}
    </div>
    <p className="problem small" role="alert">{problem}</p></div>
}
/** In the profile beside a task. */
export function AboutTask({ chat }: { chat: Has }) {
  const { task: t } = chat, { problem, ask } = useAsk(), own = t.most, helped = useHelped(chat.id)
  return <section><h2 className="label">What it was asked to do</h2><p className="goal">{t.goal}</p>
    {t.code && <p className="small muted">It works in {t.code.name}, on the branch {t.code.branch}.</p>}
    <p className="small muted">It has used {many(t.used)} tokens{helped && " with its helpers"}. What a provider had saved counts a tenth.</p>
    {t.group && <WithOthers chat={chat} group={t.group} />}
    <div className="budget small muted">{t.group ? "By itself it may" : "It may"} use <Budget now={own} whose="this task" side="left" onChoose={(most) => void ask("budget", () => askMine("PATCH", `/v1/tasks/${chat.id}`, { most }))} /></div>
    <p className="problem small" role="alert">{problem}</p></section>
}
export { isOne as isTask, isOpen }
