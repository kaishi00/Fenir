// Skills in a chat: picking one with "/", what a bot did with them, and what it would like to save.
import { object, type Bot, type Did, type PickedSkill, type Skill } from "@fenir/protocol"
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
import { allOf, rich, say } from "../words.ts"
import { rectOf } from "../look/size.ts"

export type Picked = { id: string; name: string }
const spot = (where: string) => `${where} skills`
/** Those that go with what is written there. They stay on this device with it. */
export function pickedFor(where: string): Picked[] {
  try { return (JSON.parse(draft(spot(where))) as Picked[]).filter((p) => typeof p.id === "string" && typeof p.name === "string") } catch { return [] }
}
export const keepPicked = (where: string, all: Picked[]): void => keep(spot(where), all.length ? JSON.stringify(all) : "")

/** Those of a message that is taken back, before what was picked there since. */
export const pickAgain = (where: string, all: Picked[]): void => keepPicked(where, [...all, ...pickedFor(where).filter((p) => !all.some((s) => s.id === p.id))])

/** What isn't a skill but is picked in the same way: the bot looks back at this chat. It stands at the start of a message. */
const learn = { id: "learn", name: "/learn" }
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
  const open = !!find && (rows.length > 0 || !w), now = Math.min(at, rows.length - 1)
  useLayoutEffect(() => setPicked(pickedFor(where)), [where])
  useLayoutEffect(() => setFind(undefined), [page]) // the list stays when the bots only come after one began to type
  useLayoutEffect(() => {
    if (!open || !list.current) return
    list.current.style.maxHeight = `${Math.max(120, Math.min(280, rectOf(list.current.parentElement!).top - 24))}px`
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
    button: <button type="button" className="quiet" aria-label={say("Skills", "the page, and the list of them")} title={say("Skills (/)", "a button, and the key that does the same")} aria-expanded={open} onPointerDown={(e) => e.preventDefault()} onClick={() => {
      const t = text.current!
      t.focus()
      if (open) { setFind(undefined); return }
      if (!slash(t)) { t.setRangeText(t.selectionStart > 0 && !/\s/.test(t.value[t.selectionStart - 1]!) ? " /" : "/", t.selectionStart, t.selectionEnd, "end"); onText() }
      look()
    }}><Icon name="skill" size={18} /></button>,
    list: open && <div className="slash" ref={list} onPointerDown={(e) => e.preventDefault()}>
      {rows.length ? <div role="listbox" id={id} aria-label={say("Skills", "the page, and the list of them")}>{rows.map((s, i) => <div key={s.id} id={`${id}${s.id}`} className="pick" role="option" aria-selected={i === now} {...(i === now ? { "data-chosen": "" } : {})} onClick={() => choose(s)}><b>{s.name}</b><span className="small">{"description" in s ? s.description : say("Keep what was learned here, or save how this was done as a workflow")}</span></div>)}</div>
        : <p className="small muted" role="status">{!all ? say("Loading your skills") : mine!.length ? say("All of its skills go with this message already.") : <>{bot ? say("{name} has no skills yet.", { name: bot.name }) : say("This bot has no skills yet.")} <a className="text-button" {...linkTo({ id: "skills" })}>{say("Open Skills")}</a></>}</p>}
    </div>,
    chips: picked.length > 0 && <ul className="picked" aria-label={say("Skills for this message")}>{picked.map((p) => <li key={p.id} ref={rise0}><span>{p.name}</span><button type="button" aria-label={say("Take {name} off", { name: p.name })} onClick={() => { put(picked.filter((x) => x !== p)); text.current!.focus() }}><Icon name="close" size={15} /></button></li>)}</ul>,
  }
}
/** Once, when it comes. */
const rise0 = (e: HTMLElement | null) => { if (e && !e.dataset.came) { e.dataset.came = ""; rise(e) } }

const Name = ({ id, name }: { id: string | null; name: string | null }) => name === null ? <>{say("a skill that is gone now")}</> : id === null ? <b>{name}</b> : <a className="text-button" {...linkTo({ id: "skill", skill: id })}>{name}</a>
const Names = ({ of }: { of: PickedSkill[] }) => <>{allOf(of.map((s) => <Name {...s} />))}</>
/** Under a message that the person picked some for. */
export const With = ({ skills }: { skills: PickedSkill[] }) => <p className="with-skills small muted">{rich("With {skills}", { skills: <Names of={skills} /> })}</p>

/** Those that an answer used, in one line. */
export function SkillsIn({ did }: { did: Did[] }) {
  return <p className="remembered small muted"><Icon name="skill" size={16} /><span>{rich("Used {skills}", { skills: <Names of={did.flatMap((d) => (d.kind === "skill" ? [{ id: d.skill, name: d.name }] : []))} /> })}</span></p>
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
      setProblem(e instanceof NoAnswer ? `${e.message} ${say("Try again when it’s back.")}` : (e as Error).message)
    }
  }
  const made = d.what === "made"
  return <div role="status"><p className="remembered small muted" ref={line} tabIndex={-1}><Icon name="skill" size={16} />
    {gone ? <span>{!made ? rich("You took back a change to {skill}.", { skill: <Name id={d.skill} name={d.name} /> }) : name.current === null ? say("You took back saving a skill.") : rich("You took back saving {skill}.", { skill: <del>{name.current}</del> })}</span>
      : <><span>{made ? rich("Saved as a skill: {skill}", { skill: <Name id={d.skill} name={d.name} /> }) : rich("Changed the skill {skill}", { skill: <Name id={d.skill} name={d.name} /> })}</span>
        {d.name !== null && d.version !== null && <button type="button" className="text-button" aria-label={say("Undo: {name}", { name: d.name })} aria-disabled={!!here} onClick={() => void back()}>{here ? say("Undoing", "what is being done") : say("Undo", "a button that takes something back")}</button>}</>}</p>
    {problem && <p className="problem small" role="alert">{problem}</p>}</div>
}

/** What a bot suggests after "/learn". */
export function SkillCard({ of: given, bot }: { of: Card; bot: Bot | undefined }) {
  const [here, setHere] = useState<Card>(), [saying, setSaying] = useState<"done" | "declined">(), [open, setOpen] = useState(false), [problem, setProblem] = useState(""), end = useRef<HTMLDivElement>(null), pressed = useRef(false), id = useId()
  const d = given.answer === "open" ? here ?? given : given, name = bot?.name ?? "Fenir", made = d.what === "made"
  useLayoutEffect(() => { if (d.answer !== "open" && pressed.current) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [d.answer])
  async function tell(answer: "done" | "declined") {
    if (saying) return
    pressed.current = true
    setSaying(answer)
    setProblem("")
    try {
      const c = object(object(await askMine("POST", `/v1/skill-cards/${d.id}`, { answer }), "answer").card, "card")
      setHere({ ...d, answer: c.answer === "done" ? "done" : "declined", version: typeof c.version === "number" ? c.version : null })
      refresh("skills")
    } catch (e) { if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} ${say("Try again when it’s back. It’s never saved twice.")}` : (e as Error).message) } finally { setSaying(undefined) }
  }
  if (d.answer !== "open") return <div ref={end} tabIndex={-1}>{d.answer === "done" ? <Saved of={d} /> : <p className="small muted">{d.name === null ? (made ? say("Not saved as a skill.") : say("The skill wasn’t changed.")) : made ? say("Not saved as a skill: {name}.", { name: d.name }) : say("The skill {name} wasn’t changed.", { name: d.name })}</p>}</div>
  return <div className="suggested" role="group" aria-label={say("{name}’s skill", { name })}>
    <p className="small muted">{made ? say("{name} would save this as a skill:", { name }) : say("{name} would change this skill:", { name })}</p>
    <p><b>{d.name}</b>{d.description !== null && <span className="small">{d.description}</span>}</p>
    <div><button type="button" className="text-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{open ? say("Hide what it says") : say("Read what it says")}</button>
      <Slide open={open} id={id}>{() => <div className="skill-card-text" tabIndex={0} role="region" aria-label={say("What it says")}><Markdown text={d.text ?? ""} /></div>}</Slide></div>
    <div className="buttons"><button type="button" className="button first" aria-disabled={!!saying} onClick={() => void tell("done")}>{saying === "done" ? say("Saving", "what is being done") : made ? say("Save it") : say("Change it")}</button><button type="button" className="button" aria-disabled={!!saying} onClick={() => void tell("declined")}>{saying === "declined" ? say("Saying no") : say("No", "a button that answers a question")}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
