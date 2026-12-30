// Adding where models come from, the same on a new server and in the settings: pick one, and it opens.
import { parseAccount, text, object, type Account } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { newId } from "../chats/send.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { rise } from "../motion.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { Choice } from "./settings.tsx"

type From = Account["provider"] | "address" | "chatgpt"
const all: Record<From, { name: string; what: string }> = {
  chatgpt: { name: "ChatGPT plan", what: "The plan you already pay for. Only for your own chats." },
  anthropic: { name: "Anthropic", what: "API key" },
  openai: { name: "OpenAI", what: "API key" },
  google: { name: "Google", what: "API key" },
  openrouter: { name: "OpenRouter", what: "One API key for many models" },
  address: { name: "An address of your own", what: "A model at home, or any service that works like OpenAI’s or Anthropic’s" },
}
export const unknown = (e: Error): string => (e instanceof NoAnswer ? `${e.message} Whether it was saved isn’t known yet.` : e.message)
/** Opens where the button for it was, with the first field ready to type in. */
export const unfolds = (e: HTMLElement | null): void => {
  if (!e || e.dataset.open) return
  e.dataset.open = ""
  rise(e)
  ;(e.querySelector<HTMLElement>("input:not([aria-hidden])") ?? e.querySelector<HTMLElement>("form button"))?.focus()
}

/** `plan`: whether a ChatGPT plan can still be added. `onAdded` gets nothing for a plan, which isn't an account. */
export function Adder({ owner, plan, signedIn = false, onOpen, onAdded }: { owner: boolean; plan: boolean; signedIn?: boolean; /** One of them is open. */ onOpen?: () => void; onAdded: (account: Account | undefined) => void }) {
  const [from, setFrom] = useState<From>(), list = useRef<HTMLUListElement>(null), was = useRef<From>(undefined)
  // A sign-in at OpenAI can also end without this page, when Fenir runs on this computer.
  useEffect(() => { if (from === "chatgpt" && signedIn) onAdded(undefined); else if (from === "chatgpt" && !plan) setFrom(undefined) }, [plan, signedIn])
  useEffect(() => { if (!from && was.current) (list.current?.querySelector<HTMLElement>(`[data-from="${was.current}"]`) ?? list.current?.querySelector("button"))?.focus(); was.current = from }, [from])
  if (!from) return <ul className="offers" ref={list}>{(Object.keys(all) as From[]).filter((f) => (f === "chatgpt" ? plan : f !== "address" || owner)).map((f) =>
    <li key={f}><button type="button" className="pick" data-from={f} onClick={() => { setFrom(f); onOpen?.() }}><b>{all[f].name}</b><span className="small muted">{all[f].what}</span></button></li>)}</ul>
  const back = <button type="button" className="text-button" onClick={() => setFrom(undefined)}>Pick another</button>
  return <div className="unfolds" ref={unfolds}>
    <h3>{all[from].name}</h3>
    {from === "chatgpt" ? <PlanForm back={back} onDone={() => onAdded(undefined)} /> : from === "address" ? <AddressForm back={back} onDone={onAdded} /> : <KeyForm provider={from} name={all[from].name} back={back} onDone={onAdded} />}
  </div>
}

type Form<T> = { back: React.ReactNode; onDone: (one: T) => void }
/** Sends once at a time. The id stays the same until it worked, so that a lost answer never adds it twice. */
function useSend<T>(f: () => Promise<T>, onDone: (one: T) => void) {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  return { busy, problem, setProblem, send(e?: React.FormEvent) {
    e?.preventDefault()
    if (busy) return
    setBusy(true)
    setProblem("")
    void f().then(onDone, (no: Error) => { if (here.current) setProblem(unknown(no)) }).finally(() => { if (here.current) setBusy(false) })
  } }
}
/** Adds one. After a lost answer it may be there already, with what was typed then, so what was changed since is sent as a change. */
function useAdd(change: (body: Record<string, unknown>) => object) {
  const [id] = useState(() => newId()), lost = useRef<string>(undefined)
  return async (body: Record<string, unknown>): Promise<Account> => {
    const sent = JSON.stringify(body)
    try {
      const a = accountIn(await ask("POST", "/v1/accounts", { id, ...body }))
      return lost.current === undefined || lost.current === sent ? a : accountIn(await ask("PUT", `/v1/accounts/${id}`, change(body)))
    } catch (e) { if (e instanceof NoAnswer) lost.current = (lost.current ?? sent) === sent ? sent : ""; throw e }
  }
}
const accountIn = (x: unknown): Account => parseAccount(object(x, "answer").account)
const secret = { type: "password", autoComplete: "off", autoCapitalize: "none", spellCheck: false, "data-1p-ignore": "", "data-lpignore": "true" } as const

function KeyForm({ provider, name, back, onDone }: Form<Account> & { provider: Account["provider"]; name: string }) {
  const [key, setKey] = useState(""), add = useAdd(({ key }) => ({ key })), input = useRef<HTMLInputElement>(null)
  const { busy, problem, send } = useSend(() => add({ kind: "key", provider, key: key.trim() }), onDone)
  return <form onSubmit={(e) => { if (key.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label="Key" ref={input} value={key} onChange={setKey} {...secret} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? `Trying it at ${name}` : undefined} beside={busy ? null : back}>Try this key</Submit>
  </form>
}

const styles = [["openai", "Like OpenAI’s"], ["anthropic", "Like Anthropic’s"]] as const
const typed = (models: string) => models.split(/[\n,]/).map((m) => m.trim()).filter(Boolean)
/** Also for changing one that is there: `now`. Then only what differs is sent. */
export function AddressForm({ now: latest, back, onDone }: Form<Account> & { now?: Account }) {
  const [now] = useState(latest) // as it was when this opened, so that only what someone changed here is sent
  const [address, setAddress] = useState(now?.address ?? ""), [key, setKey] = useState(""), [name, setName] = useState(now?.name ?? ""), [style, setStyle] = useState<"openai" | "anthropic">(now?.provider === "anthropic" ? "anthropic" : "openai")
  const [models, setModels] = useState(now?.models?.join(", ") ?? ""), [bare, setBare] = useState(false), add = useAdd(({ kind: _, ...all }) => ({ key: null, models: null, ...all })), input = useRef<HTMLInputElement>(null)
  const { busy, problem, send } = useSend(async () => {
    const names = typed(models), given = { address: address.trim(), provider: style, name: name.trim() || nameFor(address), ...(bare ? { key: null } : key.trim() ? { key: key.trim() } : {}) }
    if (!now) return add({ kind: "address", ...given, ...(names.length ? { models: names } : {}) })
    const differs = Object.fromEntries(Object.entries(given).filter(([k, v]) => v !== now[k as keyof Account]))
    return accountIn(await ask("PUT", `/v1/accounts/${now.id}`, { ...differs, ...(names.join() === (now.models ?? []).join() ? {} : { models: names.length ? names : null }) }))
  }, onDone)
  return <form onSubmit={(e) => { if (address.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label="Address" ref={input} value={address} onChange={setAddress} placeholder="http://homeserver:11434" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <div className="option"><span className="small muted">How it talks</span><Choice label="How it talks" all={styles} chosen={style} onChoose={setStyle} /></div>
    <Field label={now?.key != null ? `Key, if it’s a new one. Now it ends in ${now.key || "something too short to show"}` : "Key, if it needs one"} value={key} onChange={(k) => { setKey(k); setBare(false) }} {...secret} />
    {now?.key != null && <div><button type="button" className="text-button" aria-pressed={bare} onClick={() => { setBare(!bare); setKey("") }}>{bare ? "It will be used without a key. Keep the key" : "Use it without a key"}</button></div>}
    <Field label="What to call it" value={name} onChange={setName} placeholder={nameFor(address)} maxLength={60} autoComplete="off" />
    <Field label="Its models, if it has no list of its own" value={models} onChange={setModels} placeholder="qwen3:32b, gemma3" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Trying it" : undefined} beside={busy ? null : back}>{now ? "Try and save" : "Try this address"}</Submit>
  </form>
}
/** "homeserver" for http://homeserver:11434. */
function nameFor(address: string): string { try { return new URL(address.trim()).hostname || "Home server" } catch { return "Home server" } }

const works = () => ask("GET", "/v1/chatgpt").then((x) => { const p = object(x, "plan"); return p.allowed === true && p.signedIn === true }, () => false)
/** OpenAI sends the browser to an address on this computer when it's done, which reaches Fenir only if Fenir runs here too. Otherwise one brings the address by hand. */
function PlanForm({ back, onDone }: Form<undefined>) {
  const [url, setUrl] = useState(""), [address, setAddress] = useState(""), input = useRef<HTMLInputElement>(null), link = useRef<HTMLAnchorElement>(null)
  const start = useSend(async () => { const to = new URL(text(object(await ask("POST", "/v1/chatgpt/sign-in"), "answer").url, "url")); if (to.protocol !== "https:") throw new Error("That isn’t OpenAI’s page."); return to.href }, setUrl)
  const finish = useSend(async () => {
    try { await ask("POST", "/v1/chatgpt/sign-in/finish", { address: address.trim() }) } catch (e) { if (!(e instanceof Refused && await works())) throw e } // the first try may have worked, with its answer lost
    return undefined
  }, onDone)
  useEffect(() => { if (url) link.current?.focus() }, [url])
  // On Fenir's own computer OpenAI's page finishes it by itself, before one comes back here.
  useEffect(() => {
    if (!url) return
    let over = false
    const back = () => { if (document.visibilityState === "visible") void works().then((yes) => { if (yes && !over) { over = true; onDone(undefined) } }) }
    document.addEventListener("visibilitychange", back)
    addEventListener("focus", back)
    return () => { over = true; document.removeEventListener("visibilitychange", back); removeEventListener("focus", back) }
  }, [url])
  if (!url) return <form onSubmit={start.send}>
    <p className="muted">OpenAI’s own page opens for this. Fenir never sees your password.</p>
    <p className="problem" role="alert">{start.problem}</p>
    <Submit busy={start.busy ? "Asking OpenAI" : undefined} beside={back}>Sign in at OpenAI</Submit>
  </form>
  return <form onSubmit={(e) => { if (address.trim()) finish.send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <ol className="steps">
      <li><p>Sign in on OpenAI’s page, in a new tab.</p><a className="button" ref={link} href={url} target="_blank" rel="noopener noreferrer">Open OpenAI’s page</a></li>
      <li><p>You end up on a page that may say it can’t be reached. That’s fine. Copy its whole address, and bring it here.</p>
        <Field label="The address you ended up at" ref={input} value={address} onChange={setAddress} placeholder="http://localhost:1455/…" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} /></li>
    </ol>
    <p className="problem" role="alert">{finish.problem}</p>
    <Submit busy={finish.busy ? "Finishing" : undefined} beside={!finish.busy && <button type="button" className="text-button" onClick={() => { setUrl(""); setAddress("") }}>Start again</button>}>Finish</Submit>
  </form>
}
