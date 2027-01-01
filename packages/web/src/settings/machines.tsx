// Other machines that the owner's bots can run commands on: who answers there, what lets Fenir in, and whether it is still the same one.
import { list, object, parseMachine, parseMachineLook, text, type Machine, type MachineLook, type MachineSuggestion } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { Code } from "../chats/rich/code.tsx"
import { askMine, Over } from "../chats/state.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import type { Me } from "../me.ts"
import { rise, useGlide } from "../motion.ts"
import { NoAnswer, Refused } from "../server.ts"
import { put, refresh, useList } from "./lists.ts"
import { Said } from "./settings.tsx"

const byName = (all: Machine[]) => all.toSorted((x, y) => x.name.localeCompare(y.name))
const put1 = (m: Machine) => put("machines", (all) => byName([...all.filter((x) => x.id !== m.id), m]))
/** It opens under what was pressed, and the keyboard begins in its first field. */
const unfold = (e: HTMLElement | null) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e); e.querySelector<HTMLElement>("input, button")?.focus() } }
const lookOf = (x: unknown) => parseMachineLook(object(x, "answer").look)
const where = (m: { host: string; user?: string; port?: number }) => `${m.user ? `${m.user}@` : ""}${m.host}${m.port ? `, port ${m.port}` : ""}`

export function Machines({ me }: { me: Me }) {
  const owner = me.role === "owner", all = useList("machines", owner), rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null), [adds, setAdds] = useState(false), [said, setSaid] = useState("")
  useGlide(rows)
  const back = () => requestAnimationFrame(() => opener.current?.focus())
  if (!owner) return <section className="part"><p className="muted">Only the bots of Fenir’s owner can use other machines.</p></section>
  return <section className="part">
    <p className="muted">Your bots can run commands on other machines, over SSH and with your own keys, which stay on Fenir’s computer. A bot asks before each one until you say “always on this machine”. One that may do everything without asking doesn’t ask here either.</p>
    {all ? all.length > 0 && <ul className="lines" ref={rows}>{all.map((m) => <One key={m.id} of={m} onGone={() => { setSaid(`${m.name} is removed.`); back() }} />)}</ul> : <p className="muted" role="status">Loading your machines</p>}
    {adds ? <Add onClose={(m) => { setAdds(false); if (m) setSaid(`${m.name} is added. You can tell a bot to run something there now.`); back() }} />
      : <div><button type="button" className="button first" ref={opener} onClick={() => { setAdds(true); setSaid("") }}><Icon name="plus" size={16} />Add a machine</button></div>}
    <Said>{said}</Said>
  </section>
}

/** What lets Fenir in, for the person to add there. */
const LetIn = ({ line }: { line: string }) => <div className="field"><p>It doesn’t let Fenir in yet. Add this line to the file <code>~/.ssh/authorized_keys</code> there, in the account that Fenir is to use, and look again.</p><Code kind="Line to add" text={line} open /></div>

/** The page looks at each machine when it opens, since nothing tells when one is gone. */
function One({ of: m, onGone }: { of: Machine; onGone: () => void }) {
  const [look, setLook] = useState<MachineLook>(), [why, setWhy] = useState(""), [looking, setLooking] = useState(true), [busy, setBusy] = useState<"trust" | "remove">(), [sure, setSure] = useState(false), [problem, setProblem] = useState(""), first = useRef<HTMLButtonElement>(null)
  async function again(): Promise<void> {
    setLooking(true)
    setWhy("")
    try { setLook(lookOf(await askMine("POST", `/v1/machines/${m.id}/look`, {}))) } catch (e) {
      if (e instanceof Over) return
      setLook(undefined)
      setWhy((e as Error).message)
    }
    setLooking(false)
  }
  useEffect(() => { void again() }, [m.id, m.key])
  async function act(what: "trust" | "remove", f: () => Promise<void>): Promise<void> {
    if (busy) return
    setBusy(what)
    setProblem("")
    try { await f(); if (what === "remove") return } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refresh("machines")
      setProblem(e instanceof NoAnswer ? `${e.message} It may have been done already.` : (e as Error).message)
    }
    setBusy(undefined)
  }
  const trust = (key: string) => void act("trust", async () => { put1(parseMachine(object(await askMine("POST", `/v1/machines/${m.id}/key`, { key }), "answer").machine)); first.current?.focus() })
  const remove = () => void act("remove", async () => {
    await askMine("DELETE", `/v1/machines/${m.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
    put("machines", (all) => all.filter((x) => x.id !== m.id))
    onGone()
  })
  const other = look !== undefined && look.key !== m.key
  return <li data-glide={m.id}><div><b>{m.name}</b><p className="small muted">{where(m)}{m.system && `, ${m.system}`}</p>
    {m.here && <p className="small muted">The computer that Fenir runs on. Bots that stay in a box can’t use it.</p>}
    <p className="small" role="status">{looking ? <span className="muted">Looking</span> : why ? why : other ? "Shows another identity" : look?.in ? "Ready" : look ? "Doesn’t let Fenir in" : ""}</p></div>
    <span className="buttons"><button type="button" className="button" ref={first} aria-label={`Look again at ${m.name}`} aria-disabled={looking} onClick={() => { if (!looking) void again() }}>Look again</button>
      <button type="button" className="text-button" aria-label={`Remove ${m.name}`} aria-expanded={sure} onClick={() => setSure(!sure)}>Remove</button></span>
    {other && <div className="link unfolds"><p><b>{m.name} isn’t the machine that you added, or it was set up again.</b> If you didn’t do that, something else may be answering in its place. Until you confirm it, nothing runs there.</p>
      <dl className="keys small"><dt>When you added it</dt><dd><code>{m.fingerprint}</code></dd><dt>Now</dt><dd><code>{look.fingerprint}</code></dd></dl>
      <div><button type="button" className="button" aria-disabled={!!busy} onClick={() => trust(look.key)}>{busy === "trust" ? "Saving" : "It’s the same machine"}</button></div></div>}
    {!other && look && !look.in && look.line && <div className="link unfolds"><LetIn line={look.line} /></div>}
    {sure && <div className="link unfolds" ref={unfold}><p>Nothing changes on the machine itself, and what runs there goes on. If you add it again, your bots ask again.</p>
      <div className="buttons"><button type="button" className="button" aria-disabled={!!busy} onClick={remove}>{busy === "remove" ? "Removing" : `Remove ${m.name}`}</button><button type="button" className="text-button" onClick={() => setSure(false)}>Keep it</button></div></div>}
    <p className="problem small" role="alert">{problem}</p>
  </li>
}

/** First it is looked at, so that a person sees who answers. The ID is made once, so that asking again after no answer adds no second one. */
function Add({ onClose }: { onClose: (m?: Machine) => void }) {
  const [host, setHost] = useState(""), [user, setUser] = useState(""), [port, setPort] = useState(""), [name, setName] = useState(""), [id] = useState(newId), [look, setLook] = useState<MachineLook>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [ideas, setIdeas] = useState<MachineSuggestion[]>([])
  const first = useRef<HTMLInputElement>(null), named = useRef<HTMLInputElement>(null), found = useRef<HTMLDivElement>(null), edits = useRef(0)
  useEffect(() => { void askMine("GET", "/v1/machine-suggestions").then((x) => setIdeas(list(object(x, "answer").suggestions, "suggestions", (y) => { const s = object(y, "suggestion"); return { host: text(s.host, "host"), ...(s.at === undefined ? {} : { at: text(s.at, "at") }) } }))).catch(() => {}) }, [])
  useEffect(() => { if (look) { rise(found.current); (look.in ? named.current : found.current?.querySelector<HTMLElement>("button"))?.focus() } }, [look])
  const address = { host: host.trim(), ...(user.trim() ? { user: user.trim() } : {}), ...(port.trim() ? { port: Number(port) } : {}) }
  /** What was seen was of the address before. */
  const change = (set: (x: string) => void) => (x: string) => { edits.current++; set(x); setLook(undefined); setProblem("") }
  async function ask(f: () => Promise<void>): Promise<void> {
    if (busy) return
    if (!host.trim()) return first.current?.focus()
    if (port.trim() && !/^\d{1,5}$/.test(port.trim())) return setProblem("The port is a number, 22 if you leave it empty.")
    setBusy(true)
    setProblem("")
    try { await f() } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refresh("machines") // it may have been added
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  const see = () => void ask(async () => {
    const before = edits.current, l = lookOf(await askMine("POST", "/v1/machine-looks", address))
    if (edits.current !== before) return
    setLook(l)
    setName((n) => n || (/^[\d.:[\]]+$/.test(address.host) ? "" : address.host.split(".")[0]!.slice(0, 40)))
  })
  const add = () => void ask(async () => {
    if (!name.trim()) return named.current?.focus()
    const m = parseMachine(object(await askMine("POST", "/v1/machines", { id, name: name.trim(), ...address, key: look!.key }), "answer").machine)
    put1(m)
    onClose(m)
  })
  return <form className="unfolds" ref={unfold} onSubmit={(e) => { e.preventDefault(); if (look?.in) add(); else see() }}>
    <h2>Add a machine</h2>
    {ideas.length > 0 && !look && <div className="field"><p className="small muted" id={`${id}-ideas`}>From the SSH settings of Fenir’s computer</p><div className="buttons" role="group" aria-labelledby={`${id}-ideas`}>{ideas.slice(0, 12).map((s) => <button key={s.host} type="button" className="button" title={s.at} onClick={() => { change(setHost)(s.host); setUser(""); setPort(""); first.current?.focus() }}>{s.host}</button>)}</div></div>}
    <Field label="Address" ref={first} value={host} onChange={change(setHost)} maxLength={253} placeholder="nas.local" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <Field label="Account there, if it’s another one" value={user} onChange={change(setUser)} maxLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <Field label="Port, if it isn’t 22" value={port} onChange={change(setPort)} maxLength={5} inputMode="numeric" autoComplete="off" />
    {look && <div className="unfolds" ref={found}>
      <p>{look.before === "same" ? "Fenir’s computer knows this machine already." : look.before === "other" ? <b>Fenir’s computer knows another machine under this address. Add it only if you know why.</b> : "This is how it shows who it is. To be sure, compare it with what the machine itself says."}</p>
      <p className="small"><code>{look.fingerprint}</code></p>
      {look.here && <p><b>This is the computer that Fenir runs on.</b> Commands that your bots run on it this way can do all that this account can, also to Fenir itself. Only bots that may run commands outside a box can use it.</p>}
      {look.in ? <>{look.plain && <p className="small muted">It has no ordinary shell, such as a router. If the connection is lost there, nobody can say how a command ended.</p>}
        <Field label="Name, as you call it to your bots" ref={named} value={name} onChange={setName} maxLength={40} placeholder="nas" autoComplete="off" autoCapitalize="none" /></> : look.line && <LetIn line={look.line} />}
    </div>}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? (look?.in ? "Adding it" : "Looking at it") : undefined} beside={!busy && <button type="button" className="text-button" onClick={() => onClose()}>Cancel</button>}>{look?.in ? "Add it" : look ? "Look again" : "Look at it"}</Submit>
  </form>
}
