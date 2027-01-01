// The long texts that go with every message: who a bot is, what it is for, and what a person wrote about themselves.
import { object, parseCarried, parseVersions, type Carried, type ModelRef, type Version } from "@fenir/protocol"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { move } from "../motion.ts"
import { useStore } from "../store.ts"
import { changesRoom, useList } from "../settings/lists.ts"
import { say } from "../words.ts"
import { line, onUpdate } from "./connection.ts"
import { keepMine, letGoOf, save, type, useEdit, type Key } from "./edits.ts"
import { Slide } from "./slide.tsx"
import { app, askMine, Over } from "./state.ts"
import { dayOf, sameDay, timeOf } from "./when.ts"

/** The server's own rough count: one for 4 bytes. */
export const tokensIn = (...texts: string[]): number => Math.ceil(texts.reduce((n, t) => n + new TextEncoder().encode(t.trim()).length, 0) / 4)

/** What texts add to every message, as their model's provider counts them, and how much room they leave. `all`: with all else that goes along, as the server takes it when it decides whether a message fits. */
export function weigh({ rate, judged, room, rest }: Carried, here: number, others: number): { adds: number; all: number; room: number | null; left: "enough" | "little" | "none" } {
  const all = Math.ceil((rest + here + others) * judged)
  return { adds: Math.round(here * (rate ?? 1)), all, room, left: room === null || all <= room / 2 ? "enough" : all < room ? "little" : "none" }
}
/** `here`: our estimate of the texts that are being written. `others`: of what else the person wrote that goes along. `of`: the bot and model that read them, if that is known yet. */
export function Costs({ here, others, of, bot }: { here: number; others: number; of: Carried | undefined; bot: string }) {
  const w = of && weigh(of, here, others), model = of?.name ?? "", tokens = w?.adds ?? here
  return <>
    <span>{!here ? say("Nothing is added to your messages yet.") : of?.rate ? say("{tokens, plural, one {Adds about # token to every message, as {model} counts them.} other {Adds about # tokens to every message, as {model} counts them.}}", { tokens, model }) : say("{tokens, plural, one {Adds about # token to every message.} other {Adds about # tokens to every message.}}", { tokens })}
      {w?.room && here > 0 && w.left === "enough" ? ` ${say("With all else that goes along, that is {share, number, percent} of what {model} can read.", { share: Math.max(0.01, Math.round(w.all / w.room * 100) / 100), model })}` : ""}</span>
    {w?.room && w.left !== "enough" && <> <span className="problem" role="status">{w.left === "none"
      ? say("{model} can’t answer like this: {bot} would start with about {all, number} tokens, and {model} has room for {room, number}. Nothing is cut off. Make it shorter, or choose a model with more room.", { model, bot, all: w.all, room: w.room })
      : say("That leaves {model} little room to work: {bot} starts with about {all, number} of the {room, number} tokens that it can read, before the chat and any files. Make it shorter, or choose a model with more room.", { model, bot, all: w.all, room: w.room })}</span></>}
  </>
}
const asking = new Set<() => void>()
onUpdate((u) => { if (changesRoom(u) || u.kind === "start" || u.kind === "start-over" || u.kind === "far-behind") for (const f of asking) f() })
/** What goes along in a chat, or for a bot that isn't made yet, with its model. It is asked for again when something changed it, and when the connection is back. */
export function useCarried(of: { chat: string } | ModelRef | null): Carried | undefined {
  const [has, setHas] = useState<{ of: string; it: Carried | undefined }>(), ref = of && new URLSearchParams("chat" in of ? { chat: of.chat } : { account: of.account, model: of.model }).toString()
  useEffect(() => {
    if (!ref) return
    let last = 0, soon: ReturnType<typeof setTimeout> | undefined
    const load = () => { const mine = ++last; void askMine("GET", `/v1/room?${ref}`).then((x) => { if (mine === last) setHas({ of: ref, it: parseCarried(x)[0] }) }).catch(() => {}) } // without it, only what the texts themselves take is said
    const again = () => { clearTimeout(soon); soon = setTimeout(load, 200) } // several changes often come together
    load()
    asking.add(again)
    return () => { last = -1; clearTimeout(soon); asking.delete(again) }
  }, [ref])
  return has?.of === ref ? has?.it : undefined
}
/** What the person wrote about themselves goes to every bot, so this is about the one that it leaves the least room. */
export function ProfileCosts({ text }: { text: string }) {
  const room = useList("room"), bots = useStore(app, (a) => a.data.bots), here = tokensIn(text)
  const all = (room ?? []).flatMap((of) => { const b = of.bot === null ? undefined : bots[of.bot], others = b ? tokensIn(b.instructions, b.personality) : 0; return b ? [{ of, others, bot: b.name, w: weigh(of, here, others) }] : [] })
  const most = all.sort((a, b) => (b.w.room ? b.w.all / b.w.room : 0) - (a.w.room ? a.w.all / a.w.room : 0))[0]
  return <p className="small muted"><Costs here={here} others={most?.others ?? 0} of={most?.of} bot={most?.bot ?? ""} /></p>
}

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

type Long = { of: Key; label: string; hint: string; /** What it adds. */ costs?: ReactNode; versions: string; /** Which of the versions in the answer. */ in: string; unseen?: boolean }
export function LongText({ of: k, label, hint, costs, versions, in: name, unseen = false }: Long) {
  const { value } = useEdit(k), id = useId(), box = useRef<HTMLTextAreaElement>(null), text = value ?? ""
  return <div className="long">
    <label htmlFor={id} className={unseen ? "unseen" : "label"}>{label}</label>
    <textarea id={id} className="input" ref={box} value={text} readOnly={value === undefined} placeholder={value === undefined ? "Loading" : hint} {...(costs ? { "aria-describedby": `${id}-costs` } : {})} onChange={(e) => type(k, e.target.value)} />
    <Fate of={k} onSaved={() => box.current?.focus({ preventScroll: true })} />
    <Older versions={versions} name={name} now={text} beside={<span id={`${id}-costs`} className="small muted">{costs}</span>} onUse={(t) => { type(k, t); box.current?.focus() }} />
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
