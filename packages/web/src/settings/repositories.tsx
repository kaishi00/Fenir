// Repositories that tasks work in: where each one is, how a fresh copy is made ready, and what its commands may reach.
import { object, parseRepository, type Repository } from "@fenir/protocol"
import { useId, useRef, useState, type ReactNode } from "react"
import { askMine, Over } from "../chats/state.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { Why } from "../chats/why.tsx"
import { say } from "../words.ts"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import type { Me } from "../me.ts"
import { rise, useGlide } from "../motion.ts"
import { NoAnswer, Refused } from "../server.ts"
import { put, refresh, useList } from "./lists.ts"
import { Choice, Said } from "./settings.tsx"

const lines = (x: string) => x.split("\n").map((l) => l.trim()).filter(Boolean)
const byName = (all: Repository[]) => all.toSorted((x, y) => x.name.localeCompare(y.name))
const put1 = (r: Repository) => put("repositories", (all) => byName([...all.filter((x) => x.id !== r.id), r]))
/** It opens under what was pressed, and the keyboard begins in its first field. */
const unfold = (e: HTMLElement | null) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e); e.querySelector<HTMLElement>("input, textarea, button")?.focus() } }

export function Repositories({ me }: { me: Me }) {
  const all = useList("repositories"), rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null), [adds, setAdds] = useState(false), [open, setOpen] = useState<string>(), [said, setSaid] = useState("")
  useGlide(rows)
  const back = (id?: string) => requestAnimationFrame(() => (id === undefined ? opener.current : document.getElementById(`change-${id}`))?.focus())
  return <section className="part">
    <div className="with-why"><p className="muted">{say("Tasks work on a copy, on a branch of their own. A bot that may do everything without asking can also change the repository itself.")}</p><Why about={say("When a repository changes")}>The repository itself changes only when you say so, or when a bot may do everything without asking.</Why></div>
    {all ? all.length > 0 && <ul className="lines" ref={rows}>{all.map((r) => <li key={r.id} data-glide={r.id}><div><b>{r.name}</b><p className="small muted">{r.folder ?? r.address}, {r.base}</p></div>
      <button type="button" className="button" id={`change-${r.id}`} aria-expanded={open === r.id} aria-label={`Change ${r.name}`} onClick={() => { setSaid(""); setOpen(open === r.id ? undefined : r.id) }}>Change</button>
      {open === r.id && <Change of={r} onClose={(words) => { setOpen(undefined); setSaid(words); if (words.endsWith("removed.")) back(); else back(r.id) }} />}
    </li>)}</ul> : <p className="muted" role="status">Loading your repositories</p>}
    {adds ? <Add owner={me.role === "owner"} onClose={(r) => { setAdds(false); if (r) { setSaid(`${r.name} is added. You can start a task in it now.`); back(r.id) } else back() }} />
      : <div><button type="button" className="button first" ref={opener} onClick={() => { setAdds(true); setSaid("") }}><Icon name="plus" size={16} />Add a repository</button></div>}
    <Said>{said}</Said>
  </section>
}

/** The ID is made once, so that asking again after no answer adds no second one. */
function Add({ owner, onClose }: { owner: boolean; onClose: (r?: Repository) => void }) {
  const [kind, setKind] = useState<"folder" | "address">(owner ? "folder" : "address"), [at, setAt] = useState(""), [setup, setSetup] = useState(""), [id] = useState(newId), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), first = useRef<HTMLInputElement>(null)
  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!at.trim()) return first.current?.focus()
    setBusy(true)
    setProblem("")
    try {
      const r = parseRepository(object(await askMine("POST", "/v1/repositories", { id, [kind]: at.trim(), setup: setup.trim() }), "answer").repository)
      put1(r)
      onClose(r)
    } catch (e) {
      if (e instanceof Over) return
      setBusy(false)
      if (e instanceof NoAnswer) refresh("repositories") // it may have been added
      setProblem((e as Error).message)
      if (e instanceof Refused) first.current?.focus()
    }
  }
  return <form className="unfolds" ref={unfold} onSubmit={(e) => void add(e)}>
    <h2>Add a repository</h2>
    {owner && <Choice label="Where it is" all={[["folder", "A folder on Fenir’s computer"], ["address", "An address"]] as const} chosen={kind} onChoose={(k) => { setKind(k); setProblem("") }} />}
    <Field label={kind === "folder" ? "Folder" : "Address"} ref={first} value={at} onChange={setAt} maxLength={1000} placeholder={kind === "folder" ? "~/code/kitchen" : "https://github.com/you/kitchen"} autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <SetUp value={setup} onChange={setSetup} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Looking at it" : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onClose()}>Cancel</button>}>Add it</Submit>
  </form>
}
const SetUp = ({ value, onChange }: { value: string; onChange: (x: string) => void }) => <Long label="Command that makes a fresh copy ready" value={value} onChange={onChange} placeholder="pnpm install">Runs once in each copy, before the bot begins. Leave it empty if there is nothing to install.</Long>
function Long({ label, value, onChange, placeholder, children }: { label: string; value: string; onChange: (x: string) => void; placeholder?: string; children: ReactNode }) {
  const id = useId()
  return <div className="field"><label htmlFor={id}>{label}</label><textarea className="input several" id={id} rows={2} value={value} placeholder={placeholder} aria-describedby={`${id}-more`} autoCapitalize="none" spellCheck={false} onChange={(e) => onChange(e.target.value)} /><p className="small muted" id={`${id}-more`}>{children}</p></div>
}

function Change({ of: r, onClose }: { of: Repository; onClose: (said: string) => void }) {
  const [name, setName] = useState(r.name), [base, setBase] = useState(r.base), [setup, setSetup] = useState(r.setup), [sites, setSites] = useState(r.sites.join("\n")), [files, setFiles] = useState(r.files.join("\n")), [keeps, setKeeps] = useState(r.keeps === null ? "" : String(r.keeps)), [busy, setBusy] = useState<"save" | "remove">(), [sure, setSure] = useState(false), [problem, setProblem] = useState("")
  async function act(what: "save" | "remove", f: () => Promise<string>) {
    if (busy) return
    setBusy(what)
    setProblem("")
    try { onClose(await f()) } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refresh("repositories")
      setProblem(e instanceof NoAnswer ? `${e.message} It may have been done already.` : (e as Error).message)
      setBusy(undefined)
    }
  }
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    void act("save", async () => {
      const now = { name: name.trim(), base: base.trim(), setup: setup.trim(), sites: lines(sites), files: lines(files), keeps: keeps.trim() ? Number(keeps) : null }
      // Only what was changed here goes, so that it takes nothing back that another device changed.
      const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(r[k as keyof typeof now])))
      if (Object.keys(changed).length) put1(parseRepository(object(await askMine("PATCH", `/v1/repositories/${r.id}`, changed), "answer").repository))
      return `${now.name} is saved.`
    })
  }
  const remove = () => void act("remove", async () => {
    await askMine("DELETE", `/v1/repositories/${r.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
    put("repositories", (all) => all.filter((x) => x.id !== r.id))
    return `${r.name} is removed.`
  })
  return <form className="link unfolds" ref={unfold} onSubmit={save}>
    <Field label="Name" value={name} onChange={setName} maxLength={60} autoComplete="off" />
    <Field label="Branch that work begins from and goes back to" value={base} onChange={setBase} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <SetUp value={setup} onChange={setSetup} />
    <Long label="Sites its commands may reach" value={sites} onChange={setSites}>One on each line. Your bots don’t ask for these when they work here. Those that may use the web reach every public site anyway.</Long>
    {r.folder !== null && <Long label="Files to copy that aren’t in Git" value={files} onChange={setFiles} placeholder=".env">One on each line, such as .env. Bots can read what is in them. They also go to another computer of yours when a task works there.</Long>}
    <Field label="Days until a copy that nobody uses is cleared" type="number" min={1} step={1} value={keeps} onChange={setKeeps} aria-describedby={`keeps-${r.id}`} />
    <p className="small muted" id={`keeps-${r.id}`}>Leave it empty to keep each copy as long as its task. All changes to the code are saved first, and the next message brings them back. Files that Git ignores, such as downloaded packages, aren’t saved.</p>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy === "save" ? "Saving" : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onClose("")}>Cancel</button>}>Save</Submit>
    {sure ? <div className="field"><p>{r.folder ? "Your folder stays as it is." : "The repository itself stays as it is."} What finished tasks changed and nobody brought in is lost.</p>
      <div className="buttons"><button type="button" className="button" ref={(e) => { if (e && !e.dataset.open) { e.dataset.open = ""; e.focus() } }} aria-disabled={!!busy} onClick={remove}>{busy === "remove" ? "Removing" : `Remove ${r.name}`}</button><button type="button" className="text-button" onClick={() => setSure(false)}>Keep it</button></div></div>
      : <div><button type="button" className="text-button" onClick={() => setSure(true)}>Remove it from Fenir</button></div>}
  </form>
}
