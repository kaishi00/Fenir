import { parseAccount, object, type Account } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { app } from "../chats/state.ts"
import { timeOf } from "../chats/when.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { useStore } from "../store.ts"
import { AddressForm, Adder, unfolds, unknown } from "./adder.tsx"
import { put, useList, type Plan } from "./lists.ts"
import { Said } from "./settings.tsx"

const ending = (key: string) => (key ? `ending ${key}` : "too short to show")
function about(a: Account): string {
  if (a.kind === "address") return `${a.models ? a.models.join(", ") : "Models"} at ${a.address}${a.key === null ? "" : `, with a key ${ending(a.key)}`}`
  const p = a.pending
  if (p?.again != null) return a.key === null ? `Your key, ${ending(p.key)}, hasn’t worked yet. Fenir tries it again at ${timeOf(p.again)}.` : `Your key, ${ending(a.key)}. The new one, ${ending(p.key)}, is tried again at ${timeOf(p.again)}.`
  if (p) return a.key === null ? `Your key, ${ending(p.key)}, was refused.` : `Your key, ${ending(a.key)}, is still in use. The new one, ${ending(p.key)}, was refused.`
  return `Your key, ${ending(a.key ?? "")}`
}
const replaced = (a: Account) => put("accounts", (all) => (all.some((x) => x.id === a.id) ? all.map((x) => (x.id === a.id ? a : x)) : [...all, a]))

export function ModelsPage({ me }: { me: Me }) {
  const owner = me.role === "owner", accounts = useList("accounts"), plan = useList("chatgpt"), models = useStore(app, (a) => a.models)
  const rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<string>(), [adding, setAdding] = useState(false), [said, setSaid] = useState("")
  useGlide(rows)
  const known = accounts && plan, none = known && !accounts.length && !plan.signedIn, back = () => requestAnimationFrame(() => opener.current?.focus())
  // A sign-in at OpenAI can also end without this page, when Fenir runs on this computer.
  const signedIn = useRef(plan?.signedIn)
  useEffect(() => { if (plan?.signedIn && signedIn.current === false) { setAdding(false); setSaid("Your ChatGPT plan works.") } signedIn.current = plan?.signedIn }, [plan?.signedIn])
  const why = (id: string) => models?.problems.find((p) => p.account === id)?.why
  const change = (id: string) => (open === id ? setOpen(undefined) : (setOpen(id), setSaid("")))
  const gone = (words: string) => { setOpen(undefined); setSaid(words); back() }

  return <>
    <section className="part">
      <p className="muted">{!none ? "Who can answer you." : models && !models.models.length && !models.loading.length ? "Nobody can answer you yet. Add the first one." : "None of your own yet."}</p>
      {known ? <ul className="lines" ref={rows}>
        {plan.signedIn && <Line id="chatgpt" name="ChatGPT plan" what={plan.allowed ? "Signed in. Only your own chats can use it." : "Signed in, but plans of your own are turned off here."} state={plan.allowed ? "" : "Turned off"} why={why("chatgpt")} open={open === "chatgpt"} onOpen={change}>
          <Remove name="your ChatGPT plan" verb="Sign out" path="/v1/chatgpt" onGone={(x) => { put("chatgpt", (p) => ({ ...p, signedIn: false })); const { note } = object(x, "answer"); gone(typeof note === "string" ? note : "You’re signed out of ChatGPT.") }} />
        </Line>}
        {accounts.map((a) => <Line key={a.id} id={a.id} name={a.name} what={about(a)} state={a.pending ? (a.pending.again === null ? "Refused" : "Waits") : ""} why={a.pending?.why ?? why(a.id)} open={open === a.id} onOpen={change}>
          {a.kind === "address" ? <AddressForm now={a} back={null} onDone={(x) => { replaced(x); setOpen(undefined); setSaid(`${x.name} works, and is saved.`) }} />
            : <ReplaceKey of={a} onDone={(x) => { replaced(x); if (!x.pending) { setOpen(undefined); setSaid("The new key works.") } }} />}
          <Remove name={a.name} verb="Remove" path={`/v1/accounts/${a.id}`} onGone={() => { put("accounts", (all) => all.filter((x) => x.id !== a.id)); gone(`${a.name} is removed.`) }} />
        </Line>)}
      </ul> : <p className="muted" role="status">Loading your models</p>}
      {known && (adding || none ? <div className="adds">
        {!none && <div className="heading"><h2>Add a model account</h2><button className="text-button" onClick={() => { setAdding(false); back() }}>Close</button></div>}
        <Adder owner={owner} plan={plan.allowed && !plan.signedIn} onAdded={(a) => {
          if (a) replaced(a); else put("chatgpt", (p) => ({ ...p, signedIn: true }))
          setAdding(false)
          setSaid(!a ? "Your ChatGPT plan works." : a.pending ? `${a.name} can’t be reached right now. Your key is saved, and Fenir keeps trying it.` : `${a.name} works.`)
          back()
        }} />
      </div> : <div><button className="button first" ref={opener} onClick={() => { setAdding(true); setSaid("") }}><Icon name="plus" size={16} />Add a model account</button></div>)}
      <Said>{said}</Said>
    </section>
    {owner && plan && <Others plan={plan} />}
  </>
}

function Line({ id, name, what, state, why, open, onOpen, children }: { id: string; name: string; what: string; state: string; why: string | undefined; open: boolean; onOpen: (id: string) => void; children: React.ReactNode }) {
  return <li data-glide={id}><div><b>{name}</b>{state && <span className="state small">{state}</span>}<p className="small muted">{what}</p>{why && <p className="small muted">{why}</p>}</div>
    <button className="button" aria-expanded={open} aria-label={`${open ? "Close" : "Change"} ${name}`} onClick={() => onOpen(id)}>{open ? "Close" : "Change"}</button>
    {open && <div className="link unfolds" ref={unfolds}>{children}</div>}</li>
}

function ReplaceKey({ of: a, onDone }: { of: Account; onDone: (a: Account) => void }) {
  const [key, setKey] = useState(""), [busy, setBusy] = useState(""), [problem, setProblem] = useState(""), input = useRef<HTMLInputElement>(null)
  async function send(what: string, body: object) {
    if (busy) return
    setBusy(what)
    setProblem("")
    try { const next = parseAccount(object(await ask("PUT", `/v1/accounts/${a.id}`, body), "answer").account); setKey(""); setBusy(""); onDone(next) } catch (e) {
      setBusy("")
      setProblem(e instanceof Refused && a.key !== null && what === "key" ? `${e.message} Nothing changed: the one ${ending(a.key)} is still in use.` : unknown(e as Error))
      input.current?.focus()
    }
  }
  return <form onSubmit={(e) => { e.preventDefault(); if (key.trim()) void send("key", { key: key.trim() }); else input.current?.focus() }}>
    <Field label="New key" ref={input} value={key} onChange={setKey} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    {a.key !== null && <p className="small muted">Until the new one works, the one {ending(a.key)} stays in use.</p>}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy === "key" ? `Trying it at ${a.name}` : undefined} beside={a.pending && a.key !== null && <button type="button" className="text-button" onClick={() => void send("pending", { pending: null })}>{busy === "pending" ? "Forgetting it" : a.pending.again === null ? "Fine, keep the old one" : "Stop trying the new one"}</button>}>Try this key</Submit>
  </form>
}

function Remove({ name, verb, path, onGone }: { name: string; verb: "Remove" | "Sign out"; path: string; onGone: (answer: unknown) => void }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), first = useRef<HTMLButtonElement>(null), keep = useRef<HTMLButtonElement>(null)
  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem("")
    try { onGone(await ask("DELETE", path).catch((e) => { if (e instanceof Refused && e.status === 404) return {}; throw e })) } catch (e) {
      setBusy(false)
      setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it’s gone isn’t known yet." : "It’s still there."}`)
    }
  }
  return sure ? <div className="sure"><p><b>{verb === "Remove" ? `Remove ${name}?` : `Sign out of ${name}?`}</b> <span className="muted">Answers being written with it stop. Your chats stay.</span></p>
    <div className="buttons"><button type="button" className="button" ref={keep} onClick={() => { setSure(false); requestAnimationFrame(() => first.current?.focus()) }}>Keep it</button><button type="button" className="button first" aria-disabled={busy} onClick={() => void remove()}>{busy ? (verb === "Remove" ? "Removing" : "Signing out") : verb}</button></div>
    <p className="problem" role="alert">{problem}</p></div>
    : <div><button type="button" className="text-button" ref={first} aria-label={`${verb} ${verb === "Remove" ? name : `of ${name}`}`} onClick={() => { setSure(true); requestAnimationFrame(() => keep.current?.focus()) }}>{verb}</button></div>
}

/** What the owner allows everyone else. */
function Others({ plan }: { plan: Plan }) {
  const [asked, setAsked] = useState<boolean>(), [problem, setProblem] = useState(""), on = asked ?? plan.others
  const [note, link] = plan.note.split(/(?=https:\/\/)/)
  async function turn() {
    if (asked !== undefined) return
    setAsked(!on)
    setProblem("")
    try { await ask("PUT", "/v1/chatgpt/others", { on: !on }); put("chatgpt", (p) => ({ ...p, others: !on })) } catch (e) { setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it changed isn’t known yet." : "It stays as it was."}`) } finally { setAsked(undefined) }
  }
  return <section className="part">
    <h2>Plans of other people here</h2>
    <div className="turn"><div><b id="others">Others may use their own ChatGPT plan</b><p className="small muted">{note}{link && <a className="text-button" href={link} target="_blank" rel="noopener noreferrer">OpenAI’s terms</a>}</p></div>
      <button className="switch" role="switch" aria-checked={on} aria-labelledby="others" onClick={() => void turn()} /></div>
    <p className="problem" role="alert">{problem}</p>
  </section>
}
