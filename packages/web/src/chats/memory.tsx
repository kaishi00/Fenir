// What one bot remembers: to look through, to correct, and to take along.
import { object, text, type Bot, type ForgetPlaces, type Memory } from "@fenir/protocol"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { words as findFile } from "../files/list.ts"
import { saveText } from "../files/save.tsx"
import { Icon } from "../icon.tsx"
import { rise, useGlide } from "../motion.ts"
import { resize } from "../frame/panels.ts"
import { linkTo } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { useStore } from "../store.ts"
import { line } from "./connection.ts"
import { choose, useEdit } from "./edits.ts"
import { linkToMessage } from "./load.ts"
import { among, forget, further, left, letGoOfChange, placesOf, remember, search, sure, undo, useForgotten, useMemories, useUnsure, type Change, type Forgotten } from "./memories.ts"
import { fits, Pop, through } from "./menu.tsx"
import { Fact, Forgot, From } from "./remembered.tsx"
import { Slide } from "./slide.tsx"
import { app, askMine, Over } from "./state.ts"
import { dayOf } from "./when.ts"

export function WhatItRemembers({ id }: { id: string }) {
  const bot = useStore(app, (a) => (Object.hasOwn(a.data.bots, id) ? a.data.bots[id] : undefined)), listed = useStore(app, (a) => a.listed)
  if (bot) return <Known key={id} bot={bot} />
  return listed ? <div className="empty"><h2 className="lead">This bot isn’t here</h2><p className="muted">It may have been deleted on another device.</p><a className="button" {...linkTo({ id: "home" })}>Go to Home</a></div> : <p className="muted" role="status">Loading</p>
}
function Known({ bot }: { bot: Bot }) {
  const { page, changes } = useMemories(bot.id), [words, setWords] = useState(() => (left.at?.bot === bot.id ? left.at.words : "")), gone = useForgotten(bot.id), unsure = useUnsure(bot.id), [adds, setAdds] = useState(false), found = useFound(bot.id, words.trim(), page?.all, gone.map((f) => f.memory.id).join(" ")), more = useRef<HTMLButtonElement>(null), adder = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null)
  const [getting, setGetting] = useState(false), [problem, setProblem] = useState(""), notices = useEdit(`${bot.id} notices`), on = notices.value === "true", id = useId(), told = useStore(line, (l) => l.told)
  useGlide(list)
  const find = words.trim(), all = page?.all ?? [], fresh = changes.filter((c) => c.old === undefined && (!find || fits(find, c.text)))
  const listed = find ? found ?? all.filter((m) => fits(find, m.text)) : all, shown = among(listed.filter((m) => !gone.some((f) => f.memory.id === m.id)), [...gone.map((f) => f.memory), ...unsure].filter((m) => !find || fits(find, m.text)))
  async function next() {
    if (getting) return
    setGetting(true)
    setProblem("")
    try { await further(bot.id) } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setGetting(false) }
  }
  const shut = () => { flushSync(() => setAdds(false)); requestAnimationFrame(() => adder.current?.focus()) }
  return <div className="known">
    <p className="muted">What you told {bot.name}, in any of its chats. Before each answer it gets what has to do with your message. None of your other bots see it, and nobody else here does.</p>
    <div className="known-top">
      <div className="find"><Icon name="look" size={18} /><input className="input" type="search" aria-label={`Search what ${bot.name} remembers`} placeholder="Search" value={words} autoComplete="off" onChange={(e) => setWords(e.target.value)} /></div>
      <button type="button" className="button" ref={adder} aria-expanded={adds} onClick={() => setAdds(!adds)}><Icon name="plus" size={16} />Add</button>
    </div>
    {adds && <Fact label={`What ${bot.name} should remember`} text="" save="Remember it" onClose={shut} onSave={(t) => { remember({ bot: bot.id, text: t }); setWords(""); shut() }} />}
    {!page && !fresh.length ? <p className="muted" role="status">{told ? "This hasn’t been loaded on this device yet. It comes when the connection is back." : "Loading"}</p>
      : !shown.length && !fresh.length && !adds && (find ? <p className="muted" role="status">{found || !page?.next ? `Nothing about “${find}”.` : "Searching"}</p>
        : <p className="muted">Nothing yet. Tell {bot.name} something to remember in a chat, open the menu beside a message, or add it here.</p>)}
    <ul className="memories" ref={list} aria-label={`What ${bot.name} remembers`}>
      {fresh.map((c) => <li key={c.id} data-glide={c.id}><p>{c.text}</p><Way of={c} /></li>)}
      {shown.map((m) => <One key={m.id} of={m} bot={bot} words={words} change={changes.find((c) => c.old === m.id)} gone={gone.find((f) => f.memory.id === m.id)} />)}
    </ul>
    {!find && page?.next && <div><button type="button" className="button" ref={more} aria-disabled={getting} onClick={() => void next()}>{getting ? "Loading" : "Show older ones"}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
    <section className="turn"><div><b id={id}>Also keep what it notices</b><p className="small muted" id={`${id}more`}>{bot.name} goes through what you wrote once you’ve stopped for a while, and keeps what will matter later. Without this, it only keeps what you ask it to. Turning it off also ends following up by itself, which you can turn on again in its profile.</p>
      {notices.edit?.why && <p className="problem small" role="alert">{notices.edit.why}</p>}</div>
      <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => choose(`${bot.id} notices`, String(!on))} /></section>
    <section className="known-take"><b>Take it along</b><p className="small muted">Everything that all of your bots remember, in one file.</p><Download /></section>
  </div>
}
/** What the server finds. Undefined until it has answered for these words. `gone`: what was forgotten since, which leaves an older answer too. */
function useFound(bot: string, words: string, all: Memory[] | undefined, gone: string): Memory[] | undefined {
  const [found, setFound] = useState<{ words: string; all: Memory[] }>(), on = useStore(line, (l) => l.on)
  useEffect(() => {
    if (!words) return
    let mine = true
    const t = setTimeout(() => void search(bot, words).then((all) => { if (mine) setFound({ words, all }) }, () => {}), 150) // without a connection, what is here is looked through
    return () => { mine = false; clearTimeout(t) }
  }, [bot, words, all, on, gone])
  useEffect(() => { if (gone) setFound((f) => f && { ...f, all: f.all.filter((m) => !gone.split(" ").includes(m.id)) }) }, [gone])
  return found?.words === words ? found.all : undefined
}

/** Under one that the server doesn't have yet. */
function Way({ of: c }: { of: Change }) {
  if (c.how !== "refused") return <p className="small muted" role="status">{c.how === "saving" ? "Saving" : "Not saved yet. It’s kept here, and goes out when the connection is back."}</p>
  return <><p className="small problem" role="alert">{c.why}</p><div className="buttons"><button type="button" className="button" onClick={() => letGoOfChange(c.id)}>Let go of it</button></div></>
}
function One({ of: m, bot, words, change, gone }: { of: Memory; bot: Bot; words: string; change: Change | undefined; gone: Forgotten | undefined }) {
  const [writes, setWrites] = useState(false), [open, setOpen] = useState(false), [back, setBack] = useState(false), [problem, setProblem] = useState(""), item = useRef<HTMLLIElement>(null), id = useId()
  const [asks, setAsks] = useState<false | "pressed" | "back">(left.at?.memory === m.id && "back"), went = useRef(!!gone)
  // What was pressed for it isn't there any more.
  useEffect(() => { if (gone && !went.current && document.activeElement === document.body) item.current?.querySelector<HTMLElement>(".remembered")?.focus({ preventScroll: true }); went.current = !!gone; if (gone) setAsks(false) }, [gone])
  const close = () => { flushSync(() => setWrites(false)); requestAnimationFrame(() => item.current?.querySelector<HTMLElement>(".quiet")?.focus()) }
  async function putBack() {
    if (back) return
    setBack(true)
    setProblem("")
    try { await undo(bot.id, m.id) } catch (e) { if (e instanceof Over) return; setBack(false); setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message) }
  }
  const stay = () => { flushSync(() => setAsks(false)); requestAnimationFrame(() => item.current?.querySelector<HTMLElement>(".quiet")?.focus()) }
  if (gone) return <li ref={item} data-glide={m.id}><Forgot key={gone.forget} bot={bot} forget={gone.forget} until={gone.until} undone={false} text={m.text} /></li>
  if (writes) return <li ref={item} data-glide={m.id}><Fact label="What is right" text={m.text} save="Save" onClose={close} onSave={(t) => { if (t.trim() !== m.text) remember({ bot: bot.id, text: t, old: m.id }); close() }} /></li>
  const { chat, message } = m, about = [dayOf(m.created), m.basis === "noticed" && !m.source ? "noticed by itself" : "", m.applies === null ? "" : `only for ${m.applies}`, m.about === null ? "" : `about ${dayOf(m.about)}`].filter(Boolean).join(", ")
  return <li ref={item} data-glide={m.id}>
    <div className="memory"><p>{change?.text ?? m.text}</p>
      {!change && <Pop button={<Icon name="more" size={18} />} label={`More for “${m.text}”`} side="right" kind="menu" look="little" inside={(shut) => <div role="menu" aria-label="More" onKeyDown={(e) => through(e, ".pick", "", () => {})}>
        <button type="button" className="pick" role="menuitem" onClick={() => { shut(false); setWrites(true) }}>Correct it</button>
        {chat !== null && <a className="pick" role="menuitem" {...linkToMessage(chat, message)}>See where it’s from</a>}
        {m.history.length > 0 && <button type="button" className="pick" role="menuitem" onClick={() => { shut(); setOpen(!open) }}>{open ? "Hide what it was before" : "See what it was before"}</button>}
        <button type="button" className="pick" role="menuitem" onClick={() => { shut(); setAsks("pressed") }}>Forget it</button>
      </div>} />}</div>
    {change ? <Way of={change} /> : <p className="small muted">{about}{m.source && <>, <From of={m.source} /></>}</p>}
    <Slide open={open} id={id}>{() => <ul className="before">{m.history.map((h, i) => <li key={h.replaced}><p className="small"><span className="muted">Until {dayOf(h.replaced).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}: </span>{h.text}</p>
      {i === 0 && <button type="button" className="button" aria-disabled={back} aria-label={`${back ? "Putting it back" : "Put it back"}: ${h.text}`} onClick={() => void putBack()}>{back ? "Putting it back" : "Put it back"}</button>}</li>)}</ul>}</Slide>
    <p className="problem small" role="alert">{problem}</p>
    <Slide open={!!asks}>{() => <Forgetting of={m} bot={bot} words={words} asks={asks} onClose={stay} />}</Slide>
  </li>
}

const keyOf = (p: ForgetPlaces["places"][number]) => `${p.message} ${p.start} ${p.length}`
/** Shows where else it was said, for the person to look over. If that is nowhere and they just pressed for it, it is forgotten without asking more. */
function Forgetting({ of: m, bot, words, asks, onClose }: { of: Memory; bot: Bot; words: string; asks: false | "pressed" | "back"; onClose: () => void }) {
  const [found, setFound] = useState<ForgetPlaces>(), [off, setOff] = useState<readonly string[]>(() => (left.at?.memory === m.id ? left.at.off : [])), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), box = useRef<HTMLDivElement>(null), title = useId()
  /** What was asked for and got no answer. The same is asked again then, and the server says what became of it. */
  const [sent, setSent] = useState<ForgetPlaces["places"]>()
  const says = (e: unknown, asked = false) => { if (e instanceof Over) return; setBusy(false); setProblem(e instanceof NoAnswer ? `${e.message} ${asked ? "It may be forgotten already. Try again to be sure." : "Nothing was forgotten yet."}` : e instanceof Refused && e.status === 404 ? "This isn’t there any more." : (e as Error).message) }
  async function go(keep: ForgetPlaces["places"]) {
    setBusy(true)
    setProblem("")
    try { await forget(bot.id, m, keep) } catch (e) { setSent(e instanceof NoAnswer ? keep : undefined); says(e, true) }
  }
  /** Which look counts: none once it was closed. */
  const turn = useRef(0)
  async function look() {
    const mine = ++turn.current
    setProblem("")
    try {
      const x = await placesOf(bot.id, m.id)
      if (turn.current !== mine) return
      if (x.places.length || x.texts.length || x.files.length || x.skills.length || asks === "back") setFound(x)
      else await go([])
    } catch (e) { if (turn.current === mine) says(e) }
  }
  useEffect(() => {
    if (!asks) return
    delete left.at
    void look()
    box.current?.focus({ preventScroll: true })
    return () => { turn.current++ }
  }, [asks])
  useEffect(() => () => sure(m.id), [])
  const leave = () => { left.at = { bot: bot.id, memory: m.id, words, off } }
  useLayoutEffect(() => { if (found) { rise(box.current?.firstElementChild); box.current?.scrollIntoView({ block: "nearest" }) } }, [found])
  const n = found?.places.length ?? 0
  return <div className="forgetting" ref={box} tabIndex={-1} role="group" aria-labelledby={title} onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); onClose() } }}>
    {!found ? <p className="small muted" role="status" id={title}>{busy ? "Forgetting" : problem ? "" : "Looking for where else it was said"}</p> : <div className="forgetting-in">
      {n > 0 ? <><p id={title}><b>{n === 1 ? "One other place says this too" : `${n} other places say this too`}</b></p>
        <p className="small muted">{bot.name} won’t read what is ticked any more. You still see all of it. Untick what isn’t about this.</p>
        <ul className="ticks">{found.places.map((p) => { const k = keyOf(p); return <li key={k}><label><input type="checkbox" checked={!off.includes(k)} disabled={busy || !!sent} onChange={(e) => setOff(e.target.checked ? off.filter((o) => o !== k) : [...off, k])} /><span>{p.text}</span></label>
          <a className="text-button small" aria-label={`See it in its chat: ${p.text}`} {...seen(p.chat, p.message, leave)}>See it</a></li> })}</ul>
        <p className="small muted">What says it in completely different words can be missed. Deleting that chat takes care of that too.</p></>
        : <p id={title}><b>Forget this?</b></p>}
      {found.texts.length > 0 && <p className="small">You also wrote it in {found.texts.map((t, i) => <span key={t}>{i > 0 && (i === found.texts.length - 1 ? " and in " : ", in ")}<Written bot={bot} in={t} before={leave} /></span>)}. Forgetting leaves that as it is, so {bot.name} still reads it there until you change it.</p>}
      {found.files.length > 0 && <p className="small">{found.files.length === 1 ? "A file that you gave it says" : "Files that you gave it say"} this too: {found.files.map((f, i) => <span key={f.id}>{i > 0 && (i === found.files.length - 1 ? " and " : ", ")}<a className="text-button small" {...first(linkTo({ id: "files" }), () => { leave(); findFile.set(f.name) })}>{f.name}</a></span>)}. Forgetting leaves {found.files.length === 1 ? "it" : "them"} as {found.files.length === 1 ? "it is" : "they are"}, so {bot.name} can still read it there until you delete {found.files.length === 1 ? "the file" : "them"}.</p>}
      {found.skills.length > 0 && <p className="small">{found.skills.length === 1 ? "This skill says" : "These skills say"} something like it too: {found.skills.map((s, i) => <span key={s.id}>{i > 0 && ", "}<a className="text-button small" {...first(linkTo({ id: "skill", skill: s.id }), leave)}>{s.name}</a></span>)}. Forgetting leaves {found.skills.length === 1 ? "it" : "them"} as {found.skills.length === 1 ? "it is" : "they are"}.</p>}
    </div>}
    <p className="problem small" role="alert">{problem}</p>
    {!busy || found || problem ? <div className="buttons">{(found || problem) && <button type="button" className="button first" aria-disabled={busy} onClick={() => { if (!busy) void (sent ? go(sent) : found ? go(found.places.filter((p) => off.includes(keyOf(p)))) : look()) }}>{busy ? "Forgetting" : found && !sent ? "Forget it" : "Try again"}</button>}<button type="button" className="button quiet-button" aria-disabled={busy} onClick={() => { if (!busy) onClose() }}>{sent ? "Close" : "Keep it"}</button></div> : null}
  </div>
}
const seen = (chat: string, message: string, before: () => void) => first(linkToMessage(chat, message), before)
const first = (link: ReturnType<typeof linkTo>, before: () => void) => ({ ...link, onClick: (e: Parameters<typeof link.onClick>[0]) => { before(); link.onClick(e) } })
/** The way to a text that the person wrote themselves. The bot's own are beside its chat. */
function Written({ bot, in: at, before }: { bot: Bot; in: ForgetPlaces["texts"][number]; before: () => void }) {
  const chat = useStore(app, (a) => Object.values(a.data.chats).find((c) => c.bot === bot.id && c.kind === "bot-chat")?.id)
  if (at === "profile") return <a className="text-button small" {...first(linkTo({ id: "settings", tab: "about" }), before)}>About you</a>
  const name = at === "personality" ? `${bot.name}’s personality` : `what ${bot.name} is for`
  if (chat === undefined) return <>{name}</>
  const link = first(linkTo({ id: "chat", chat }), before)
  return <a className="text-button small" {...link} onClick={(e) => { link.onClick(e); if (e.defaultPrevented) requestAnimationFrame(() => resize({ open: "profile" })) }}>{name}</a>
}

/** All of it as a file, to read or for another program. */
export function Download() {
  const [getting, setGetting] = useState<"markdown" | "json">(), [problem, setProblem] = useState("")
  async function get(as: "markdown" | "json") {
    if (getting) return
    setGetting(as)
    setProblem("")
    try {
      const x = object(await askMine("GET", `/v1/memory/download?as=${as}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`), "answer")
      if (as === "json") saveText("fenir-memory.json", JSON.stringify(x, null, 2), "application/json")
      else saveText("fenir-memory.md", text(x.markdown, "text"), "text/markdown")
    } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setGetting(undefined) }
  }
  const button = (as: "markdown" | "json", name: string) => <button type="button" className="button" aria-disabled={!!getting} onClick={() => void get(as)}>{getting === as ? "Getting it" : name}</button>
  return <><div className="buttons">{button("markdown", "Download to read")}{button("json", "Download as data")}</div><p className="problem small" role="alert">{problem}</p></>
}
