// The long texts that go with every message: who a bot is, what it is for, and what a person wrote about themselves.
import { object, parseVersions, type Version } from "@fenir/protocol"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { move } from "../motion.ts"
import { useStore } from "../store.ts"
import { line } from "./connection.ts"
import { keepMine, letGoOf, save, type, useEdit, type Key } from "./edits.ts"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"
import { dayOf, sameDay, timeOf } from "./when.ts"

const number = (n: number) => n.toLocaleString("en-US")
/** The server's own rough count: one for 4 bytes. */
export const tokensIn = (...texts: string[]): number => Math.ceil(texts.reduce((n, t) => n + new TextEncoder().encode(t.trim()).length, 0) / 4)
export const costs = (n: number): string => (n ? `Adds about ${number(n)} tokens to every message.` : "Nothing is added to your messages yet.")

export const hints = { instructions: "Plan our meals for the week. We’re four, and one of us eats no meat. End with a shopping list.", personality: "You are patient and a little dry. Say it plainly when you disagree." }

/** What became of an edit, and what one can do about it. */
export function Fate({ of: k, over = 0, onSaved }: { of: Key; over?: number; onSaved?: () => void }) {
  const { edit: e, else: other } = useEdit(k), on = useStore(line, (l) => l.on), [said, setSaid] = useState(""), was = useRef(e?.how), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const before = was.current
    was.current = e?.how
    if (e) setSaid(""); else if (before === "saving" || before === "waits") setSaid("Saved")
  }, [e?.how])
  useEffect(() => { if (e && !box.current?.dataset.came) { if (box.current) box.current.dataset.came = "1"; move(box.current, [{ transform: "translateY(-6px)" }, { transform: "none" }], 200) } }, [!e])
  const held = useRef(false)
  // The button for it goes away once it is saved, and whoever pressed it goes on in the text.
  useEffect(() => { if (e || !held.current) return; held.current = false; if (document.activeElement === document.body) onSaved?.() })
  return <>
    {e && <div className="fate" ref={box} onFocus={() => { held.current = true }} onBlur={(e) => { if (e.relatedTarget) held.current = false }}>
      {other ? <><p className="small"><b>This was changed on another device while you wrote.</b></p><div className="buttons"><button type="button" className="button first" aria-disabled={over > 0} onClick={() => { if (over <= 0) keepMine(k) }}>Save mine</button><button type="button" className="button" onClick={() => letGoOf(k)}>Take the other one</button></div></>
        : e.how === "waits" ? <p className="small muted">{on ? "Saving" : "Not saved yet. It’s kept here, and goes out when the connection is back."}</p>
        : <div className="buttons"><button type="button" className="button first" aria-disabled={e.how === "saving" || over > 0} onClick={() => { if (e.how !== "saving" && over <= 0) void save(k) }}>{e.how === "saving" ? "Saving" : "Save"}</button>{e.how === "written" && <button type="button" className="button quiet-button" onClick={() => letGoOf(k)}>Undo</button>}</div>}
      {e.why && !other && <p className="problem small" role="alert">{e.why}</p>}
    </div>}
    <p className="small muted" role="status">{said}</p>
  </>
}

export function Room({ text, max }: { text: string; max: number }) {
  const left = max - text.trim().length
  return <span className={left < 0 ? "small problem" : "small muted"}>{left < 0 ? `${number(-left)} characters too long` : `Room for ${number(left)} more characters`}</span>
}
type Long = { of: Key; label: string; hint: string; max: number; versions: string; /** Which of the versions in the answer. */ in: string; unseen?: boolean }
export function LongText({ of: k, label, hint, max, versions, in: name, unseen = false }: Long) {
  const { value } = useEdit(k), id = useId(), box = useRef<HTMLTextAreaElement>(null), text = value ?? ""
  return <div className="long">
    <label htmlFor={id} className={unseen ? "unseen" : "label"}>{label}</label>
    <textarea id={id} className="input" ref={box} value={text} readOnly={value === undefined} placeholder={value === undefined ? "Loading" : hint} aria-describedby={`${id}-room`} onChange={(e) => type(k, e.target.value)} />
    <Fate of={k} over={text.trim().length - max} onSaved={() => box.current?.focus({ preventScroll: true })} />
    <Older versions={versions} name={name} now={text} beside={<span id={`${id}-room`}><Room text={text} max={max} /></span>} onUse={(t) => { type(k, t); box.current?.focus() }} />
  </div>
}

const until = (at: number) => `Until ${sameDay(at, Date.now()) ? `today at ${timeOf(at)}` : `${dayOf(at).replace("Yesterday", "yesterday")} at ${timeOf(at)}`}`
/** What was there before. One that is put back can be looked at before it is saved. */
function Older({ versions, name, now, beside, onUse }: { beside: ReactNode; versions: string; name: string; now: string; onUse: (text: string) => void }) {
  const [open, setOpen] = useState(false), [all, setAll] = useState<Version[]>(), [problem, setProblem] = useState(""), id = useId()
  async function load() {
    setProblem("")
    try { setAll(parseVersions(object(await askMine("GET", versions), "answer")[name])) } catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) }
  }
  return <div className="older">
    <p className="under">{beside}<button type="button" className="text-button small" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); if (!open) void load() }}>Older versions</button></p>
    <Slide open={open} id={id}>{() => <>
      {!all && !problem && <p className="small muted" role="status">Loading</p>}
      {all && !all.length && <p className="small muted">There are none yet. The last 20 are kept.</p>}
      {all && all.length > 0 && <ul>{all.map((v) => <li key={v.until}><p className="small muted">{until(v.until)}</p><p className="old-text">{v.text || "Empty"}</p>
        {v.text !== now && <button type="button" className="button" aria-label={`Put back the one ${until(v.until).toLowerCase()}`} onClick={() => { onUse(v.text); setOpen(false) }}>Put back</button>}</li>)}</ul>}
      <p className="problem small" role="alert">{problem}</p>
      {problem && <button type="button" className="button" onClick={() => void load()}>Try again</button>}
    </>}</Slide>
  </div>
}
