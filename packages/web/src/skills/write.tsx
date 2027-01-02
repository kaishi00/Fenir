// Writing a skill, and changing one. What is typed stays on this device until it is saved.
import { type Skill, type SkillWhole } from "@fenir/protocol"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Face } from "../chats/bot.tsx"
import { draft, keep } from "../chats/drafts.ts"
import { useBots } from "../chats/lists.tsx"
import { newId } from "../ids.ts"
import { askMine, Over } from "../chats/state.ts"
import { tokensIn } from "../chats/texts.tsx"
import { Field } from "../gate/fields.tsx"
import { rise } from "../motion.ts"
import { go, linkTo, pathOf } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { say } from "../words.ts"
import { bodyOf, costs, putSkill, skillIn } from "./skills.ts"

/** Which of the person's bots have it. `taken`: those that have another one of this name. */
export function BotSwitches({ has, taken = [], onChange, label }: { has: string[]; taken?: string[]; onChange: (bots: string[]) => void; label: string }) {
  const bots = useBots(), id = useId()
  return <ul className="skill-bots" aria-label={label}>{bots.map((b) => { const on = has.includes(b.id), not = !on && taken.includes(b.id); return <li key={b.id}>
    <Face bot={b} /><span id={`${id}${b.id}`}>{b.name}{not && <span className="small muted"> {say("It already has one of this name.")}</span>}</span>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-disabled={not} aria-labelledby={`${id}${b.id}`} onClick={() => { if (!not) onChange(on ? has.filter((x) => x !== b.id) : [...has, b.id]) }} /></li> })}</ul>
}

type Draft = { id: string; name: string; description: string; instructions: string; bots?: string[]; was?: number }
export const pathFor = (skill: string) => pathOf({ id: "skill", skill })
const read = (at: string): Draft | undefined => { try { return JSON.parse(draft(at)) as Draft } catch { return undefined } }
export const hasDraft = (skill: string): boolean => read(pathFor(skill)) !== undefined
/** As the server names it. */
const slug = (name: string) => name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "")
const longest = { name: 64, description: 1024 }
function Room({ text, max }: { text: string; max: number }) {
  const left = max - text.trim().length
  return <span className={left < 0 ? "small problem" : "small muted"}>{left < 0 ? say("{n, plural, one {# character too long} other {# characters too long}}", { n: -left }) : say("{n, plural, one {Room for # more character} other {Room for # more characters}}", { n: left })}</span>
}

export function WriteNew() {
  const [first] = useBots()
  return <Form skill="new" start={{ id: newId(), name: "", description: "", instructions: "" }} {...(first ? { first: first.id } : {})} onDone={(s) => go({ id: "skill", skill: s.id })} />
}
export function Change({ of, onDone }: { of: SkillWhole; onDone: () => void }) {
  return <Form skill={of.id} now={of} start={{ id: of.id, name: of.name, description: of.description, instructions: bodyOf(of.text), was: of.version }} onDone={onDone} />
}
function Form({ skill, start, now, first, onDone }: { skill: string; start: Draft; now?: SkillWhole; first?: string; onDone: (s: Skill) => void }) {
  const at = pathFor(skill), [d, setD] = useState(() => read(at) ?? start), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [secret, setSecret] = useState(false), id = useId()
  const name = useRef<HTMLInputElement>(null), description = useRef<HTMLTextAreaElement>(null), instructions = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null)
  const bots = d.bots ?? (first ? [first] : []), called = slug(d.name), stale = now !== undefined && d.was !== undefined && now.version > d.was && !busy
  const put = (o: Partial<Draft>) => { const next = { ...d, ...o }; setProblem(""); setSecret(false); setD(next); keep(at, JSON.stringify(next)) }
  useLayoutEffect(() => { if (now) { rise(form.current); instructions.current?.focus({ preventScroll: true }) } }, [])
  // The first of the bots can come after the page.
  useEffect(() => { if (!now) name.current?.focus({ preventScroll: true }) }, [])
  async function save(anyway = false) {
    if (busy) return
    const [without, why] = !called ? [name, say("Give it a name first.")] : !d.description.trim() ? [description, say("Say when a bot should use it. Without that, none would know.")] : !d.instructions.trim() ? [instructions, say("Write how it’s done first.")] : [undefined, ""]
    if (without) { setProblem(why); without.current?.focus(); return }
    setBusy(true)
    setProblem("")
    setSecret(false)
    const body = { name: d.name.trim(), description: d.description, instructions: d.instructions, ...(anyway ? { anyway } : {}) }
    try {
      const saved = skillIn(now ? await askMine("PUT", `/v1/skills/${now.id}`, { ...body, was: d.was }) : await askMine("POST", "/v1/skills", { ...body, id: d.id, bots }))
      keep(at, "")
      putSkill(saved)
      onDone(saved)
    } catch (e) {
      if (e instanceof Over) return
      setBusy(false)
      setSecret(e instanceof Refused && e.status === 422) // something in it looks like a password
      setProblem(e instanceof NoAnswer ? `${e.message} ${say("Try again when it’s back. What you wrote stays here, and is never saved twice.")}` : (e as Error).message)
    }
  }
  return <form className="skill-form" ref={form} onSubmit={(e) => { e.preventDefault(); void save() }}>
    {!now && <p className="muted">{say("Write it as you would for someone who does this for the first time. Your bot reads all of it whenever the work comes up.")}</p>}
    <div><Field label={say("Name", "of a skill")} ref={name} value={d.name} onChange={(x) => put({ name: x })} maxLength={longest.name} placeholder={say("trip-plan", "an example of a skill’s name: small letters and hyphens")} autoComplete="off" autoCapitalize="none" />
      {called && called !== d.name.trim() && now?.origin !== "imported" && <p className="small muted">{say("It will be called {name}.", { name: called })}</p>}</div>
    <div className="long"><label htmlFor={`${id}when`} className="label">{say("What it does, and when to use it")}</label>
      <textarea id={`${id}when`} ref={description} className="input short" rows={2} value={d.description} maxLength={longest.description} aria-describedby={`${id}seen`} placeholder={say("Plans a trip day by day. Use it when we want to go somewhere.")} onChange={(e) => put({ description: e.target.value.replace(/\n/g, " ") })} />
      <div className="under"><span className="small muted" id={`${id}seen`}>{say("By this alone a bot decides whether to open it.")}</span>{d.description.length > longest.description - 200 && <Room text={d.description} max={longest.description} />}</div></div>
    <div className="long"><label htmlFor={`${id}how`} className="label">{say("How it’s done")}</label>
      <textarea id={`${id}how`} ref={instructions} className="input" value={d.instructions} aria-describedby={`${id}costs`} placeholder={say("1. Ask for the days and who comes along.\n2. Look up the weather and what is open.\n3. End with a table, one row a day.")} onChange={(e) => put({ instructions: e.target.value })} />
      {d.instructions.trim() && <p className="small muted" id={`${id}costs`}>{costs(tokensIn(d.instructions))}</p>}</div>
    {!now && <section><h2>{say("Who can use it")}</h2><BotSwitches label={say("Who can use it")} has={bots} onChange={(x) => put({ bots: x })} /></section>}
    {stale && <p className="small" role="alert"><b>{say("This was changed somewhere else while you wrote.")}</b> <button type="button" className="text-button" onClick={() => put({ was: now.version })}>{say("Keep mine")}</button> <button type="button" className="text-button" onClick={() => { keep(at, ""); setProblem(""); setD(start) }}>{say("Take the new one")}</button></p>}
    <p className="problem small" role="alert">{problem}</p>
    <div className="buttons"><button className="button first" aria-disabled={busy || stale} onClick={(e) => { if (stale) e.preventDefault() }}>{busy ? say("Saving", "what is being done") : say("Save", "a button")}</button>
      {secret && <button type="button" className="button" onClick={() => void save(true)}>{say("Save it anyway")}</button>}
      {now ? <button type="button" className="button quiet-button" onClick={() => { keep(at, ""); onDone(now) }}>{say("Cancel", "a button")}</button> : <a className="button quiet-button" {...linkTo({ id: "skills" })}>{say("Not now")}</a>}</div>
  </form>
}
