// Importing a skill that someone made: a SKILL.md, a zip file or a folder. It is only looked at until the person says so.
import { object, parseSkillLook, type Skill, type SkillLook } from "@fenir/protocol"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { Icon } from "../icon.tsx"
import { useBots } from "../chats/lists.tsx"
import { Markdown } from "../chats/markdown.tsx"
import { newId } from "../chats/send.ts"
import { Slide } from "../chats/slide.tsx"
import { askMine, Over } from "../chats/state.ts"
import { rise } from "../motion.ts"
import { go } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { Choice } from "../settings/settings.tsx"
import { useList } from "../settings/lists.ts"
import { base64, bodyOf, needsOf, putSkill, size, skillIn } from "./skills.ts"
import { BotSwitches } from "./write.tsx"

type Given = { zip: string } | { text: string } | { files: { path: string; data: string }[] }
/** As much as the server takes. */
const most = 5 * 2 ** 20, mostFiles = 200
class TooMuch extends Error {}
/** What was chosen, as the server takes it. The rubbish that computers leave in folders isn't even read. */
async function read(all: File[], folder: boolean): Promise<Given> {
  const files = folder ? all.filter((f) => !/(?:^|\/)(?:\.git|node_modules)\/|\.DS_Store$|Thumbs\.db$/.test(f.webkitRelativePath)) : all
  if (files.length > mostFiles) throw new TooMuch(`A skill has at most ${mostFiles} files. This folder has ${files.length}.`)
  if (files.reduce((n, f) => n + f.size, 0) > most) throw new TooMuch("A skill has at most 5 MB. This is larger.")
  if (folder) return { files: await Promise.all(files.map(async (f) => ({ path: f.webkitRelativePath, data: await base64(f) }))) }
  const [one] = files
  return /\.(?:md|markdown|txt)$/i.test(one!.name) ? { files: [{ path: "SKILL.md", data: await base64(one!) }] } : { zip: await base64(one!) }
}

export function Import() {
  const [look, setLook] = useState<{ of: SkillLook; given: Given; id: string }>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [over, setOver] = useState(false), file = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), turn = useRef(0)
  async function take(all: File[], asFolder: boolean) {
    if (!all.length) return
    const mine = ++turn.current
    setBusy(true)
    setProblem("")
    try {
      const given = await read(all, asFolder), of = parseSkillLook(object(await askMine("POST", "/v1/skills/look", given), "answer").look)
      if (turn.current === mine) setLook({ of, given, id: newId() })
    } catch (e) { if (turn.current === mine && !(e instanceof Over)) setProblem((e as Error).message) } finally { if (turn.current === mine) setBusy(false) }
  }
  const chosen = (e: React.ChangeEvent<HTMLInputElement>, asFolder: boolean) => { const all = [...e.target.files ?? []]; e.target.value = ""; void take(all, asFolder) } // so that the same one can be chosen again
  if (look) return <Preview key={look.id} {...look} onOther={() => setLook(undefined)} />
  return <div className="skill-form">
    <p className="muted">A skill is a folder with a file called SKILL.md. Those made for Claude and other assistants work too. You see what is in it before anything is saved.</p>
    <div className="skill-drop" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const all = [...e.dataTransfer.files]; if (all.length > 1) setProblem("One skill at a time. For one with several files, use Choose a folder or a zip file."); else void take(all, false) }}>
      <Icon name="skill" size={28} />
      <div className="buttons"><button type="button" className="button first" aria-disabled={busy} onClick={() => { if (!busy) file.current?.click() }}>{busy ? "Looking at it" : "Choose a file"}</button><button type="button" className="button" aria-disabled={busy} onClick={() => { if (!busy) folder.current?.click() }}>Choose a folder</button></div>
      <p className="small muted">A zip file, a .skill file or the SKILL.md alone, up to 5 MB.</p>
      <input ref={file} type="file" hidden aria-label="A skill’s file" accept=".zip,.skill,.md,.markdown,.txt,application/zip,text/markdown" onChange={(e) => chosen(e, false)} />
      <input ref={folder} type="file" hidden aria-label="A skill’s folder" {...{ webkitdirectory: "" }} onChange={(e) => chosen(e, true)} />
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
      setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back. It’s never saved twice.` : (e as Error).message)
    }
  }
  return <div className="skill-form skill-look" ref={box} tabIndex={-1} role="group" aria-label={`Import ${l.name}`}>
    <header><h2 className="lead">{l.name}</h2><p>{l.description}</p><p className="small muted">About {l.tokens.toLocaleString("en-US")} tokens in each chat that opens it.</p>{needs && <p className="small skill-needs">{needs}</p>}</header>
    <section><button type="button" className="text-button" aria-expanded={open} aria-controls={slide} onClick={() => setOpen(!open)}>{open ? "Hide what it says" : "Read what it says"}</button>
      <Slide open={open} id={slide}>{() => <div className="skill-text"><Markdown text={bodyOf(l.text)} /></div>}</Slide>
      <p className="small muted">Your bots follow what it says, so only import what you trust.</p></section>
    {l.compatibility && <p className="small muted">What it says it needs: {l.compatibility}</p>}
    {l.files.length > 1 && <section><h2>Its files</h2><ul className="small muted skill-paths">{l.files.map((f) => <li key={f.path}><span>{f.path}</span><span>{size(f.size)}</span></li>)}</ul></section>}
    {l.also.length > 0 && <p className="small muted">Its header also says {l.also.join(", ")}. Fenir keeps that, and doesn’t use it.</p>}
    {had && <section><h2>You have one called {had.name}</h2><Choice label="What to do with it" all={[["over", "Replace it"], ["beside", "Add this beside it"]] as const} chosen={how} onChoose={setHow} />
      <p className="small muted">{over ? "Its bots stay, and you can go back to what it was." : "A bot can have only one of a name."}</p></section>}
    {!over && <section><h2>Who can use it</h2><BotSwitches label="Who can use it" has={chosen} taken={l.taken} onChange={setBots} /></section>}
    {secrets && <p className="small" role="alert"><b>{l.secrets.length === 1 ? "One line looks" : `${l.secrets.length} lines look`} like a password or a key:</b> {l.secrets.map((s) => `line ${s.line} of ${s.path}`).join(", ")}. <span className="muted">It would go to a model whenever a bot opens that.</span></p>}
    <p className="problem small" role="alert">{problem}</p>
    <div className="buttons"><button type="button" className="button first" aria-disabled={busy} onClick={() => void save()}>{busy ? "Saving" : `${over ? "Replace it" : "Import"}${secrets ? " anyway" : ""}`}</button><button type="button" className="button quiet-button" onClick={onOther}>Choose another</button></div>
  </div>
}
