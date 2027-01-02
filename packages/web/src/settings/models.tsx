import { planAccounts, parseAccount, object, type Account } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { app } from "../chats/state.ts"
import { Why } from "../chats/why.tsx"
import { timeOf } from "../chats/when.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { AddressForm, Adder, offer, unfolds, unknown } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { Hearing } from "./hearing.tsx"
import { Meaning } from "./meaning.tsx"
import { Beside } from "./reader.tsx"
import { Said } from "./settings.tsx"
import { Share } from "./share.tsx"

const ending = (key: string) => (key ? `ending ${key}` : "too short to show")
function about(a: Account): string {
  if (a.kind === "address") return `${a.models ? a.models.join(", ") : "Models"} at ${a.address}${a.key === null ? "" : `, with a key ${ending(a.key)}`}`
  const p = a.pending
  if (p?.again != null) return a.key === null ? `Your key, ${ending(p.key)}, hasn’t worked yet. Fenir tries it again at ${timeOf(p.again)}.` : `Your key, ${ending(a.key)}. The new one, ${ending(p.key)}, is tried again at ${timeOf(p.again)}.`
  if (p) return a.key === null ? `Your key, ${ending(p.key)}, was refused.` : `Your key, ${ending(a.key)}, is still in use. The new one, ${ending(p.key)}, was refused.`
  return `Your key, ${ending(a.key ?? "")}`
}
const replaced = (a: Account) => put("accounts", (all) => (all.some((x) => x.id === a.id) ? all.map((x) => (x.id === a.id ? a : x)) : [...all, a]))

/** What can go wrong with a plan that others bring, in sight beside its switch. */
const briefs = {
  chatgpt: () => say("Others may use their own plan. OpenAI could end a person’s access."),
  grok: () => say("Others may use their own plan. xAI’s terms don’t mention home servers."),
}

export function ModelsPage({ me }: { me: Me }) {
  const owner = me.role === "owner", accounts = useList("accounts"), gpt = useList("chatgpt"), grok = useList("grok"), claude = useList("claude"), models = useStore(app, (a) => a.models)
  const rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<string>(), [adding, setAdding] = useState(false), [said, setSaid] = useState("")
  const plans = [["chatgpt", "ChatGPT", gpt], ["grok", "Grok", grok]] as const, planIn = !!gpt?.signedIn || !!grok?.signedIn
  useGlide(rows)
  const none = accounts && gpt && grok && claude && !accounts.length && !planIn && !claude.signedIn, back = () => requestAnimationFrame(() => (opener.current ?? document.querySelector<HTMLElement>(".offers button"))?.focus())
  const shared = [...new Set(models?.models.filter((m) => m.from !== null).map((m) => m.ref.account))].map((id) => { const of = models!.models.filter((m) => m.ref.account === id); return { id, name: of[0]!.accountName, from: of[0]!.from, models: of.map((m) => m.name) } })
  const why = (id: string) => models?.problems.find((p) => p.account === id)?.why
  const change = (id: string) => (open === id ? setOpen(undefined) : (setOpen(id), setSaid("")))
  const saved = (id: string, words: string) => { flushSync(() => { setOpen(undefined); setSaid(words) }); requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-glide="${id}"] > button`)?.focus()) }
  const gone = (words: string) => { flushSync(() => { setOpen(undefined); setSaid(words) }); back() }

  return <>
    <section className="part">
      {none && <p className="muted">{models && !models.models.length && !models.loading.length ? "Nobody can answer you yet. Add the first one." : "None of your own yet."}</p>}
      {accounts || planIn || claude?.signedIn ? <ul className="lines" ref={rows}>
        {plans.map(([id, name, plan]) => plan?.signedIn && <Line key={id} id={id} name={`${name} plan`} what={plan.allowed ? "Signed in. Only your own chats can use it." : "Signed in, but plans of your own are turned off here."} state={plan.allowed ? "" : "Turned off"} why={why(planAccounts[id])} open={open === id} onOpen={change}>
          <Remove name={`your ${name} plan`} verb="Sign out" path={`/v1/${id}`} onGone={(x) => { put(id, (p) => ({ ...p, signedIn: false })); const { note } = object(x, "answer"); gone(typeof note === "string" ? note : `You’re signed out of ${name}.`) }} />
        </Line>)}
        {claude?.signedIn && <Line id="claude" name="Claude plan" what={claude.on ? "Signed in, in Claude Code on Fenir’s computer. Only your own chats can use it." : "Signed in, but Claude plans are turned off here."} state={claude.on ? "" : "Turned off"} why={why("claude")} open={open === "claude"} onOpen={change}>
          <Remove name="your Claude plan" verb="Sign out" path="/v1/claude" onGone={(x) => { put("claude", (c) => ({ ...c, signedIn: false })); const { note } = object(x, "answer"); gone(typeof note === "string" ? note : "You’re signed out of Claude.") }} />
        </Line>}
        {accounts?.map((a) => <Line key={a.id} id={a.id} name={a.name} what={`${about(a)}${a.share ? `${about(a).endsWith(".") ? "" : "."} Everyone here can use it.` : ""}`} state={a.pending ? (a.pending.again === null ? "Refused" : "Waits") : ""} why={a.pending?.why ?? why(a.id)} open={open === a.id} onOpen={change}>
          {a.kind === "address" ? <AddressForm now={a} back={null} onDone={(x) => { replaced(x); saved(x.id, `${x.name} works, and is saved.`) }} />
            : <ReplaceKey of={a} onDone={(x, tried) => { replaced(x); if (!x.pending) saved(x.id, tried ? "The new key works." : `Your key, ${ending(x.key ?? "")}, stays in use.`) }} />}
          {owner && <Share of={a} onDone={replaced} />}
          <Remove name={a.name} shared={!!a.share} verb="Remove" path={`/v1/accounts/${a.id}`} onGone={() => { put("accounts", (all) => all.filter((x) => x.id !== a.id)); gone(`${a.name} is removed.`) }} />
        </Line>)}
      </ul> : <p className="muted" role="status">Loading your models</p>}
      {shared.length > 0 && <ul className="lines">{shared.map((s) => <li key={s.id}><div><b>{s.name}</b><p className="small muted">From {s.from}, for {s.models.length > 3 ? `${s.models.length} models` : s.models.join(", ")}</p></div></li>)}</ul>}
      {accounts && (adding || none ? <div className="adds">
        {!none && <div className="heading"><h2>Add a model account</h2><button className="text-button" onClick={() => { setAdding(false); back() }}>Close</button></div>}
        <Adder owner={owner} plans={{ chatgpt: offer(gpt?.allowed, gpt?.signedIn), grok: offer(grok?.allowed, grok?.signedIn), claude: offer(claude?.on, claude?.signedIn) }} onOpen={() => setAdding(true)} onAdded={(a) => {
          if (a === "chatgpt" || a === "grok") put(a, (p) => ({ ...p, signedIn: true })); else if (a === "claude") put("claude", (c) => ({ ...c, signedIn: true })); else replaced(a)
          setAdding(false)
          setSaid(a === "chatgpt" ? "Your ChatGPT plan works." : a === "grok" ? "You’re signed in to your Grok plan." : a === "claude" ? "You’re signed in to your Claude plan." : a.pending ? `${a.name} can’t be reached right now. Your key is saved, and Fenir keeps trying it.` : `${a.name} works.`)
          back()
        }} />
      </div> : <div><button className="button first" ref={opener} onClick={() => { setAdding(true); setSaid("") }}><Icon name="plus" size={16} />Add a model account</button></div>)}
      <Said>{said}</Said>
    </section>
    <Beside />
    {owner && (gpt || grok || claude) && <section className="part"><h2>{say("People’s own plans")}</h2>
      {plans.map(([id, name, plan]) => plan && <Allow key={id} name={name} brief={briefs[id]()} note={plan.note} on={plan.others} path={`/v1/${id}/others`} onLost={() => refresh(id)} onDone={(on) => put(id, (p) => ({ ...p, others: on }))} />)}
      {claude && <Allow name="Claude" brief={say("It runs in Claude Code, Anthropic’s own program. Anthropic could end a person’s access.")} note={claude.note} on={claude.on} path="/v1/claude/plans" onLost={() => refresh("claude")} onDone={(on) => put("claude", (c) => ({ ...c, on }))} />}
    </section>}
    {owner && <Meaning />}
    {owner && <Hearing />}
  </>
}

/** One of several, with its name and what it is now. `Change` opens it in place. */
export function Line({ id, name, what, state, why, open, onOpen, children }: { id: string; name: string; what: string; state: string; why: string | undefined; open: boolean; onOpen: (id: string) => void; children: React.ReactNode }) {
  return <li data-glide={id}><div><b>{name}</b>{state && <span className={`state small${state === "Refused" ? " broken" : ""}`}>{state}</span>}<p className="small muted">{what}</p>{why && <p className="small broken">{why}</p>}</div>
    <button className="button" aria-expanded={open} aria-label={`${open ? "Close" : "Change"} ${name}`} onClick={() => onOpen(id)}>{open ? "Close" : "Change"}</button>
    {open && <div className="link unfolds" ref={unfolds}>{children}</div>}</li>
}

function ReplaceKey({ of: a, onDone }: { of: Account; onDone: (a: Account, tried: boolean) => void }) {
  const [key, setKey] = useState(""), [busy, setBusy] = useState(""), [problem, setProblem] = useState(""), input = useRef<HTMLInputElement>(null)
  async function send(what: string, body: object) {
    if (busy) return
    setBusy(what)
    setProblem("")
    try { const next = parseAccount(object(await ask("PUT", `/v1/accounts/${a.id}`, body), "answer").account); setKey(""); setBusy(""); onDone(next, what === "key") } catch (e) {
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

function Remove({ name, shared = false, verb, path, onGone }: { name: string; shared?: boolean; verb: "Remove" | "Sign out"; path: string; onGone: (answer: unknown) => void }) {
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
  return sure ? <div className="sure"><p><b>{verb === "Remove" ? `Remove ${name}?` : `Sign out of ${name}?`}</b> <span className="muted">Answers being written with it stop{shared ? ", for everyone here" : ""}. {shared ? "All chats stay." : "Your chats stay."}</span></p>
    <div className="buttons">{!busy && <button type="button" className="button" ref={keep} onClick={() => { setSure(false); requestAnimationFrame(() => first.current?.focus()) }}>Keep it</button>}<button type="button" className="button first" aria-disabled={busy} onClick={() => void remove()}>{busy ? (verb === "Remove" ? "Removing" : "Signing out") : verb}</button></div>
    <p className="problem" role="alert">{problem}</p></div>
    : <div><button type="button" className="text-button" ref={first} aria-label={`${verb} ${verb === "Remove" ? name : `of ${name}`}`} onClick={() => { setSure(true); requestAnimationFrame(() => keep.current?.focus()) }}>{verb}</button></div>
}

/** A switch that the owner turns for everyone, with what the server says about the risk. `trying`: said while it is being turned on, if that takes a moment. */
export function Allow({ name, note, brief, on: was, path, trying, onLost, onDone, body = (on) => ({ on }) }: { /** What is sent, if not only `on`. */ body?: (on: boolean) => Record<string, unknown>; trying?: string; /** In place of `note`, which then opens beside the name. */ brief?: string; name: string; note: string; on: boolean; path: string; onLost: () => void; onDone: (on: boolean) => void }) {
  const [asked, setAsked] = useState<boolean>(), [problem, setProblem] = useState(""), on = asked ?? was, id = useId()
  async function turn() {
    if (asked !== undefined) return
    setAsked(!on)
    setProblem("")
    try { await ask("PUT", path, body(!on)); onDone(!on) } catch (e) { if (e instanceof NoAnswer) onLost(); setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it changed isn’t known yet." : "It stays as it was."}`) } finally { setAsked(undefined) }
  }
  const all = note.split(/(https:\/\/\S*[^\s.,])/).map((x, i) => (i % 2 ? <a key={i} className="text-button" href={x} target="_blank" rel="noopener noreferrer">{new URL(x).hostname}</a> : x))
  return <div><div className="turn"><div><div className="with-why"><b id={id}>{name}</b>{brief !== undefined && <Why about={name}>{all}</Why>}</div><p className="small muted" id={`${id}more`}>{brief ?? all}</p></div>
      <button className="switch" role="switch" aria-checked={on} aria-disabled={asked !== undefined} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => void turn()} /></div>
    {trying && <p className="small muted" role="status">{asked ? trying : ""}</p>}
    <p className="problem" role="alert">{problem}</p></div>
}
