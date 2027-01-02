// What a bot does for an answer. While it works: what it is doing beside its face, and what it has done so far. Afterwards one line
// above the answer. Both open to every step, in the order in which they happened.
import { parseSteps, type AnswerStep, type Did, type Message, type Work } from "@fenir/protocol"
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Icon } from "../icon.tsx"
import { calm, move } from "../motion.ts"
import { Sign, useSteady, type State } from "../status.tsx"
import { Found, siteOf } from "./looked.tsx"
import { Markdown } from "./markdown.tsx"
import { One, over, type Command } from "./ran.tsx"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"
import { localeNow, number, say } from "../words.ts"

type Answer = Extract<Message, { from: "model" }>
type Told = { from: number; text: string }

/** Each thing that it said, without those that are empty. While it works, the last one may become the answer. */
export function toldIn({ text, said }: Answer): Told[] {
  const at = said?.length ? said : [0]
  return at.map((from, i) => ({ from, text: text.slice(from, at[i + 1] === undefined ? undefined : at[i + 1]! - 2) })).filter((t) => t.text.trim())
}
/** What came last of what it said: the answer, once it is done. */
export const lastTold = (m: Message): string => (m.from === "model" ? toldIn(m).at(-1)?.text ?? "" : m.text)
/** Whether it is saying something now, rather than working on after it did. */
export const saysNow = ({ text, said }: Answer): boolean => text.slice(said?.at(-1) ?? 0).trim() !== ""

type Icons = Parameters<typeof Icon>[0]["name"]
type Kind = { icon: Icons; now: () => string; did: () => string; failed: () => string }
const other: Kind = { icon: "gear", now: () => say("Working on it"), did: () => say("Worked on it"), failed: () => say("This didn’t work") }
const kinds: Record<string, Kind> = {
  search_web: { icon: "look", now: () => say("Searching the web"), did: () => say("Searched the web"), failed: () => say("This search didn’t work") },
  browser: { icon: "globe", now: () => say("Using the browser"), did: () => say("Used the browser"), failed: () => say("This didn’t work in the browser") },
  run: { icon: "prompt", now: () => say("Running a command"), did: () => say("Ran a command"), failed: () => say("This command didn’t work") },
  make_file: { icon: "file", now: () => say("Making a file"), did: () => say("Made a file"), failed: () => say("This file wasn’t made") },
  end_task: { icon: "split", now: () => say("Saying how far the task is"), did: () => say("Said how far the task is"), failed: () => say("The task couldn’t end yet") },
  start_task: { icon: "split", now: () => say("Starting a task"), did: () => say("Started a task"), failed: () => say("This task wasn’t started") },
  tasks: { icon: "split", now: () => say("Looking at the tasks"), did: () => say("Looked at the tasks"), failed: () => say("This didn’t work with the tasks") },
  search_memory: { icon: "keep", now: () => say("Searching its memory"), did: () => say("Searched its memory"), failed: () => say("It couldn’t search its memory") },
  remember: { icon: "keep", now: () => say("Remembering something"), did: () => say("Used its memory"), failed: () => say("It couldn’t remember this") },
  reminder: { icon: "bell", now: () => say("Working on a reminder"), did: () => say("Worked on a reminder"), failed: () => say("This didn’t work with the reminder") },
  come_back: { icon: "again", now: () => say("Saving a follow-up"), did: () => say("Saved a follow-up"), failed: () => say("This follow-up wasn’t saved") },
  start_help: { icon: "split", now: () => say("Starting work"), did: () => say("Started work"), failed: () => say("This work wasn’t started") },
  finish: { icon: "chats", now: () => say("Finishing the check"), did: () => say("Finished the check"), failed: () => say("This check didn’t finish") },
}
/** Fenir's own short name for a text it keeps, such as a long page that was opened before. It tells a person nothing. */
const isCode = (of: string | null): boolean => of !== null && /^f-[\da-z]{8}$/i.test(of.trim())
/** `of`: what it reads, an address or the name of a file. */
function kindOf(tool: string, of: string | null): Kind {
  if (tool !== "read") return Object.hasOwn(kinds, tool) ? kinds[tool]! : other
  if (isCode(of)) return { icon: "file", now: () => say("Reading a saved text"), did: () => say("Read a saved text"), failed: () => say("This text didn’t open") }
  const site = of === null ? undefined : siteOf(of)
  return site === undefined ? { icon: "file", now: () => say("Reading a file"), did: () => say("Read a file", "what a bot did"), failed: () => say("This file didn’t open") } : { icon: "globe", now: () => say("Reading {site}", { site }), did: () => say("Read a page on {site}", { site }), failed: () => say("This page didn’t open") }
}

function time(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000)), m = Math.floor(s / 60)
  return m ? (s % 60 ? say("{m, number} min {s, number} s", { m, s: s % 60 }) : say("{m, number} min", { m })) : say("{s, number} s", { s })
}
/** Several things after another, as a language lists them: "searched once, read 3 pages". */
const listed = (all: string[]) => { const words = new Intl.ListFormat(localeNow(), { type: "unit", style: "short" }).format(all); return words.charAt(0).toLocaleUpperCase(localeNow()) + words.slice(1) }
/** Such as "Searched twice, read 3 pages, 11 s". Empty if it did nothing beside answering. `pages`: how many pages on the web it read. A long one or a long file takes it many steps, and is still one. */
export function didSay({ tools: used, thought, ms, now }: Work, pages: number): string {
  const tools = used.map((t) => (t.tool === now?.tool ? { ...t, times: t.times - 1 } : t)).filter((t) => t.times > 0) // what it is at isn’t done
  if (!tools.length) return thought === undefined ? "" : say("Thought for {time}", { time: time(thought) })
  const of = (tool: string) => tools.find((t) => t.tool === tool)?.times ?? 0, all = tools.reduce((n, t) => n + t.times, 0), read = pages ? of("read") : 0 // without one it may have been a file, or nothing that opened
  const said = [
    of("search_web") && say("{n, plural, =1 {searched once} =2 {searched twice} one {searched # time} other {searched # times}}", { n: of("search_web") }),
    read && say("{n, plural, =1 {read one page} one {read # page} other {read # pages}}", { n: pages }),
    of("browser") && say("used the browser"),
    of("run") && say("{n, plural, =1 {ran one command} one {ran # command} other {ran # commands}}", { n: of("run") }),
    of("make_file") && say("{n, plural, =1 {made one file} one {made # file} other {made # files}}", { n: of("make_file") }),
  ].filter((x) => typeof x === "string"), known = ["search_web", "browser", "run", "make_file"].reduce((n, t) => n + of(t), read)
  const parts = !said.length || known < all || listed(said).length > 48 ? [say("{n, plural, =1 {one step} one {# step} other {# steps}}", { n: all })] : said
  return listed(ms < 1000 ? parts : [...parts, time(ms)])
}

/** What changes in place: the new comes up from below as the old one leaves. */
function Roll({ is, className, children }: { is: string; className: string; children: ReactNode }) {
  const e = useRef<HTMLSpanElement>(null), was = useRef<{ is: string; e: HTMLElement }>(undefined)
  useLayoutEffect(() => {
    const now = e.current!, old = was.current
    if (old && old.is !== is && !calm()) {
      old.e.ariaHidden = "true"
      old.e.classList.add("rolls-out")
      Object.assign(old.e.style, { top: `${now.offsetTop}px`, left: `${now.offsetLeft}px` })
      now.after(old.e)
      const a = move(old.e, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-9px)" }], 150, { fill: "forwards" })
      if (a) a.onfinish = a.oncancel = () => old.e.remove(); else old.e.remove()
      move(now, [{ opacity: 0, transform: "translateY(11px)" }, { opacity: 1, transform: "none" }], 240, { delay: 70 })
    }
    was.current = { is, e: now.cloneNode(true) as HTMLElement }
  }, [is, children])
  return <span className={className} ref={e}>{children}</span>
}
/** A step that is done, or several of a kind. */
function Bead({ icon, n }: { icon: Icons; n: number }) {
  const e = useRef<HTMLElement>(null), had = useRef(0)
  useLayoutEffect(() => {
    move(e.current, had.current ? [{ transform: "scale(1.25)" }, { transform: "none" }] : [{ transform: "translateY(26px) scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], 300, { easing: "cubic-bezier(.3,1.5,.5,1)" })
    had.current = n
  }, [n])
  return <i className="bead" ref={e}><Icon name={icon} size={14} />{n > 1 && number(n)}</i>
}
/** For how long it has been at it, once that is long. Nobody has it read out. */
function Since({ at }: { at: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => tick(Date.now()), 1000); return () => clearInterval(t) }, [])
  return now - at < 8000 ? null : <em className="muted">{time(now - at)}</em>
}

/** What it does beside its face. `state`: what to say if it uses no tool. `beads`: whether what it did isn't said above the answer already. */
export function Doing({ of: m, state, words, beads, open, onOpen, list }: { of: Answer; state: State; words: string; beads: boolean; open: boolean; onOpen: () => void; list: string }) {
  const now = state.doing === "thinking" ? m.work?.now : undefined, tool = now?.tool ?? null, queued = state.doing === "thinking" && !!m.did?.some((d) => d.kind === "browsed" && d.queued), kind = queued ? waits : tool === null ? undefined : kindOf(tool, now!.of)
  const s = useSteady(kind ? working : state), shown = s.doing === "working" && kind ? kind.now() : s === state ? words : kind?.now() ?? words
  const command = tool === "run" ? m.did?.findLast((d): d is Command => d.kind === "command" && !over(d)) : undefined, printed = command?.output && lastLine(command.output.head + command.output.tail)
  const of = queued ? say("As many are in use here as can run at once.") : !now?.of || (tool === "read" && isCode(now.of)) ? "" : tool === "run" ? printed || now.of.trim().split("\n")[0]! : tool === "search_web" || tool === "search_memory" ? quoted(now.of) : now.of
  const done = new Map<Icons, number>()
  if (beads) for (const t of m.work?.tools ?? []) {
    const n = t.times - (t.tool === m.work?.now?.tool ? 1 : 0), pages = t.tool === "read" ? m.did?.find((d) => d.kind === "web")?.pages.length ?? 0 : 0, { icon } = kindOf(t.tool, pages ? "https://page" : null)
    if (n > 0) done.set(icon, (done.get(icon) ?? 0) + (t.tool === "read" ? pages || 1 : n))
  }
  return <div className="doing">
    <div className="beads" aria-hidden="true">{[...done].map(([icon, n]) => <Bead key={icon} icon={icon} n={n} />)}<Since at={m.created} /></div>
    <p className="now small muted" data-s={s.doing}><Sign of={s.doing} /><Roll is={shown} className="does-what">{shown}</Roll></p>
    {/* What a command prints changes without moving. */}
    <Roll is={tool === "run" ? "run" : of} className="thing small muted">{tool === "run" ? <code>{of}</code> : of}</Roll>
    {done.size > 0 && <button type="button" className="all-steps" aria-expanded={open} aria-controls={list} onClick={onOpen}><span className="unseen">{say("What it did so far")}</span></button>}
  </div>
}
const quoted = (words: string) => `“${words}”`
const waits: Kind = { ...other, icon: "globe", now: () => say("Waiting for a browser to be free") }
const working: State = { doing: "working", words: "" }
const lastLine = (text: string): string => text.trimEnd().split("\n").at(-1)!.trim()

/** The line above the answer. */
export function DidIt({ of: m, words, live, open, onOpen, list }: { of: Answer; words: string; live: boolean; open: boolean; onOpen: () => void; list: string }) {
  const e = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (live) move(e.current, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], 240) }, [m.id])
  return <button type="button" className="text-button small did-it" ref={e} aria-expanded={open} aria-controls={list} onClick={onOpen}>{words}<Icon name="down" size={15} /></button>
}

/** `shown`: where what stands in the chat begins, which isn't said again here. */
export function Steps({ of: m, open, id, shown }: { of: Answer; open: boolean; id: string; shown: number | undefined }) {
  const [steps, setSteps] = useState<AnswerStep[]>(), [problem, setProblem] = useState(""), [late, setLate] = useState(false), w = m.work, ended = m.state === "writing" ? undefined : m.n, at = w && `${w.tools.map((t) => t.times)} ${w.thought ?? 0} ${w.now?.started ?? 0} ${ended}`, was = useRef(ended)
  // An answer that ended changes only if something in it was forgotten, and that is gone at once.
  useLayoutEffect(() => { if (was.current !== undefined && was.current !== ended) setSteps(undefined); was.current = ended }, [ended])
  useEffect(() => {
    if (!open) return
    let on = true
    setProblem("")
    const t = setTimeout(() => setLate(true), 250)
    askMine("GET", `/v1/chats/${m.chat}/messages/${m.id}/steps`).then((x) => { if (on) { setSteps(parseSteps(x)); setProblem("") } }, (e) => { if (on && !(e instanceof Over)) setProblem((e as Error).message) })
    return () => { on = false; clearTimeout(t) }
  }, [open, at, m.id])
  const web = m.did?.find((d) => d.kind === "web"), ran = m.did?.filter((d): d is Command => d.kind === "command") ?? []
  // What no step tells of: a command that ran before the first one, a page that was opened by its short name, and what it said before its steps were forgotten.
  const ranToo = ran.filter((c) => over(c) && !steps?.some((s) => s.kind === "tool" && s.command === c.id)), saidToo = toldIn(m).filter((t) => t.from !== shown && !steps?.some((s) => s.kind === "said" && s.start === t.from))
  const sent = new Set(steps?.map((s) => (s.kind === "tool" && s.tool === "search_web" ? sentFor(s.of, web) : undefined))), read = new Set(steps?.map((s) => (s.kind === "tool" && s.tool === "read" && s.of !== null ? pageAt(s.of) : undefined)))
  const left = web && m.state !== "writing" ? { ...web, searches: web.searches.filter((x) => x.words === null || !sent.has(x.words)), pages: web.pages.filter((p) => !read.has(p.address)) } : undefined, webToo = left && left.searches.length + left.pages.length > 0 ? left : undefined
  // It opens once they are here, at the height that it has then, or says that they are on their way.
  return <Slide open={open && !!(steps || problem || late)} id={id}>{() => <div className="its-steps">
    {steps?.length ? <ol>{m.state !== "writing" && saidToo.map((t) => <li key={`said ${t.from}`} className="note-in"><Markdown text={t.text} /></li>)}{ranToo.map((c) => <li key={c.id}><Icon name="prompt" size={17} /><div><One of={c} chat={m.chat} /></div></li>)}{steps.map((s, i) => (s.kind === "said" && s.start === shown ? null : <Step key={i} of={s} m={m} web={web} ran={ran} writing={m.state === "writing"} />))}{webToo && <li><Icon name="globe" size={17} /><div><Found of={webToo} /></div></li>}</ol>
      : steps ? <><p className="small muted">{say("The steps aren’t kept anymore, because something in them was forgotten.")}</p>{saidToo.map((t) => <Markdown key={t.from} text={t.text} />)}{web && <Found of={web} />}{ranToo.map((c) => <One key={c.id} of={c} chat={m.chat} />)}</>
        : !problem && <p className="small muted">{say("Getting the steps")}</p>}
    <p className="problem small" role="alert">{problem}</p>
  </div>}</Slide>
}
/** Fenir keeps a page's address as it opened it, which can be written another way. */
const pageAt = (address: string): string => { try { const u = new URL(address); u.hash = ""; return u.href } catch { return address } }
/** All that went to the search service for it, which can be more than its words. */
const sentFor = (words: string | null, web: Extract<Did, { kind: "web" }> | undefined) => web?.searches.find((x) => x.words !== null && words?.split(", ").every((w) => x.words!.includes(w)))?.words
function Step({ of: s, m, web, ran, writing }: { of: AnswerStep; m: Answer; web: Extract<Did, { kind: "web" }> | undefined; ran: Command[]; writing: boolean }) {
  if (s.kind === "said") return <li className="note-in"><Markdown text={m.text.slice(s.start, s.start + s.length)} /></li>
  if (s.kind === "thought") return <Thought of={s} />
  const now = writing && !s.cut && s.ms === undefined && s.started !== undefined, cut = !writing && !s.cut && s.ms === undefined && s.started !== undefined, long = s.ms !== undefined && s.ms >= 1000 && <span className="small muted">{time(s.ms)}</span>, k = kindOf(s.tool, s.of), command = s.command === undefined ? undefined : ran.find((c) => c.id === s.command), sent = s.tool === "search_web" ? sentFor(s.of, web) : undefined, site = s.tool === "read" && s.of !== null ? siteOf(s.of) : undefined
  return <li>{now ? <Sign of="working" /> : <Icon name={k.icon} size={17} />}<div>
    {s.cut && <p>{{ "goes-on": () => say("Fenir was restarted. Only the wait for this command ended, and the command goes on."), begins: () => say("Fenir was restarted. Only the wait for this command ended, and the command begins by itself or runs already."), stopping: () => say("Fenir was restarted. Only the wait for this command ended, and the command was told to stop."), refused: () => say("Fenir was restarted, and this command didn’t run."), over: () => say("Fenir was restarted. Only the wait for this command ended, and the command is over by now."), unknown: () => say("Fenir was restarted, and nobody knows how this command ended.") }[s.cut]()}</p>}
    {command && !now ? <><One of={command} chat={m.chat} />{long}</> : <Fragment>
      {!s.cut && <p>{cut ? say("This didn’t get to its end") : (now ? k.now : s.failed ? k.failed : k.did)()} {long}</p>}
      {s.of !== null && !(s.tool === "read" && isCode(s.of)) && (site === undefined ? <p className="small muted all-sent">{s.tool === "run" ? <code>{s.of}</code> : sent ?? (s.tool === "search_web" || s.tool === "search_memory" ? quoted(s.of) : s.of)}</p>
        : <p className="small"><a href={s.of} target="_blank" rel="noopener noreferrer">{web?.pages.find((p) => p.address === pageAt(s.of!))?.title || s.of}</a></p>)}
    </Fragment>}
  </div></li>
}
function Thought({ of: s }: { of: Extract<AnswerStep, { kind: "thought" }> }) {
  const [open, setOpen] = useState(false)
  return <li className="its-thought"><Icon name="more" size={17} /><div>
    <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>{s.ms === undefined ? say("Thought", "what a model thought before it answered") : say("Thought for {time}", { time: time(s.ms) })}</button>
    <p className="small muted thought" data-open={open || undefined}>{s.text}</p>
  </div></li>
}

/** What it said before it went on. It stays until there was time to read it, and folds into the steps. */
export function Past({ of: t, onGone }: { of: Told; onGone: () => void }) {
  const e = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let a: Animation | undefined
    const wait = setTimeout(() => {
      const it = e.current!
      it.style.overflow = "hidden"
      a = move(it, [{ height: `${it.offsetHeight}px`, marginBottom: "0px", opacity: 1 }, { height: "0px", marginBottom: "-10px", opacity: 0 }], 320, { fill: "forwards" })
      if (a) a.onfinish = onGone; else onGone()
    }, 900 + 170 * t.text.split(/\s+/).length)
    return () => { clearTimeout(wait); a?.cancel() }
  }, [])
  return <div className="its-words" data-past="" ref={e}><Markdown text={t.text} /></div>
}
