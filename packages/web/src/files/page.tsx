// All of a person's files: to find, to save elsewhere and to delete. Nobody else sees them.
import type { KeptFile } from "@fenir/protocol"
import { useLayoutEffect, useRef, useState } from "react"
import { line } from "../chats/connection.ts"
import { titleOf, useBots } from "../chats/lists.tsx"
import { Slide } from "../chats/slide.tsx"
import { app, Over } from "../chats/state.ts"
import { dayOf } from "../chats/when.ts"
import { Icon } from "../icon.tsx"
import type { Me } from "../me.ts"
import { calm, useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { useList } from "../settings/lists.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { contentOf, sizeOf } from "./files.tsx"
import { Given } from "./given.tsx"
import { Opens } from "./made.tsx"
import { wayOf } from "./uploads.ts"
import { chatsOf, remove, useFiles, words } from "./list.ts"

export function Files({ me }: { me: Me }) {
  const typed = useStore(words), find = typed.trim(), { all, sure, more } = useFiles(find), told = useStore(line, (l) => l.told), space = useList("space")?.people.find((s) => s.person === me.person)
  const list = useRef<HTMLUListElement>(null), search = useRef<HTMLInputElement>(null), [getting, setGetting] = useState(false), [problem, setProblem] = useState("")
  useGlide(list)
  async function next() {
    if (getting || !more) return
    setGetting(true)
    setProblem("")
    try { await more() } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) } finally { setGetting(false) }
  }
  // The keyboard goes on to the next one, once the deleted one is gone.
  const left = useRef<{ gone: string; to: string | undefined }>(undefined), gone = (f: KeptFile, goes: boolean) => { const i = all!.indexOf(f); left.current = !goes ? undefined : { gone: f.id, to: (all![i + 1] ?? all![i - 1])?.id } }
  useLayoutEffect(() => {
    const l = left.current
    if (!l || all?.some((f) => f.id === l.gone)) return
    left.current = undefined
    ;(list.current?.querySelector<HTMLElement>(`[data-glide="${l.to}"] button`) ?? search.current)?.focus()
  }, [all])
  return <div className="known">
    <p className="muted">What you added to messages, and what your bots made. Only you see these files. A bot can read those that you gave it and those that it made. To give one to another bot, use Bots below it, or write its name in a message to that bot.{space && space.used > 0 && ` They take ${sizeOf(space.used)}${space.limit === null ? "" : ` of the ${sizeOf(space.limit)} that you have`}.`}</p>
    <div className="known-top"><div className="find"><Icon name="look" size={18} /><input className="input" type="search" ref={search} aria-label="Search your files by name" placeholder="Search by name" value={typed} autoComplete="off" onChange={(e) => words.set(e.target.value)} /></div></div>
    {!all ? <p className="muted" role="status">{told ? "Your files haven’t been loaded on this device yet. They come when the connection is back." : "Loading"}</p>
      : !all.length && <p className="muted" role="status">{!find ? "No files yet. Add one to a message with the plus in the message box, or drop or paste it there. What a bot makes for you comes here too." : sure ? `No file is called “${find}”.` : told ? `No file that was loaded here is called “${find}”.` : "Searching"}</p>}
    <ul className="lines its-files" ref={list} aria-label="Your files">{all?.map((f) => <One key={f.id} of={f} onGone={(goes) => gone(f, goes)} />)}</ul>
    {more && <div><button type="button" className="button" aria-disabled={getting} onClick={() => void next()}>{getting ? "Loading" : "Show older ones"}</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </div>
}

const states = { arriving: "On its way", stalled: "Still on the device that it was added on", reading: "Fenir is reading it" }
function One({ of: f, onGone }: { of: KeptFile; onGone: (goes: boolean) => void }) {
  const many = useBots().length > 1 || f.bots.some((b) => b.given), [shares, setShares] = useState(false), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), opener = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null)
  const up = useStore(app, (a) => a.uploads.find((u) => u.id === f.id && u.state === "going")), data = useStore(app, (a) => a.data), here = f.state === "ready" || f.state === "reading", chats = chatsOf(f.chats), versions = f.made?.versions.length ?? 0
  useLayoutEffect(() => { if (sure) box.current?.focus({ preventScroll: true }) }, [sure])
  const keep = () => { setSure(false); setProblem(""); opener.current?.focus() }
  async function go() {
    if (busy) return
    setBusy(true)
    setProblem("")
    onGone(true)
    try { await remove(f.id) } catch (e) { if (e instanceof Over) return; onGone(false); setBusy(false); setProblem(e instanceof NoAnswer ? `${e.message} Whether it was deleted isn’t known yet.` : (e as Error).message) }
  }
  return <li data-glide={f.id}><Icon name="file" />
    <div><b>{f.name}</b><p className="small muted">{[sizeOf(f.size), dayOf(f.created), up ? `sending, ${Math.floor(wayOf(up) * 100)}%` : "", f.made ? "made by a bot" : "", versions > 1 ? `${versions} versions` : ""].filter(Boolean).join(", ")}
      {chats.map(({ id, chat: c }, i) => <span key={id}>{i ? ", " : ". In "}<a className="text-button" {...linkTo({ id: "chat", chat: id })}>{c ? titleOf(c, data.bots[c.bot]) : "an older chat"}</a></span>)}</p>
      {f.state === "failed" || f.problem ? <p className={f.state === "failed" ? "small broken" : "small muted"}>{f.problem}</p> : f.state !== "ready" && !up && <p className="small muted">{states[f.state]}</p>}</div>
    <div className="buttons">{f.made && <Opens of={{ id: f.id, name: f.name, source: f.made.source }} />}{here && <a className="button" href={contentOf(f.id)} download={f.name} aria-label={`Download ${f.name}`}>Download</a>}
      {here && many && <button type="button" className="button quiet-button" aria-expanded={shares} aria-label={say("Bots that can read {name}", { name: f.name })} onClick={() => { setSure(false); setShares(!shares) }}>{say("Bots", "who can read a file")}</button>}
      <button type="button" className="button quiet-button" ref={opener} aria-expanded={sure} aria-label={`Delete ${f.name}`} onClick={() => { setShares(false); if (sure) keep(); else setSure(true) }}>Delete</button></div>
    <div className="link"><Slide open={shares}>{() => <div className="sure" role="group" aria-label={say("Bots that can read {name}", { name: f.name })}><Given of={f} /></div>}</Slide></div>
    <div className="link"><Slide open={sure} onOpen={() => box.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" })}>{() => <div className="sure" ref={box} tabIndex={-1} role="group" aria-label={`Delete ${f.name}?`} onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); keep() } }}>
      <p><b>Delete this file{versions > 1 && `, all ${versions} versions of it`}?</b> <span className="muted">It can’t be brought back, and no bot can read it any more. {f.chats.length ? f.made ? "What the bot answered stays." : "Chats still show its name, and what a bot answered about it stays." : ""}</span></p>
      <p className="problem small" role="alert">{problem}</p>
      <div className="buttons"><button type="button" className="button" aria-disabled={busy} onClick={() => { if (!busy) keep() }}>Keep it</button><button type="button" className="button first" aria-disabled={busy} onClick={() => void go()}>{busy ? "Deleting" : "Delete it"}</button></div></div>}</Slide></div>
  </li>
}
