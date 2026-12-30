// One skill: what it says, who has it, its files and its older versions.
import { object, text, type SkillVersion, type SkillWhole } from "@fenir/protocol"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { line } from "../chats/connection.ts"
import { Markdown } from "../chats/markdown.tsx"
import { Slide } from "../chats/slide.tsx"
import { app, askMine, Over } from "../chats/state.ts"
import { dayOf, timeOf } from "../chats/when.ts"
import { rise } from "../motion.ts"
import { go, linkTo } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { useStore } from "../store.ts"
import { Import } from "./import.tsx"
import { usedOf } from "./page.tsx"
import { bodyOf, dropSkill, give, needsOf, putSkill, setSkill, size, skillIn, useSkill, whyNot } from "./skills.ts"
import { BotSwitches, Change, hasDraft, WriteNew } from "./write.tsx"

export const SkillPage = ({ at }: { at: string }) => at === "new" ? <WriteNew /> : at === "import" ? <Import /> : <One key={at} id={at} />

function One({ id }: { id: string }) {
  const { skill: s, whole, gone } = useSkill(id), told = useStore(line, (l) => l.told), bots = useStore(app, (a) => a.data.bots), [edits, setEdits] = useState(() => hasDraft(id)), [problem, setProblem] = useState(""), edit = useRef<HTMLButtonElement>(null), uses = useId(), pins = useId()
  if (gone) return <div className="empty"><h2 className="lead">This skill isn’t here</h2><p className="muted">It may have been deleted, or its bot took it back.</p><a className="button" {...linkTo({ id: "skills" })}>See all skills</a></div>
  if (!s) return <p className="muted" role="status">{told ? "This skill hasn’t been loaded on this device yet. It comes when the connection is back." : "Loading"}</p>
  const set = (how: Parameters<typeof setSkill>[1]) => { setProblem(""); void setSkill(id, how).catch((e) => { if (!(e instanceof Over)) setProblem(whyNot(e)) }) }
  const needs = needsOf(s.fits), from = s.origin === "written" ? "Written in Fenir" : s.origin === "imported" ? "Imported" : `Made by ${(s.bot && bots[s.bot]?.name) ?? "a bot"}`
  return <div className="one-skill">
    {edits && whole ? <Change of={whole} onDone={() => { setEdits(false); requestAnimationFrame(() => edit.current?.focus()) }} /> : <>
      <header><h2 className="lead">{s.name}</h2><p>{s.description}</p><p className="small muted">{from}, {usedOf(s)}. About {s.tokens.toLocaleString("en-US")} tokens in each chat that opens it.</p>
        {needs && <p className="small skill-needs">{needs}</p>}</header>
      <section><div className="skill-head"><h2>How it’s done</h2>{whole && <button type="button" className="button" ref={edit} onClick={() => setEdits(true)}>Edit</button>}</div>
        {whole ? <div className="skill-text"><Markdown text={bodyOf(whole.text)} /></div> : <p className="muted" role="status">{told ? "It comes when the connection is back." : "Loading"}</p>}
        {whole?.compatibility && <p className="small muted">What it says it needs: {whole.compatibility}</p>}</section></>}
    <section><h2>Who can use it</h2><BotSwitches label="Who can use it" has={s.bots} onChange={(x) => set({ bots: x })} /></section>
    <section className="turn"><div><b id={uses}>In use</b><p className="small muted" id={`${uses}more`}>When this is off, no bot uses it any more, also in chats where one has read it. It stays here.</p></div>
      <button type="button" className="switch" role="switch" aria-checked={!s.off} aria-labelledby={uses} aria-describedby={`${uses}more`} onClick={() => set({ off: !s.off })} /></section>
    <section className="turn"><div><b id={pins}>Pinned</b><p className="small muted" id={`${pins}more`}>It stays on top of the list, and its bots have it in view first.</p></div>
      <button type="button" className="switch" role="switch" aria-checked={s.pinned} aria-labelledby={pins} aria-describedby={`${pins}more`} onClick={() => set({ pinned: !s.pinned })} /></section>
    <p className="problem small" role="alert">{problem}</p>
    {whole && whole.files.length > 1 && <section><h2>Its files</h2><ul className="skill-files">{whole.files.map((f) => <File key={`${whole.version} ${f.path}`} skill={id} path={f.path} size={f.size} />)}</ul></section>}
    {whole && whole.versions.length > 1 && <Versions of={whole} />}
    <End id={id} name={s.name} />
  </div>
}

/** A text of the skill, which comes when it is opened. */
function useText(skill: string, path: string, version?: number) {
  const [got, setGot] = useState<string | null>(), [problem, setProblem] = useState("")
  async function load() {
    if (got !== undefined) return
    setProblem("")
    try { const { text: t } = object(await askMine("GET", `/v1/skills/${skill}/file?path=${encodeURIComponent(path)}${version === undefined ? "" : `&version=${version}`}`), "answer"); setGot(t === null ? null : text(t, "text")) }
    catch (e) { if (!(e instanceof Over)) setProblem((e as Error).message) }
  }
  return { got, problem, load }
}
function File({ skill, path, size: bytes }: { skill: string; path: string; size: number }) {
  const [open, setOpen] = useState(false), { got, problem, load } = useText(skill, path), id = useId()
  return <li><button type="button" className="pick" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); void load() }}><Icon name="down" size={15} /><span className="words">{path}</span><span className="small">{size(bytes)}</span></button>
    <Slide open={open} id={id}>{() => <Text got={got} problem={problem} label={path} />}</Slide></li>
}
const Text = ({ got, problem, label }: { got: string | null | undefined; problem: string; label: string }) => problem ? <p className="problem small" role="alert">{problem}</p>
  : got === undefined ? <p className="small muted" role="status">Loading</p> : got === null ? <p className="small muted">This isn’t a text, so it can’t be shown here. It’s in the file you export.</p>
  : <pre className="skill-raw" tabIndex={0} role="region" aria-label={label}>{got}</pre>

function Versions({ of: s }: { of: SkillWhole }) {
  const [open, setOpen] = useState(false), id = useId()
  return <section><button type="button" className="text-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Older versions</button>
    <Slide open={open} id={id}>{() => <ul className="skill-files">{s.versions.filter((v) => v.version !== s.version).map((v) => <Old key={v.version} of={s} v={v} />)}</ul>}</Slide></section>
}
function Old({ of: s, v }: { of: SkillWhole; v: SkillVersion }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [no, setNo] = useState(""), { got, problem, load } = useText(s.id, "SKILL.md", v.version), id = useId(), name = `${dayOf(v.at)} at ${timeOf(v.at)}`
  async function back() {
    if (busy) return
    setBusy(true)
    setNo("")
    try { putSkill(skillIn(await askMine("POST", `/v1/skills/${s.id}/back`, { version: v.version, was: s.version }))) } catch (e) { if (!(e instanceof Over)) setNo(whyNot(e)) } finally { setBusy(false) }
  }
  return <li><button type="button" className="pick" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); void load() }}><Icon name="down" size={15} /><span className="words">{name}</span><span className="small">{v.by === "bot" ? "by a bot" : "by you"}</span></button>
    <Slide open={open} id={id}>{() => <><Text got={got === null || got === undefined ? got : bodyOf(got)} problem={problem} label={`Version of ${name}`} />
      <div className="buttons"><button type="button" className="button" aria-disabled={busy} onClick={() => void back()}>{busy ? "Going back" : "Go back to this one"}</button></div><p className="problem small" role="alert">{no}</p></>}</Slide></li>
}

function End({ id, name }: { id: string; name: string }) {
  const [asks, setAsks] = useState(false), [busy, setBusy] = useState<"export" | "delete">(), [problem, setProblem] = useState(""), box = useRef<HTMLDivElement>(null), from = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { if (asks) { rise(box.current); box.current?.scrollIntoView({ block: "nearest" }); box.current?.querySelector("button")?.focus({ preventScroll: true }) } }, [asks])
  async function run(what: "export" | "delete") {
    if (busy) return
    setBusy(what)
    setProblem("")
    try {
      if (what === "export") { const x = object(await askMine("GET", `/v1/skills/${id}/export`), "answer"); give(text(x.name, "name"), text(x.zip, "zip")) }
      else {
        // One that is gone already is what was asked for.
        await askMine("DELETE", `/v1/skills/${id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
        go({ id: "skills" })
        dropSkill(id)
      }
    } catch (e) { if (!(e instanceof Over)) setProblem(e instanceof NoAnswer && what === "delete" ? `${e.message} It may be deleted already. Try again to be sure.` : (e as Error).message) } finally { setBusy(undefined) }
  }
  const stay = () => { setAsks(false); requestAnimationFrame(() => from.current?.focus()) }
  return <section>
    {asks ? <div className="skill-ask" ref={box} role="group" aria-label={`Delete ${name}`} onKeyDown={(e) => { if (e.key === "Escape") stay() }}><p><b>Delete {name}, with all its versions?</b> <span className="muted">Your bots stop using it, also in chats where they’ve read it. This can’t be undone.</span></p>
      <div className="buttons"><button type="button" className="button first" aria-disabled={!!busy} onClick={() => void run("delete")}>{busy === "delete" ? "Deleting" : "Delete it"}</button><button type="button" className="button quiet-button" onClick={stay}>Keep it</button></div></div>
      : <div className="buttons"><button type="button" className="button" aria-disabled={!!busy} onClick={() => void run("export")}>{busy === "export" ? "Getting it" : "Export as a file"}</button><button type="button" className="button" ref={from} onClick={() => { setProblem(""); setAsks(true) }}>Delete</button></div>}
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
