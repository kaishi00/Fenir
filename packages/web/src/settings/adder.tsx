// Adding where models come from, the same on a new server and in the settings: pick one, and it opens.
import { parseAccount, text, object, type Account } from "@fenir/protocol"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { fenirApp } from "../fenir-app.ts"
import { newId } from "../ids.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { rise } from "../motion.ts"
import { ask, NoAnswer, Refused } from "../server.ts"
import { rich, say } from "../words.ts"
import { Choice } from "./settings.tsx"

export type Plans = "chatgpt" | "grok" | "claude"
type From = Account["provider"] | "address" | Plans
const isPlan = (f: From | undefined): f is Plans => f === "chatgpt" || f === "grok" || f === "claude"
/** Whether a plan can still be added, is there already, or isn't allowed. */
export type Offer = "free" | "taken" | "off"
export const offer = (allowed: boolean | undefined, signedIn: boolean | undefined): Offer => (!allowed ? "off" : signedIn ? "taken" : "free")
const all = (): Record<From, { name: string; what: string }> => ({
  chatgpt: { name: say("ChatGPT plan"), what: say("The plan you already pay for. Only for your own chats.") },
  grok: { name: say("Grok plan"), what: say("SuperGrok or X Premium, if you already pay for it. Only for your own chats.") },
  claude: { name: say("Claude plan"), what: say("The plan you already pay for, through Claude Code on Fenir’s computer. Only for your own chats.") },
  anthropic: { name: "Anthropic", what: say("API key") },
  openai: { name: "OpenAI", what: say("API key") },
  google: { name: "Google", what: say("API key") },
  openrouter: { name: "OpenRouter", what: say("One API key for many models") },
  address: { name: say("An address of your own"), what: say("A model at home, or any service that works like OpenAI’s or Anthropic’s") },
})
export const unknown = (e: Error): string => (e instanceof NoAnswer ? say("{problem} Whether it was saved isn’t known yet.", { problem: e.message }) : e.message)
/** Opens where the button for it was, with the first field ready to type in. */
export const unfolds = (e: HTMLElement | null): void => {
  if (!e || e.dataset.open) return
  e.dataset.open = ""
  rise(e)
  ;(e.querySelector<HTMLElement>("input:not([aria-hidden]), select") ?? e.querySelector<HTMLElement>("form button"))?.focus()
}

/** `first`: for someone who may not know what a key is, so the ways without one come alone. */
export function Adder({ owner, plans, first = false, onOpen, onAdded }: { owner: boolean; first?: boolean; plans: Record<Plans, Offer>; /** One of them is open. */ onOpen?: () => void; onAdded: (one: Account | Plans) => void }) {
  const [from, setFrom] = useState<From>(), [keys, setKeys] = useState(!first), list = useRef<HTMLUListElement>(null), was = useRef<From>(undefined)
  // A sign-in can also end without this page.
  const now = isPlan(from) ? plans[from] : undefined
  useEffect(() => { if (isPlan(from) && now === "taken") onAdded(from); else if (now === "off") setFrom(undefined) }, [now])
  useEffect(() => { if (!from && was.current) (list.current?.querySelector<HTMLElement>(`[data-from="${was.current}"]`) ?? list.current?.querySelector("button"))?.focus(); was.current = from }, [from])
  // What the button for keys opens comes after it, also for someone with a keyboard.
  const offer = (fs: From[]) => fs.map((f) => <li key={f}><button type="button" className="pick" data-from={f} onClick={() => { setFrom(f); onOpen?.() }}><b>{all()[f].name}</b><span className="small muted">{all()[f].what}</span></button></li>), froms = Object.keys(all()) as From[]
  if (!from) return <ul className="offers" ref={list}>{offer(froms.filter((f) => isPlan(f) && plans[f] === "free"))}
    {first && <li><button type="button" className="pick" aria-expanded={keys} onClick={() => setKeys(!keys)}><b>{say("An API key, or a model of your own")}</b><span className="small muted">{say("A secret text from a provider’s website. What is used is billed there, apart from any plan.")}</span></button></li>}
    {keys && offer(froms.filter((f) => !isPlan(f) && (f !== "address" || owner)))}</ul>
  const back = <button type="button" className="text-button" onClick={() => setFrom(undefined)}>{say("Pick another")}</button>
  return <div className="unfolds" ref={unfolds}>
    <h3>{all()[from].name}</h3>
    {from === "chatgpt" ? <PlanForm back={back} onDone={() => onAdded("chatgpt")} /> : from === "grok" ? <GrokForm back={back} onDone={() => onAdded("grok")} /> : from === "claude" ? <ClaudeForm back={back} onDone={() => onAdded("claude")} /> : from === "address" ? <AddressForm back={back} onDone={onAdded} /> : <KeyForm provider={from} name={all()[from].name} back={back} onDone={onAdded} />}
  </div>
}

type Form<T> = { back: React.ReactNode; onDone: (one: T) => void }
/** Sends once at a time. The id stays the same until it worked, so that a lost answer never adds it twice. */
export function useSend<T>(f: () => Promise<T>, onDone: (one: T) => void) {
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
export const secret = { type: "password", autoComplete: "off", autoCapitalize: "none", spellCheck: false, dir: "ltr", "data-1p-ignore": "", "data-lpignore": "true" } as const

/** Where each of them makes keys. */
const madeAt: Record<Account["provider"], string> = { anthropic: "https://platform.claude.com/settings/keys", openai: "https://platform.openai.com/api-keys", google: "https://aistudio.google.com/apikey", openrouter: "https://openrouter.ai/settings/keys" }

function KeyForm({ provider, name, back, onDone }: Form<Account> & { provider: Account["provider"]; name: string }) {
  const [key, setKey] = useState(""), add = useAdd(({ key }) => ({ key })), input = useRef<HTMLInputElement>(null)
  const { busy, problem, send } = useSend(() => add({ kind: "key", provider, key: key.trim() }), onDone)
  return <form onSubmit={(e) => { if (key.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label={say("Key", "a secret text from a model provider")} ref={input} value={key} onChange={setKey} {...secret} />
    <p className="small muted">{rich("You make one on <a>their website</a>, with an account there. Copy it from there, and paste it here.", { a: (x: ReactNode) => <a className="text-button" href={madeAt[provider]} target="_blank" rel="noopener noreferrer">{x}</a> })}</p>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Trying it at {name}", { name }) : undefined} beside={busy ? null : back}>{say("Try this key")}</Submit>
  </form>
}

const styles = () => [["openai", say("Like OpenAI’s")], ["anthropic", say("Like Anthropic’s")]] as const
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
    <Field label={say("Address", "of a server with models")} ref={input} value={address} onChange={setAddress} placeholder="http://homeserver:11434" inputMode="url" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <div className="option"><span className="small muted">{say("How it talks")}</span><Choice label={say("How it talks")} all={styles()} chosen={style} onChoose={setStyle} /></div>
    <Field label={now?.key != null ? now.key ? say("Key, if it’s a new one. Now it ends in {key}", { key: now.key }) : say("Key, if it’s a new one. The one it has is too short to show any of it") : say("Key, if it needs one")} value={key} onChange={(k) => { setKey(k); setBare(false) }} {...secret} />
    {now?.key != null && <div><button type="button" className="text-button" aria-pressed={bare} onClick={() => { setBare(!bare); setKey("") }}>{bare ? say("It will be used without a key. Keep the key") : say("Use it without a key")}</button></div>}
    <Field label={say("What to call it")} value={name} onChange={setName} placeholder={nameFor(address)} maxLength={60} autoComplete="off" />
    <Field label={say("Its models, if it has no list of its own")} value={models} onChange={setModels} placeholder="qwen3:32b, gemma3" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Trying it") : undefined} beside={busy ? null : back}>{now ? say("Try and save") : say("Try this address")}</Submit>
  </form>
}
/** "homeserver" for http://homeserver:11434. */
function nameFor(address: string): string { try { return new URL(address.trim()).hostname || say("Home server") } catch { return say("Home server") } }

const works = (plan: Plans) => ask("GET", `/v1/${plan}`).then((x) => { const p = object(x, "plan"); return (p.allowed ?? p.on) === true && p.signedIn === true }, () => false)
/** Looks whether they signed in, whenever they come back to this page. */
function useBack(plan: Plans, wanted: boolean, onDone: () => void) {
  useEffect(() => {
    if (!wanted) return
    let over = false
    const back = () => { if (document.visibilityState === "visible") void works(plan).then((yes) => { if (yes && !over) { over = true; onDone() } }) }
    document.addEventListener("visibilitychange", back)
    addEventListener("focus", back)
    return () => { over = true; document.removeEventListener("visibilitychange", back); removeEventListener("focus", back) }
  }, [plan, wanted])
}
/** Signing in to Claude happens only inside Claude Code, on Fenir's computer. This shows what it says, as it says it, and hands it what one types. */
function ClaudeForm({ back, onDone }: Form<undefined>) {
  const [now, setNow] = useState<{ id: string; said: string; open: boolean }>(), [line, setLine] = useState(""), input = useRef<HTMLInputElement>(null), link = useRef<HTMLAnchorElement>(null)
  const take = (x: unknown) => {
    const s = object(x, "answer")
    if (s.signedIn === true) return onDone(undefined)
    setNow({ id: text(s.id, "id"), said: text(s.said, "said"), open: s.open === true })
  }
  const start = useSend(() => ask("POST", "/v1/claude/sign-in"), take)
  const type = useSend(async () => {
    try { return await ask("POST", "/v1/claude/sign-in/type", { id: now?.id, text: line.trim() }) } catch (e) { if (await works("claude")) return { signedIn: true }; throw e } // it may have worked, with its answer lost
  }, (x) => { setLine(""); take(x) })
  const going = now !== undefined, busy = start.busy || type.busy
  // Claude Code can say more at any time, or end. What another tab started is not this one's.
  useEffect(() => {
    if (!now?.open || busy) return
    let over = false
    const timer = setInterval(() => void ask("GET", "/v1/claude/sign-in").then((x) => { if (!over && object(x, "answer").id === now.id) take(x) }, () => {}), 2000)
    return () => { over = true; clearInterval(timer) }
  }, [now?.id, now?.open, busy])
  useEffect(() => { if (going) link.current?.focus() }, [going])
  useBack("claude", going, () => onDone(undefined))
  if (!now) return <form onSubmit={start.send}>
    <p className="muted">{say("You sign in to Claude Code, Anthropic’s own program, which runs on Fenir’s computer. Your browser opens Claude’s page for it, so Fenir never sees your password.")}</p>
    <p className="problem" role="alert">{start.problem}</p>
    <Submit busy={start.busy ? say("Starting Claude Code") : undefined} beside={start.busy ? null : back}>{say("Start Claude Code’s sign-in")}</Submit>
  </form>
  const again = <button type="button" className="text-button" onClick={() => { type.setProblem(""); start.send() }}>{say("Start again")}</button>
  return <form onSubmit={(e) => { if (busy) e.preventDefault(); else if (!now.open) start.send(e); else if (line.trim()) type.send(e); else { e.preventDefault(); input.current?.focus() } }}>
    {now.open && <p className="muted">{say("Open the link and sign in with your own plan. If Claude’s page gives you a code, paste it below.")}</p>}
    <div className="says" role="log" aria-label={say("What Claude Code says")} tabIndex={0}>{now.said.split(/(https:\/\/\S+)/).map((part, i) => (i % 2 ? <a key={i} ref={i === 1 ? link : undefined} href={part} target="_blank" rel="noopener noreferrer">{part}</a> : part))}</div>
    {now.open && <Field label={say("Type to Claude Code")} ref={input} value={line} onChange={setLine} autoComplete="off" autoCapitalize="none" spellCheck={false} />}
    <p className="problem" role="alert">{type.problem || start.problem}</p>
    {now.open ? <Submit busy={type.busy ? say("Waiting for Claude Code") : start.busy ? say("Starting again") : undefined} beside={!busy && <>{again}{back}</>}>{say("Send", "a button that sends a code")}</Submit>
      : <Submit busy={start.busy ? say("Starting Claude Code") : undefined} beside={start.busy ? null : back}>{say("Start again")}</Submit>}
  </form>
}
/** xAI's page shows a code and asks whether it is the same here. Once the person agreed there, on any device, Fenir hears of it by itself. */
function GrokForm({ back, onDone }: Form<undefined>) {
  const [now, setNow] = useState<{ id: string; url: string; code: string }>(), [ended, setEnded] = useState(""), link = useRef<HTMLAnchorElement>(null), form = useRef<HTMLFormElement>(null), [later, setLater] = useState(""), here = useRef(new AbortController())
  useEffect(() => { const c = here.current = new AbortController(); return () => c.abort() }, [])
  const start = useSend(async () => {
    let s = object(await ask("POST", "/v1/grok/sign-in"), "answer")
    // xAI doesn't answer right now. Nothing has begun, so this asks again until the person leaves.
    for (let wait = 2000; typeof s.later === "string"; wait = Math.min(wait * 2, 30_000)) {
      setLater(say("{problem} Fenir keeps trying.", { problem: s.later }))
      await new Promise((r) => setTimeout(r, wait))
      here.current.signal.throwIfAborted()
      s = object(await ask("POST", "/v1/grok/sign-in"), "answer")
    }
    const to = new URL(text(s.url, "url"))
    if (to.protocol !== "https:") throw new Error(say("That isn’t xAI’s page."))
    return { id: text(s.id, "id"), url: to.href, code: text(s.code, "code") }
  }, (s) => { setEnded(""); setLater(""); setNow(s) })
  useEffect(() => {
    if (!now) return
    link.current?.focus()
    let over = false
    const look = () => void ask("GET", "/v1/grok/sign-in").then((x) => {
      const s = object(x, "answer"), last = s.now == null ? undefined : object(s.now, "now"), mine = last?.id === now.id
      if (over || (mine && last.worked !== true && last.problem === null)) return
      // A server that was started again knows only whether they are signed in.
      if (mine ? last.worked === true : !last && s.signedIn === true) { over = true; onDone(undefined) }
      else { over = true; setNow(undefined); setEnded(mine ? text(last.problem, "problem") : say("This sign-in was ended. Start again.")) }
    }, () => {}) // the next one can get through
    const timer = setInterval(look, 2000), back = () => { if (document.visibilityState === "visible") look() }
    document.addEventListener("visibilitychange", back)
    return () => { over = true; clearInterval(timer); document.removeEventListener("visibilitychange", back) }
  }, [now?.id])
  // The link that had the focus is gone.
  useEffect(() => { if (ended) form.current?.querySelector<HTMLElement>(".submit button")?.focus() }, [ended])
  if (!now) return <form ref={form} onSubmit={start.send}>
    <p className="muted">{say("xAI’s own page opens for this. Fenir never sees your password.")}</p>
    <p className="problem" role="alert">{start.problem || (start.busy ? "" : ended)}</p>
    <p className="muted" role="status">{start.busy && later}</p>
    <Submit busy={start.busy ? say("Asking xAI") : undefined} beside={start.busy && !later ? null : back}>{say("Sign in at xAI")}</Submit>
  </form>
  return <form onSubmit={(e) => e.preventDefault()}>
    <p>{rich("Open xAI’s page and sign in there. It should show this code: <b>{code}</b>", { code: now.code, b: (x: React.ReactNode) => <b>{x}</b> })}</p>
    <p className="muted" role="status">{say("Fenir goes on by itself once you agreed there.")}</p>
    <div className="submit"><a className="button first" ref={link} href={now.url} target="_blank" rel="noopener noreferrer">{say("Open xAI’s page")}</a>{back}</div>
  </form>
}
/** Whether this browser is on Fenir's own computer, or reaches it as if it were. */
const onIts = (): boolean => ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
/**
 * OpenAI sends the browser to an address on its own computer when it's done. That reaches Fenir by itself if Fenir runs there too, and
 * Fenir's app brings it otherwise. From any other browser one brings the address by hand.
 */
function PlanForm({ back, onDone }: Form<undefined>) {
  const [url, setUrl] = useState(""), [address, setAddress] = useState(""), [byHand, setByHand] = useState(false), /** How what the app caught gets to Fenir. */ [sends, setSends] = useState<"now" | "again">(), input = useRef<HTMLInputElement>(null), link = useRef<HTMLAnchorElement>(null), newest = useRef("")
  const signIn = fenirApp?.signIn, itself = !byHand && (!!signIn || onIts())
  const start = useSend(async () => { const to = new URL(text(object(await ask("POST", "/v1/chatgpt/sign-in"), "answer").url, "url")); if (to.protocol !== "https:") throw new Error(say("That isn’t OpenAI’s page.")); return to.href }, (to) => { setUrl(to); void caught(to) })
  const finish = useSend(async () => {
    try { await ask("POST", "/v1/chatgpt/sign-in/finish", { address: address.trim() }) } catch (e) { if (!(e instanceof Refused && await works("chatgpt"))) throw e } // the first try may have worked, with its answer lost
    return undefined
  }, onDone)
  /** In Fenir's app, which opens the page too. Without a connection it sends what was caught again, later each time, until Fenir says something or someone starts again. Fenir asks OpenAI once about it, however often it comes. */
  async function caught(to: string) {
    newest.current = to
    const end = await signIn?.(to).catch(() => undefined)
    if (!end || newest.current !== to) return
    setAddress(end)
    setByHand(false)
    finish.setProblem("")
    setSends("now")
    for (let wait = 1000; ; wait = Math.min(wait * 2, 10_000)) {
      const no = await ask("POST", "/v1/chatgpt/sign-in/finish", { address: end }).then(() => undefined, (e: Error) => e)
      // It may have worked before, with its answer lost.
      const over = !no || await works("chatgpt")
      if (newest.current !== to) return
      if (over) return onDone(undefined)
      if (!(no instanceof NoAnswer)) { setSends(undefined); return finish.setProblem(no!.message) }
      setSends("again")
      await new Promise((go) => setTimeout(go, wait))
      if (newest.current !== to) return
    }
  }
  useEffect(() => () => { newest.current = "" }, [])
  useEffect(() => { if (url) (byHand ? input : link).current?.focus() }, [url, byHand])
  // Where it finishes by itself, it has before one comes back here.
  useBack("chatgpt", !!url, () => onDone(undefined))
  if (!url) return <form onSubmit={start.send}>
    <p className="muted">{say("OpenAI’s own page opens for this. Fenir never sees your password.")}</p>
    <p className="problem" role="alert">{start.problem}</p>
    <Submit busy={start.busy ? say("Asking OpenAI") : undefined} beside={back}>{say("Sign in at OpenAI")}</Submit>
  </form>
  const again = <button type="button" className="text-button" onClick={() => { newest.current = ""; setUrl(""); setAddress(""); setByHand(false); setSends(undefined); finish.setProblem("") }}>{say("Start again")}</button>
  const open = <a className={itself ? "button first" : "button"} ref={link} href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => { if (signIn) { e.preventDefault(); void caught(url) } }}>{say("Open OpenAI’s page")}</a>
  if (itself) return <form onSubmit={(e) => e.preventDefault()}>
    <p>{signIn ? say("OpenAI’s page is open in your browser. Sign in there.") : say("Sign in on OpenAI’s page, in a new tab.")}</p>
    <p className="muted" role="status">{sends === "now" ? say("Finishing", "while an account is added") : sends ? say("You are signed in at OpenAI, but there’s no connection to Fenir. It goes on by itself once that is back.") : say("Fenir goes on by itself once you agreed there.")}</p>
    <p className="problem" role="alert">{finish.problem}</p>
    {sends !== "now" && <div className="submit">{!sends && open}{again}</div>}
    {!sends && <button type="button" className="text-button" onClick={() => setByHand(true)}>{say("Did you end up on a page that can’t be reached?")}</button>}
  </form>
  return <form onSubmit={(e) => { if (address.trim()) finish.send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <ol className="steps">
      <li><p>{say("Sign in on OpenAI’s page, in a new tab.")}</p>{open}</li>
      <li><p>{say("You end up on a page that may say it can’t be reached. That’s fine. Copy its whole address, and bring it here.")}</p>
        <div className="where-it-is" aria-hidden="true"><b dir="ltr">http://127.0.0.1:1455/auth/callback?code=…</b><span>{say("This page can’t be reached", "a small picture of what a browser shows")}</span></div>
        <Field label={say("The address you ended up at")} ref={input} value={address} onChange={setAddress} placeholder="http://127.0.0.1:1455/…" inputMode="url" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} /></li>
    </ol>
    <p className="problem" role="alert">{finish.problem}</p>
    <Submit busy={finish.busy ? say("Finishing", "while an account is added") : undefined} beside={!finish.busy && again}>{say("Finish", "a button that adds an account")}</Submit>
  </form>
}
