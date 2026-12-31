// Skills in a chat: picking one with "/", what a bot did with them, and what it would like to save.
import { object, type Bot, type Did, type Message, type Skill } from "@fenir/protocol"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { move, rise } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { refresh, useList } from "../settings/lists.ts"
import { draft, keep } from "./drafts.ts"
import { Markdown } from "./markdown.tsx"
import { fits } from "./menu.tsx"
import { Slide } from "./slide.tsx"
import { askMine, Over } from "./state.ts"

export type Picked = { id: string; name: string }
/** As many as the server takes with one message. */
const most = 3
const spot = (where: string) => `${where} skills`
/** Those that go with what is written there. They stay on this device with it. */
export function pickedFor(where: string): Picked[] {
  try { return (JSON.parse(draft(spot(where))) as Picked[]).filter((p) => typeof p.id === "string" && typeof p.name === "string").slice(0, most) } catch { return [] }
}
export const keepPicked = (where: string, all: Picked[]): void => keep(spot(where), all.length ? JSON.stringify(all) : "")

/** What isn't a skill but is picked in the same way: the bot looks back at this chat. It stands at the start of a message. */
const learn = { id: "learn", name: "/learn", description: "Keep what was learned here, or save how this was done as a workflow" }
/** The word that begins with "/" where one types. */
const slash = (t: HTMLTextAreaElement) => { const m = t.selectionStart === t.selectionEnd ? /(?:^|\s)\/([^\s/]*)$/.exec(t.value.slice(0, t.selectionStart)) : null; return m ? { words: m[1]!, from: t.selectionStart - m[1]!.length - 1 } : undefined }
/** The list over the message box. `onText`: after it changed what is written. */
export function useSlash({ page, bot, text, onText }: { page: string; bot: Bot | undefined; text: React.RefObject<HTMLTextAreaElement | null>; onText: () => void }) {
  const where = page === "/" ? `/ ${bot?.id}` : page // Home has several bots, each with skills of its own
  const [find, setFind] = useState<{ words: string; from: number }>(), [picked, setPicked] = useState(() => pickedFor(where)), [at, setAt] = useState(0), id = useId(), list = useRef<HTMLDivElement>(null)
  const all = useList("skills", !!find), mine = all?.filter((s) => bot && s.bots.includes(bot.id) && !s.off && s.fits.how !== "not-yet")
  const good = (s: Pick<Skill, "name" | "description">, w: string) => (s.name.toLowerCase().startsWith(w) ? 0 : fits(w, s.name.replaceAll("-", " "), s.name) ? 1 : fits(w, s.description) ? 2 : 3)
  const w = find?.words.toLowerCase() ?? "", skills = !find ? [] : (mine ?? []).filter((s) => !picked.some((p) => p.id === s.id)).map((s) => ({ s, good: w ? good(s, w) : 0 })).filter((x) => x.good < 3).sort((x, y) => x.good - y.good || Number(y.s.pinned) - Number(x.s.pinned) || (y.s.used.last ?? 0) - (x.s.used.last ?? 0) || (x.s.name < y.s.name ? -1 : 1)).slice(0, 30).map((x) => x.s)
  // Written out, it needs no picking, and Enter sends it.
  const rows: (typeof learn | Skill)[] = find?.from === 0 && w !== "learn" && "learn".startsWith(w) ? [learn, ...skills] : skills
  // With words that no skill has, it is just a text with a "/" in it.
  const open = !!find && (rows.length > 0 || !w), full = picked.length >= most, now = Math.min(at, rows.length - 1)
  useLayoutEffect(() => setPicked(pickedFor(where)), [where])
  useLayoutEffect(() => setFind(undefined), [page]) // the list stays when the bots only come after one began to type
  useLayoutEffect(() => {
    if (!open || !list.current) return
    list.current.style.maxHeight = `${Math.max(120, Math.min(280, list.current.parentElement!.getBoundingClientRect().top - 24))}px`
    move(list.current, [{ transform: "scale(.94)", opacity: 0 }, { transform: "none", opacity: 1 }], 160)
  }, [open])
  useLayoutEffect(() => { if (open) list.current?.querySelector("[data-chosen]")?.scrollIntoView({ block: "nearest" }) }, [now, open])
  const put = (all: Picked[]) => { keepPicked(where, all); setPicked(all) }
  const look = () => { const f = slash(text.current!); setAt(0); setFind(f); setPicked(pickedFor(where)) }
  function choose(s: typeof learn | Skill): void {
    const t = text.current!, f = find!
    if (s === learn) {
      t.setRangeText("/learn ", f.from, f.from + f.words.length + 1, "end")
      setFind(undefined)
      onText()
      t.focus()
      return
    }
    if (full) return
    t.setRangeText("", f.from, f.from + f.words.length + 1, "end")
    setFind(undefined)
    put([...picked, { id: s.id, name: s.name }])
    onText()
    t.focus()
  }
  return {
    look, picked,
    /** What goes with the message. Then nothing is picked any more. */
    take(): Picked[] { if (picked.length) put([]); setFind(undefined); return picked },
    close: () => setFind(undefined),
    /** True if the key was for the list. */
    key(e: React.KeyboardEvent): boolean {
      if (!open || e.nativeEvent.isComposing) return false
      if (e.key === "Escape") setFind(undefined)
      else if (!rows.length) return false
      else if (e.key === "ArrowDown") setAt((now + 1) % rows.length)
      else if (e.key === "ArrowUp") setAt((now - 1 + rows.length) % rows.length)
      else if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) choose(rows[now]!)
      else return false
      e.preventDefault()
      e.stopPropagation()
      return true
    },
    /** For who can't see the list. */
    aria: { "aria-autocomplete": "list", "aria-haspopup": "listbox", ...(open && rows.length ? { "aria-controls": id, "aria-activedescendant": `${id}${rows[now]!.id}` } : {}) } as const,
    button: <button type="button" className="quiet" aria-label="Skills" title="Skills (/)" aria-expanded={open} onPointerDown={(e) => e.preventDefault()} onClick={() => {
      const t = text.current!
      t.focus()
      if (open) { setFind(undefined); return }
      if (!slash(t)) { t.setRangeText(t.selectionStart > 0 && !/\s/.test(t.value[t.selectionStart - 1]!) ? " /" : "/", t.selectionStart, t.selectionEnd, "end"); onText() }
      look()
    }}><Icon name="skill" size={18} /></button>,
    list: open && <div className="slash" ref={list} onPointerDown={(e) => e.preventDefault()}>
      {full && !rows.includes(learn) ? <p className="small muted" role="status">Three skills go with a message at most. Take one off first.</p>
        : rows.length ? <div role="listbox" id={id} aria-label="Skills">{rows.map((s, i) => <div key={s.id} id={`${id}${s.id}`} className="pick" role="option" aria-selected={i === now} {...(i === now ? { "data-chosen": "" } : {})} onClick={() => choose(s)}><b>{s.name}</b><span className="small">{s.description}</span></div>)}</div>
        : <p className="small muted" role="status">{!all ? "Loading your skills" : mine!.length ? "All of its skills go with this message already." : <>{bot?.name ?? "This bot"} has no skills yet. <a className="text-button" {...linkTo({ id: "skills" })}>Open Skills</a></>}</p>}
    </div>,
    chips: picked.length > 0 && <ul className="picked" aria-label="Skills for this message">{picked.map((p) => <li key={p.id} ref={rise0}><span>{p.name}</span><button type="button" aria-label={`Take ${p.name} off`} onClick={() => { put(picked.filter((x) => x !== p)); text.current!.focus() }}><Icon name="close" size={15} /></button></li>)}</ul>,
  }
}
/** Once, when it comes. */
const rise0 = (e: HTMLElement | null) => { if (e && !e.dataset.came) { e.dataset.came = ""; rise(e) } }

const Name = ({ id, name }: { id: string | null; name: string | null }) => name === null ? <>a skill that is gone now</> : id === null ? <b>{name}</b> : <a className="text-button" {...linkTo({ id: "skill", skill: id })}>{name}</a>
const Names = ({ of }: { of: { id: string | null; name: string | null }[] }) => <>{of.map((s, i) => <span key={s.id ?? i}>{i > 0 && (i === of.length - 1 ? " and " : ", ")}<Name {...s} /></span>)}</>
/** Under a message that the person picked some for. */
export const With = ({ skills }: { skills: NonNullable<Extract<Message, { from: "person" }>["skills"]> }) => <p className="with-skills small muted">With <Names of={skills} /></p>

/** Those that an answer used, in one line. */
export function SkillsIn({ did }: { did: Did[] }) {
  return <p className="remembered small muted"><Icon name="skill" size={16} /><span>Used <Names of={did.flatMap((d) => (d.kind === "skill" ? [{ id: d.skill, name: d.name }] : []))} /></span></p>
}
type Card = Extract<Did, { kind: "skill-card" }>
/** What came of a card, with Undo. */
function Saved({ of: d }: { of: Card }) {
  const [here, setHere] = useState<"undoing" | "undone">(), [problem, setProblem] = useState(""), line = useRef<HTMLParagraphElement>(null), gone = d.undone || here === "undone", name = useRef(d.name)
  if (d.name !== null) name.current = d.name // it goes with the undo
  useLayoutEffect(() => { if (here === "undone") { rise(line.current); if (document.activeElement === document.body) line.current?.focus({ preventScroll: true }) } }, [here])
  async function back() {
    if (here) return
    setHere("undoing")
    setProblem("")
    try { await askMine("POST", `/v1/skills/${d.skill}/undo`, { version: d.version }); setHere("undone"); refresh("skills") } catch (e) {
      if (e instanceof Over) return
      setHere(undefined)
      setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message)
    }
  }
  const made = d.what === "made"
  return <div role="status"><p className="remembered small muted" ref={line} tabIndex={-1}><Icon name="skill" size={16} />
    {gone ? <span>{made ? <>You took back saving {name.current === null ? "a skill" : <del>{name.current}</del>}.</> : <>You took back a change to <Name id={d.skill} name={d.name} />.</>}</span>
      : <><span>{made ? "Saved as a skill: " : "Changed the skill "}<Name id={d.skill} name={d.name} /></span>
        {d.name !== null && d.version !== null && <button type="button" className="text-button" aria-label={`Undo: ${d.name}`} aria-disabled={!!here} onClick={() => void back()}>{here ? "Undoing" : "Undo"}</button>}</>}</p>
    {problem && <p className="problem small" role="alert">{problem}</p>}</div>
}

/** What a bot suggests after "/learn". */
export function SkillCard({ of: given, bot }: { of: Card; bot: Bot | undefined }) {
  const [here, setHere] = useState<Card>(), [saying, setSaying] = useState<"done" | "declined">(), [open, setOpen] = useState(false), [problem, setProblem] = useState(""), end = useRef<HTMLDivElement>(null), pressed = useRef(false), id = useId()
  const d = given.answer === "open" ? here ?? given : given, name = bot?.name ?? "Fenir", made = d.what === "made"
  useLayoutEffect(() => { if (d.answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [d.answer])
  async function say(answer: "done" | "declined") {
    if (saying) return
    pressed.current = true
    setSaying(answer)
    setProblem("")
    try {
      const c = object(object(await askMine("POST", `/v1/skill-cards/${d.id}`, { answer }), "answer").card, "card")
      setHere({ ...d, answer: c.answer === "done" ? "done" : "declined", version: typeof c.version === "number" ? c.version : null })
      refresh("skills")
    } catch (e) { if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. It’s never saved twice.` : (e as Error).message) } finally { setSaying(undefined) }
  }
  if (d.answer !== "open") return <div ref={end} tabIndex={-1}>{d.answer === "done" ? <Saved of={d} /> : <p className="small muted">{made ? "Not saved as a skill" : "The skill wasn’t changed"}{d.name === null ? "" : `: ${d.name}`}.</p>}</div>
  return <div className="suggested" role="group" aria-label={`${name}’s skill`}>
    <p className="small muted">{made ? `${name} would save this as a skill:` : `${name} would change this skill:`}</p>
    <p><b>{d.name}</b>{d.description !== null && <span className="small">{d.description}</span>}</p>
    <div><button type="button" className="text-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? "Hide what it says" : "Read what it says"}</button>
      <Slide open={open} id={id}>{() => <div className="skill-card-text" tabIndex={0} role="region" aria-label="What it says"><Markdown text={d.text ?? ""} /></div>}</Slide></div>
    <div className="buttons"><button type="button" className="button first" aria-disabled={!!saying} onClick={() => void say("done")}>{saying === "done" ? "Saving" : made ? "Save it" : "Change it"}</button><button type="button" className="button" aria-disabled={!!saying} onClick={() => void say("declined")}>{saying === "declined" ? "Saying no" : "No"}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
