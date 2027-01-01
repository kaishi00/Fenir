// Importing a skill that someone made: a SKILL.md, a zip file or a folder. It is only looked at until the person says so.
import { largestSkill, object, parseSkillLook, type Skill, type SkillLimits, type SkillLook } from "@fenir/protocol"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { useBots } from "../chats/lists.tsx"
import { Markdown } from "../chats/markdown.tsx"
import { newId } from "../ids.ts"
import { Slide } from "../chats/slide.tsx"
import { askMine, Over } from "../chats/state.ts"
import { rise } from "../motion.ts"
import { go } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { Choice } from "../settings/settings.tsx"
import { useList } from "../settings/lists.ts"
import { all as listed, say } from "../words.ts"
import { base64, bodyOf, costs, needsOf, putSkill, size, skillIn } from "./skills.ts"
import { BotSwitches } from "./write.tsx"

type Given = { zip: string } | { text: string } | { files: { path: string; data: string }[] }
class TooMuch extends Error {}
/** What was chosen, as the server takes it. It checks all of this again, also when what it allows hasn’t come yet. The rubbish that computers leave in folders isn't even read. */
async function read(all: File[], folder: boolean, most: SkillLimits | undefined): Promise<Given> {
  const files = folder ? all.filter((f) => !/(?:^|\/)(?:\.git|node_modules)\/|\.DS_Store$|Thumbs\.db$/.test(f.webkitRelativePath)) : all
  if (most && most.files !== null && files.length > most.files) throw new TooMuch(say("A skill has at most {most, number} files. This folder has {n, number}.", { most: most.files, n: files.length }))
  if (files.reduce((n, f) => n + f.size, 0) > (most?.mb ?? largestSkill) * 2 ** 20) throw new TooMuch(say("A skill has at most {most, number} MB. This is larger.", { most: most?.mb ?? largestSkill }))
  if (folder) return { files: await Promise.all(files.map(async (f) => ({ path: f.webkitRelativePath, data: await base64(f) }))) }
  const [one] = files
  return /\.(?:md|markdown|txt)$/i.test(one!.name) ? { files: [{ path: "SKILL.md", data: await base64(one!) }] } : { zip: await base64(one!) }
}

export function Import() {
  const most = useList("skill-limits")
  const [look, setLook] = useState<{ of: SkillLook; given: Given; id: string }>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [over, setOver] = useState(false), file = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), turn = useRef(0)
  async function take(all: File[], asFolder: boolean) {
    if (!all.length) return
    const mine = ++turn.current
    setBusy(true)
    setProblem("")
    try {
      const given = await read(all, asFolder, most), of = parseSkillLook(object(await askMine("POST", "/v1/skills/look", given), "answer").look)
      if (turn.current === mine) setLook({ of, given, id: newId() })
    } catch (e) { if (turn.current === mine && !(e instanceof Over)) setProblem((e as Error).message) } finally { if (turn.current === mine) setBusy(false) }
  }
  const chosen = (e: React.ChangeEvent<HTMLInputElement>, asFolder: boolean) => { const all = [...e.target.files ?? []]; e.target.value = ""; void take(all, asFolder) } // so that the same one can be chosen again
  if (look) return <Preview key={look.id} {...look} onOther={() => setLook(undefined)} />
  return <div className="skill-form">
    <p className="muted">{say("A skill is a folder with a file called SKILL.md. Those made for Claude and other assistants work too. You see what is in it before anything is saved.")}</p>
    <div className="skill-drop" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const all = [...e.dataTransfer.files]; if (all.length > 1) setProblem(say("One skill at a time. For one with several files, use Choose a folder or a zip file.")); else void take(all, false) }}>
      <Icon name="skill" size={28} />
      <div className="buttons"><button type="button" className="button first" aria-disabled={busy} onClick={() => { if (!busy) file.current?.click() }}>{busy ? say("Looking at it") : say("Choose a file")}</button><button type="button" className="button" aria-disabled={busy} onClick={() => { if (!busy) folder.current?.click() }}>{say("Choose a folder")}</button></div>
      <p className="small muted">{most ? say("A zip file, a .skill file or the SKILL.md alone, up to {most, number} MB.", { most: most.mb ?? largestSkill }) : say("A zip file, a .skill file or the SKILL.md alone.")}</p>
      <input ref={file} type="file" hidden aria-label={say("A skill’s file")} accept=".zip,.skill,.md,.markdown,.txt,application/zip,text/markdown" onChange={(e) => chosen(e, false)} />
      <input ref={folder} type="file" hidden aria-label={say("A skill’s folder")} {...{ webkitdirectory: "" }} onChange={(e) => chosen(e, true)} />
    </div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}

function Preview({ of: l, given, id, onOther }: { of: SkillLook; given: Given; id: string; onOther: () => void }) {
  const all = useBots(), mine = useList("skills"), had = mine?.find((s) => s.name.toLowerCase() === l.name.toLowerCase()), [how, setHow] = useState<"over" | "beside">("over"), over = had && how === "over" ? had : undefined
  const free = all.map((b) => b.id).filter((b) => !l.taken.includes(b)), [bots, setBots] = useState<string[]>(), chosen = bots ?? free.slice(0, 1), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), box = useRef<HTMLDivElement>(null), slide = useId()
  useLayoutEffect(() => { rise(box.current); box.current?.focus({ preventScroll: true }) }, [])
  const needs = needsOf(l.fits), secrets = l.secrets.length > 0
  async function save() {
    if (busy) return
    setBusy(true)
    setProblem("")
    const body = { ...given, ...(secrets ? { anyway: true } : {}) }
    try {
      const saved: Skill = skillIn(over ? await askMine("PUT", `/v1/skills/${over.id}`, { ...body, was: over.version }) : await askMine("POST", "/v1/skills", { ...body, id, bots: chosen }))
      putSkill(saved)
      go({ id: "skill", skill: saved.id })
    } catch (e) {
      if (e instanceof Over) return
      setBusy(false)
      setProblem(e instanceof NoAnswer ? `${e.message} ${say("Try again when it’s back. It’s never saved twice.")}` : (e as Error).message)
    }
  }
  return <div className="skill-form skill-look" ref={box} tabIndex={-1} role="group" aria-label={say("Import {name}", { name: l.name })}>
    <header><h2 className="lead">{l.name}</h2><p>{l.description}</p><p className="small muted">{costs(l.tokens)}</p>{needs && <p className="small skill-needs">{needs}</p>}</header>
    <section><button type="button" className="text-button" aria-expanded={open} aria-controls={slide} onClick={() => setOpen(!open)}>{open ? say("Hide what it says") : say("Read what it says")}</button>
      <Slide open={open} id={slide}>{() => <div className="skill-text"><Markdown text={bodyOf(l.text)} /></div>}</Slide>
      <p className="small muted">{say("Your bots follow what it says, so only import what you trust.")}</p></section>
    {l.compatibility && <p className="small muted">{say("What it says it needs: {needs}", { needs: l.compatibility })}</p>}
    {l.files.length > 1 && <section><h2>{say("Its files")}</h2><ul className="small muted skill-paths">{l.files.map((f) => <li key={f.path}><span>{f.path}</span><span>{size(f.size)}</span></li>)}</ul></section>}
    {l.also.length > 0 && <p className="small muted">{say("Its header also says {what}. Fenir keeps that, and doesn’t use it.", { what: listed(l.also) })}</p>}
    {had && <section><h2>{say("You have one called {name}", { name: had.name })}</h2><Choice label={say("What to do with it")} all={[["over", say("Replace it")], ["beside", say("Add this beside it")]] as const} chosen={how} onChoose={setHow} />
      <p className="small muted">{over ? say("Its bots stay, and you can go back to what it was.") : say("A bot can have only one of a name.")}</p></section>}
    {!over && <section><h2>{say("Who can use it")}</h2><BotSwitches label={say("Who can use it")} has={chosen} taken={l.taken} onChange={setBots} /></section>}
    {secrets && <p className="small" role="alert"><b>{say("{n, plural, one {One line looks} other {# lines look}} like a password or a key:", { n: l.secrets.length })}</b> {listed(l.secrets.map((s) => say("line {line, number} of {file}", { line: s.line, file: s.path })))} <span className="muted">{say("It would go to a model whenever a bot opens that.")}</span></p>}
    <p className="problem small" role="alert">{problem}</p>
    <div className="buttons"><button type="button" className="button first" aria-disabled={busy} onClick={() => void save()}>{busy ? say("Saving", "what is being done") : over ? (secrets ? say("Replace it anyway") : say("Replace it")) : secrets ? say("Import anyway") : say("Import", "a button that saves a skill someone made")}</button><button type="button" className="button quiet-button" onClick={onOther}>{say("Choose another")}</button></div>
  </div>
}
