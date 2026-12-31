// What was remembered, under the message it comes from, and the form that everything to remember is written in.
import { most, type Bot, type Did, type Memory, type Source } from "@fenir/protocol"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { copy } from "../copy.ts"
import { Icon } from "../icon.tsx"
import { rise } from "../motion.ts"
import { NoAnswer } from "../server.ts"
import { letGoOfChange, onSaved, remember, undo, undoForget, useChange, useWaiting } from "./memories.ts"
import { Pop, through } from "./menu.tsx"
import { Over } from "./state.ts"

/** One fact, to write or to write over. Enter saves it. */
export function Fact({ label, text: first, save, onSave, onClose }: { label: string; text: string; save: string; onSave: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(first), over = text.trim().length - most.memory, box = useRef<HTMLFormElement>(null), input = useRef<HTMLTextAreaElement>(null), id = useId()
  useLayoutEffect(() => { rise(box.current); input.current?.focus(); input.current?.select(); box.current?.scrollIntoView({ block: "nearest" }) }, [])
  const done = () => { if (text.trim() && over <= 0) onSave(text) }
  return <form className="fact" ref={box} onSubmit={(e) => { e.preventDefault(); done() }}>
    <label htmlFor={id} className="label">{label}</label>
    <textarea id={id} ref={input} className="input" rows={2} value={text} placeholder="I’m allergic to walnuts." aria-describedby={`${id}more`} onChange={(e) => setText(e.target.value.replace(/\n/g, " "))}
      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === "Enter") { e.preventDefault(); done() } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose() } }} />
    <p className={over > 0 ? "small problem" : "small muted"} id={`${id}more`}>{over > 0 ? `${over} characters too long. Keep it to the one thing to remember.` : "One thing, in a sentence that makes sense on its own."}</p>
    <div className="buttons"><button className="button first" aria-disabled={!text.trim() || over > 0}>{save}</button><button type="button" className="button quiet-button" onClick={onClose}>Cancel</button></div>
  </form>
}

/** Where a fact is from that the person didn't say. */
export const From = ({ of: s }: { of: Source }) => s.kind === "page" ? <>from <a href={s.address} target="_blank" rel="noreferrer noopener" title={s.name}>{new URL(s.address).host}</a></> : s.kind === "file" ? <>from the file {s.name}</> : <>from something it read</>

/** With Undo, for a moment or for as long as it is there. One from a page or a file can be put right here too. */
export function Remembered({ bot, memory, text, undone, source, now }: { bot: string; memory: string; text: string | null; undone: boolean; source?: Source | undefined; now?: string | undefined }) {
  const [writes, setWrites] = useState(false), [sent, setSent] = useState<string>(), [saved, setSaved] = useState<string>(), change = useChange(sent), right = now ?? saved
  useEffect(() => (sent === undefined ? undefined : onSaved((id, m) => { if (id === sent) setSaved(m.text) })), [sent])
  const close = () => { flushSync(() => setWrites(false)); requestAnimationFrame(() => line.current?.focus({ preventScroll: true })) }
  const [here, setHere] = useState<"undoing" | "undone">(), [problem, setProblem] = useState(""), line = useRef<HTMLParagraphElement>(null), gone = undone || here === "undone", words = useRef(text)
  if (text !== null) words.current = text // it goes from the server with the undo
  useLayoutEffect(() => { if (here === "undone") { rise(line.current); if (document.activeElement === document.body) line.current?.focus({ preventScroll: true }) } }, [here])
  async function back() {
    if (here) return
    setHere("undoing")
    setProblem("")
    try { await undo(bot, memory); setHere("undone") } catch (e) {
      if (e instanceof Over) return
      setHere(undefined)
      setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message)
    }
  }
  return <div role="status"><p className="remembered small muted" ref={line} tabIndex={-1}><Icon name="keep" size={16} />
    {gone ? <span>{words.current === null ? "Something was remembered here, and you took it back." : <>Not remembered: <del>{words.current}</del></>}</span>
      : text === null ? <span>What was remembered here was forgotten.</span>
      : right !== undefined || change ? <><span>Remembered: {change?.how === "refused" ? <b>{text}</b> : <><del>{text}</del> <b>{change?.text ?? right}</b></>}</span>
        {change?.how === "saving" && <span>Saving</span>}{change?.how === "waits" && <span>To correct when the connection is back</span>}
        {change?.how === "refused" && <><span className="problem">{change.why}</span><button type="button" className="text-button" onClick={() => { letGoOfChange(change.id); setSent(undefined) }}>Let go of it</button></>}</>
      : <><span>Remembered: <b>{text}</b>{source && <>, <From of={source} /></>}</span>{source && <button type="button" className="text-button" aria-label={`Correct: ${text}`} onClick={() => setWrites(true)}>Correct</button>}<button type="button" className="text-button" aria-label={`Undo: ${text}`} aria-disabled={!!here} onClick={() => void back()}>{here ? "Undoing" : "Undo"}</button></>}</p>
    {writes && text !== null && <Fact label="What is right" text={text} save="Save" onClose={close} onSave={(t) => { if (t.trim() !== text) setSent(remember({ bot, text: t, old: memory })); close() }} />}
    {problem && <p className="problem small" role="alert">{problem}</p>}</div>
}
export const RememberedBy = ({ of: d, bot }: { of: Extract<Did, { kind: "remembered" }>; bot: Bot | undefined }) => bot && <Remembered bot={bot.id} memory={d.memory} text={d.text} undone={d.undone} source={d.source} now={d.now} />

/** That something was forgotten, with Undo as long as that works. `text`: on the memory page, where one still knows what it was. */
export function Forgot({ bot, forget, count, until, undone, text }: { bot: Bot; forget: string; count?: number; until: number | null; undone: boolean; text?: string }) {
  const [here, setHere] = useState<"undoing" | "undone">(), [problem, setProblem] = useState(""), [late, setLate] = useState(until === null || until <= Date.now()), line = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (until === null || until <= Date.now()) { setLate(true); return }
    setLate(false)
    const t = setTimeout(() => setLate(true), until - Date.now())
    return () => clearTimeout(t)
  }, [until])
  const again = undone || here === "undone"
  useLayoutEffect(() => { if (here === "undone") { rise(line.current); if (document.activeElement === document.body) line.current?.focus({ preventScroll: true }) } }, [here])
  async function back() {
    if (here) return
    setHere("undoing")
    setProblem("")
    try { await undoForget(bot.id, forget); setHere("undone") } catch (e) {
      if (e instanceof Over) return
      setHere(undefined)
      setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message)
    }
  }
  return <div role="status"><p className="remembered small muted" ref={line} tabIndex={-1}><Icon name="keep" size={16} />
    {again ? <span>You took back forgetting this.</span>
      : <span>{text === undefined ? "Forgotten." : <>Forgotten: <del>{text}</del></>}{!!count && ` ${count === 1 ? "One place in your chats that said it is" : `${count} places in your chats that said it are`} hidden from ${bot.name}.`}</span>}
    {!again && !late && <button type="button" className="text-button" aria-label={`Undo: ${text ?? "forgetting this"}`} aria-disabled={!!here} onClick={() => void back()}>{here ? "Undoing" : "Undo"}</button>}</p>
    {problem && <p className="problem small" role="alert">{problem}</p>}</div>
}

/** What can be done with a message, and what came of it below. */
export function useMessageMenu({ bot, chat, message, text, whose }: { bot: string | undefined; chat: string; message: string; text: string; whose: string }) {
  const [writes, setWrites] = useState<string>(), [sent, setSent] = useState<string>(), [saved, setSaved] = useState<Memory>(), [said, setSaid] = useState(""), change = useChange(sent), from = useRef<HTMLSpanElement>(null)
  // One from before the page was loaded again.
  const waits = useWaiting(message)
  useEffect(() => { if (waits) setSent((s) => s ?? waits) }, [waits])
  useEffect(() => (sent === undefined ? undefined : onSaved((id, m) => { if (id === sent) setSaved(m) })), [sent])
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(""), 2500); return () => clearTimeout(t) }, [said])
  /** What was marked in it, or all of it if that is short enough to be one thing. */
  const pick = () => {
    const marked = getSelection(), row = from.current?.closest(".row")
    const some = marked && !marked.isCollapsed && row?.contains(marked.anchorNode) && row.contains(marked.focusNode) ? marked.toString().replace(/\s+/g, " ").trim() : ""
    return some || (text.trim().length <= most.memory ? text.trim().replace(/\s+/g, " ") : "")
  }
  /** Before the menu opens, which can end what was marked. */
  const mark = (e: React.SyntheticEvent) => { if (!(e.target as Element).closest(".menu")) marked.current = pick() }
  const marked = useRef(""), close = () => { flushSync(() => setWrites(undefined)); requestAnimationFrame(() => from.current?.querySelector("button")?.focus({ preventScroll: true })) }
  const menu = bot === undefined ? null : <span className="message-menu" ref={from} onPointerDownCapture={mark} onKeyDownCapture={mark}>
    <Pop button={<Icon name="more" size={18} />} label={`More for ${whose}`} side={whose === "your message" ? "right" : "left"} kind="menu" look="little" inside={(shut) => <div role="menu" aria-label={`More for ${whose}`} onKeyDown={(e) => through(e, ".pick", "", () => {})}>
      <button type="button" className="pick" role="menuitem" onClick={() => { shut(false); setSaved(undefined); setSent(undefined); setWrites(marked.current) }}><Icon name="keep" />Remember this</button>
      <button type="button" className="pick" role="menuitem" onClick={() => { shut(); void copy(text).then((ok) => setSaid(ok ? "Copied" : "This browser doesn’t let Fenir copy.")) }}><Icon name="copy" />Copy</button>
    </div>} /></span>
  const below = <>
    {writes !== undefined && bot !== undefined && <Fact label="What to remember" text={writes} save="Remember it" onClose={close} onSave={(t) => { setSent(remember({ bot, text: t, chat, message })); close() }} />}
    {change ? <div role="status"><p className="remembered small muted"><Icon name="keep" size={16} />
      {change.how === "refused" ? <><span className="problem">{change.why}</span><button type="button" className="text-button" onClick={() => { setWrites(change.text); letGoOfChange(change.id); setSent(undefined) }}>Change it</button></>
        : <span>{change.how === "waits" ? "To remember when the connection is back" : "Remembering"}: <b>{change.text}</b></span>}</p></div>
      : saved && bot !== undefined && <Remembered key={saved.id} bot={bot} memory={saved.id} text={saved.text} undone={false} />}
    <p className="small muted copied" role="status">{said}</p>
  </>
  return { menu, below }
}
