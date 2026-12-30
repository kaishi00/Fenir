// What one bot remembers: to look through, to correct, and to take along.
import { object, text, type Bot, type Memory } from "@fenir/protocol"
import { useEffect, useId, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { useStore } from "../store.ts"
import { line } from "./connection.ts"
import { choose, useEdit } from "./edits.ts"
import { linkToMessage } from "./load.ts"
import { further, letGoOfChange, remember, search, undo, useMemories, type Change } from "./memories.ts"
import { fits, Pop, through } from "./menu.tsx"
import { Fact } from "./remembered.tsx"
import { Slide } from "./slide.tsx"
import { app, askMine, Over } from "./state.ts"
import { dayOf } from "./when.ts"

export function WhatItRemembers({ id }: { id: string }) {
  const bot = useStore(app, (a) => (Object.hasOwn(a.data.bots, id) ? a.data.bots[id] : undefined)), listed = useStore(app, (a) => a.listed)
  if (bot) return <Known key={id} bot={bot} />
  return listed ? <div className="empty"><h2 className="lead">This bot isn’t here</h2><p className="muted">It may have been deleted on another device.</p><a className="button" {...linkTo({ id: "home" })}>Go to Home</a></div> : <p className="muted" role="status">Loading</p>
}
function Known({ bot }: { bot: Bot }) {
  const { page, changes } = useMemories(bot.id), [words, setWords] = useState(""), [adds, setAdds] = useState(false), found = useFound(bot.id, words.trim(), page?.all), more = useRef<HTMLButtonElement>(null), adder = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null)
  const [getting, setGetting] = useState(false), [problem, setProblem] = useState(""), notices = useEdit(`${bot.id} notices`), on = notices.value === "true", id = useId(), told = useStore(line, (l) => l.told)
  useGlide(list)
  const find = words.trim(), all = page?.all ?? [], fresh = changes.filter((c) => c.old === undefined && (!find || fits(find, c.text)))
  const shown = find ? found ?? all.filter((m) => fits(find, m.text)) : all
  async function next() {
    if (getting) return
    setGetting(true)
    setProblem("")
    try { await further(bot.id) } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setGetting(false) }
  }
  const shut = () => { setAdds(false); requestAnimationFrame(() => adder.current?.focus()) }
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
      {shown.map((m) => <One key={m.id} of={m} bot={bot} change={changes.find((c) => c.old === m.id)} />)}
    </ul>
    {!find && page?.next && <div><button type="button" className="button" ref={more} aria-disabled={getting} onClick={() => void next()}>{getting ? "Loading" : "Show older ones"}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
    <section className="turn"><div><b id={id}>Also keep what it notices</b><p className="small muted" id={`${id}more`}>{bot.name} goes through what you wrote once you’ve stopped for a while, and keeps what will matter later. Without this, it only keeps what you ask it to.</p>
      {notices.edit?.why && <p className="problem small" role="alert">{notices.edit.why}</p>}</div>
      <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => choose(`${bot.id} notices`, String(!on))} /></section>
    <section className="known-take"><b>Take it along</b><p className="small muted">Everything that all of your bots remember, in one file.</p><Download /></section>
  </div>
}
/** What the server finds. Undefined until it has answered for these words. */
function useFound(bot: string, words: string, all: Memory[] | undefined): Memory[] | undefined {
  const [found, setFound] = useState<{ words: string; all: Memory[] }>(), on = useStore(line, (l) => l.on)
  useEffect(() => {
    if (!words) return
    let mine = true
    const t = setTimeout(() => void search(bot, words).then((all) => { if (mine) setFound({ words, all }) }, () => {}), 150) // without a connection, what is here is looked through
    return () => { mine = false; clearTimeout(t) }
  }, [bot, words, all, on])
  return found?.words === words ? found.all : undefined
}

/** Under one that the server doesn't have yet. */
function Way({ of: c }: { of: Change }) {
  if (c.how !== "refused") return <p className="small muted" role="status">{c.how === "saving" ? "Saving" : "Not saved yet. It’s kept here, and goes out when the connection is back."}</p>
  return <><p className="small problem" role="alert">{c.why}</p><div className="buttons"><button type="button" className="button" onClick={() => letGoOfChange(c.id)}>Let go of it</button></div></>
}
function One({ of: m, bot, change }: { of: Memory; bot: Bot; change: Change | undefined }) {
  const [writes, setWrites] = useState(false), [open, setOpen] = useState(false), [back, setBack] = useState(false), [problem, setProblem] = useState(""), item = useRef<HTMLLIElement>(null), id = useId()
  const close = () => { setWrites(false); requestAnimationFrame(() => item.current?.querySelector<HTMLElement>(".quiet")?.focus()) }
  async function putBack() {
    if (back) return
    setBack(true)
    setProblem("")
    try { await undo(bot.id, m.id) } catch (e) { if (e instanceof Over) return; setBack(false); setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message) }
  }
  if (writes) return <li ref={item} data-glide={m.id}><Fact label="What is right" text={m.text} save="Save" onClose={close} onSave={(t) => { if (t.trim() !== m.text) remember({ bot: bot.id, text: t, old: m.id }); close() }} /></li>
  const { chat, message } = m, about = [dayOf(m.created), m.basis === "noticed" ? "noticed by itself" : "", m.applies === null ? "" : `only for ${m.applies}`, m.about === null ? "" : `about ${dayOf(m.about)}`].filter(Boolean).join(", ")
  return <li ref={item} data-glide={m.id}>
    <div className="memory"><p>{change?.text ?? m.text}</p>
      {!change && <Pop button={<Icon name="more" size={18} />} label={`More for “${m.text}”`} side="right" kind="menu" look="little" inside={(shut) => <div role="menu" aria-label="More" onKeyDown={(e) => through(e, ".pick", "", () => {})}>
        <button type="button" className="pick" role="menuitem" onClick={() => { shut(false); setWrites(true) }}>Correct it</button>
        {chat !== null && <a className="pick" role="menuitem" {...linkToMessage(chat, message)}>See where it’s from</a>}
        {m.history.length > 0 && <button type="button" className="pick" role="menuitem" onClick={() => { shut(); setOpen(!open) }}>{open ? "Hide what it was before" : "See what it was before"}</button>}
      </div>} />}</div>
    {change ? <Way of={change} /> : <p className="small muted">{about}</p>}
    <Slide open={open} id={id}>{() => <ul className="before">{m.history.map((h, i) => <li key={h.replaced}><p className="small"><span className="muted">Until {dayOf(h.replaced).replace(/^(Today|Yesterday)$/, (d) => d.toLowerCase())}: </span>{h.text}</p>
      {i === 0 && <button type="button" className="button" aria-disabled={back} aria-label={`${back ? "Putting it back" : "Put it back"}: ${h.text}`} onClick={() => void putBack()}>{back ? "Putting it back" : "Put it back"}</button>}</li>)}</ul>}</Slide>
    <p className="problem small" role="alert">{problem}</p>
  </li>
}

/** All of it as a file, to read or for another program. */
export function Download() {
  const [getting, setGetting] = useState<"markdown" | "json">(), [problem, setProblem] = useState("")
  async function get(as: "markdown" | "json") {
    if (getting) return
    setGetting(as)
    setProblem("")
    try {
      const x = object(await askMine("GET", `/v1/memory/download?as=${as}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`), "answer"), a = document.createElement("a")
      a.href = URL.createObjectURL(new Blob([as === "json" ? JSON.stringify(x, null, 2) : text(x.markdown, "text")], { type: as === "json" ? "application/json" : "text/markdown" }))
      a.download = as === "json" ? "fenir-memory.json" : "fenir-memory.md"
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setGetting(undefined) }
  }
  const button = (as: "markdown" | "json", name: string) => <button type="button" className="button" aria-disabled={!!getting} onClick={() => void get(as)}>{getting === as ? "Getting it" : name}</button>
  return <><div className="buttons">{button("markdown", "Download to read")}{button("json", "Download as data")}</div><p className="problem small" role="alert">{problem}</p></>
}
