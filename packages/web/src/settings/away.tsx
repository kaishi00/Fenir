// How phones reach Fenir from outside the home. The owner chooses, and everyone sees what was chosen.
import { object, parseAway, parseTailscale, type HowReached, type OverTailscale } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { Titled } from "../chats/why.tsx"
import { copy } from "../copy.ts"
import { Field, Submit } from "../gate/fields.tsx"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { ask } from "../server.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { say } from "../words.ts"
import { Said } from "./settings.tsx"

type Way = NonNullable<HowReached["way"]>
/** As one chooses it. Over Tailscale Fenir has an address, which it gets by itself. */
type Pick = Way | "tailscale"
const ways = (itself = false): Record<Pick, { name: string; what: string }> => ({
  fenir: { name: say("Automatic", "how phones reach Fenir"), what: say("Phones find your Fenir from anywhere, encrypted from end to end. Where they can’t reach it straight, Fenir’s own relay passes on what it can’t read.") },
  relay: { name: say("A relay of your own"), what: say("The same, with a relay that you run on a small server on the internet.") },
  straight: { name: say("Without a relay"), what: say("Nothing in between. Your router has to let phones in, and in some networks that never works.") },
  tailscale: { name: say("Tailscale", "a private network’s name"), what: say("A private network for your devices, for browsers too. Fenir installs it on its computer, and you sign in. Your phone needs its app. If Fenir’s computer is in such a network already, that one is used, and everyone in it can open Fenir’s sign-in page.") },
  address: itself ? { name: say("An address of your own"), what: say("You take care of the way here, such as with a domain.") } : { name: say("Tailscale or an address of your own"), what: say("You take care of the way here. With Tailscale, a private network, every device needs its app.") },
  home: { name: say("Only at home"), what: say("Phones reach Fenir only in your own network.") },
})
/** For the list of the settings. */
export const shortly = (a: HowReached): string => ({ fenir: say("Automatic", "how phones reach Fenir"), relay: say("Your relay"), straight: say("Without a relay"), address: say("Your address", "how phones reach Fenir"), home: say("Only at home") })[a.way ?? "home"]
/** What has to be typed for a way. */
const typed = () => ({
  relay: { label: say("The relay’s address"), placeholder: "https://relay.example.com", done: say("The relay’s address is saved.") },
  address: { label: say("Fenir’s address"), placeholder: "https://fenir.example.com", done: say("Fenir’s address is saved.") },
})
const needs = (w: Pick | undefined): w is "relay" | "address" => w === "relay" || w === "address"

async function overTailscale(): Promise<void> {
  try { const now = parseTailscale(object(await ask("PUT", "/v1/away/tailscale"), "answer")); put("tailscale", () => now) } finally { refresh("away") }
}
async function change(body: { way: Way; relay?: string; address?: string }): Promise<void> {
  try { const now = parseAway(object(await ask("PUT", "/v1/away", body), "answer")); put("away", () => now); refresh("tailscale") } catch (e) { refresh("away"); throw e }
}

export function AwayPage({ me }: { me: Me }) {
  const a = useList("away"), t = useList("tailscale", me.role === "owner")
  if (!a) return <section className="part"><p className="muted" role="status">{say("Loading how phones reach Fenir")}</p></section>
  const now = ways()[a.way ?? "home"]
  if (me.role !== "owner") return <section className="part"><p><b>{now.name}</b></p><p className="muted">{now.what}</p><p className="muted">{say("Whoever looks after this Fenir can change it.")}</p><Now of={a} /></section>
  return <><Ways of={a} over={t} /><AtHome of={a} /></>
}

/** How it goes at the moment. */
function Now({ of: a }: { of: HowReached }) {
  if (a.trouble && a.way !== "address") return <p className="small broken">{say("On this computer, phones reach Fenir only at an address of your own.")}</p>
  if (!a.relay) return null
  const at = URL.parse(a.relay)?.host ?? a.relay
  return a.up ? <p className="small muted">{say("Connected to {at}.", { at })}</p> : <p className="small broken">{say("Fenir isn’t connected to {at} yet. Until it is, phones may not reach it from outside.", { at })}</p>
}

function Ways({ of: a, over: t }: { of: HowReached; over: OverTailscale | undefined }) {
  const group = useRef<HTMLUListElement>(null), [open, setOpen] = useState<Way>(), opened = useRef(open), [to, setTo] = useState<Pick>(), [said, setSaid] = useState("")
  const { busy, problem, setProblem, send } = useSend(() => (next.current === "tailscale" ? overTailscale() : change({ way: next.current! })), () => { setOpen(undefined); setSaid(next.current === "tailscale" ? "" : next.current === "home" ? say("Phones reach Fenir only at home now.") : say("That’s how phones reach Fenir now.")) }), next = useRef<Pick>(undefined)
  opened.current = open
  useGlide(group)
  const texts = ways(t?.can), all = (Object.keys(texts) as Pick[]).filter((w) => w !== "tailscale" || t?.can), chosen: Pick | undefined = t?.on ? "tailscale" : a.way ?? undefined, first = open ?? chosen ?? all.find((w) => w !== "fenir" || a.ready)
  function choose(w: Pick): void {
    if (busy) return
    setSaid("")
    setProblem("")
    if (w === "fenir" && !a.ready) return
    if (needs(w)) return setOpen(w)
    setOpen(undefined)
    if (w === chosen && !(w === "tailscale" && t?.trouble === "stopped")) return
    next.current = w
    setTo(w)
    send()
  }
  // The arrow keys only move here, since each of these changes who can reach Fenir.
  const key = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0, radios = [...group.current!.querySelectorAll<HTMLElement>('[role="radio"]')], at = radios.indexOf(document.activeElement as HTMLElement)
    if (!step || at < 0) return
    e.preventDefault()
    radios[(at + step + radios.length) % radios.length]!.focus()
  }
  const back = (w: Pick) => requestAnimationFrame(() => group.current?.querySelector<HTMLElement>(`[data-way="${w}"]`)?.focus())
  return <section className="part">
    <p className="muted">{a.way === null ? say("How phones reach Fenir when they aren’t at home. Until you choose, they reach it only in your own network.") : say("How phones reach Fenir when they aren’t at home.")}</p>
    {!chosen && <Now of={a} />}
    <ul className="ways" role="radiogroup" aria-label={say("How phones reach Fenir")} ref={group} onKeyDown={key}>
      {all.map((w) => { const off = w === "fenir" && !a.ready; return <li key={w} role="none">
        <button type="button" className="pick" role="radio" data-way={w} aria-checked={w === chosen} aria-disabled={off || busy} tabIndex={w === first ? 0 : -1} {...(w === chosen ? { "data-chosen": "" } : {})} onClick={() => choose(w)}>
          <b>{texts[w].name}</b>{busy && to === w && <span className="small">{say("Saving", "what Fenir is doing")}</span>}<span className="small muted">{off ? say("This comes with Fenir’s own relay, which isn’t there yet.") : texts[w].what}</span>
        </button>
        {w === chosen && w !== "tailscale" && <Now of={a} />}
        {w === "tailscale" && t?.on && <Steps of={t} onSay={setSaid} onAgain={() => choose(w)} />}
        {needs(w) && (open === w ? <Address way={w} now={w === chosen ? a[w] : null} onDone={() => { if (opened.current !== w) return; setOpen(undefined); setSaid(typed()[w].done); back(w) }} onClose={() => { setOpen(undefined); back(w) }} />
          : w === chosen && a[w] && <p className="small">{a[w]} <button type="button" className="text-button" onClick={() => choose(w)}>{say("Change the address")}</button></p>)}
      </li> })}
    </ul>
    <p className="problem" role="alert">{problem}</p>
    <Said>{said}</Said>
  </section>
}

/** What is still to do until Tailscale leads here. Fenir goes on by itself once the person said yes there. */
function Steps({ of: t, onSay, onAgain }: { of: OverTailscale; onSay: (x: string) => void; onAgain: () => void }) {
  const link = (name: string) => t.link && <a className="button first" href={t.link} target="_blank" rel="noreferrer">{name}</a>
  return <div className="over-tailscale" role="status">
    {t.step === "install" && <p className="small">{say("Fenir is installing Tailscale on its computer.")}</p>}
    {t.step === "sign-in" && (t.link ? <><p className="small">{say("Sign in on Tailscale’s page, with the account that your phone will use too. Fenir goes on by itself then.")}</p>{link(say("Sign in to Tailscale"))}</> : <p className="small">{say("Fenir is getting Tailscale’s page for signing in.")}</p>)}
    {t.step === "approve" && <><p className="small">{say("Your Tailscale wants you to approve Fenir’s computer first.")}</p>{link(say("Approve it at Tailscale"))}</>}
    {t.step === "https" && (t.link ? <><p className="small">{say("Turn on HTTPS for your Tailscale, once. Fenir goes on by itself then.")}</p>{link(say("Turn on HTTPS at Tailscale"))}</> : <p className="small">{say("Fenir is getting its address.")}</p>)}
    {t.trouble === "failed" && <><p className="small broken">{say("That didn’t work yet. Fenir tries again by itself.")}</p>{t.problem && <p className="small muted">{t.problem}</p>}</>}
    {t.trouble === "stopped" && <p className="small broken">{say("Tailscale is turned off on Fenir’s computer.")} <button type="button" className="text-button" onClick={onAgain}>{say("Turn it on again")}</button></p>}
    {t.address && !t.step && !t.trouble && <><p className="small">{say("On your phone, get Tailscale’s app and sign in with the same account. Then this address works everywhere.")}</p>
      <p className="small"><bdi>{t.address}</bdi> <button type="button" className="text-button" aria-label={say("Copy {address}", { address: t.address })} onClick={async () => onSay((await copy(t.address!)) ? say("The address is copied.") : say("This browser doesn’t allow copying. Select the address instead."))}>{say("Copy", "a button")}</button></p></>}
  </div>
}

/** Where a browser in the home opens it, and whether it may without HTTPS. */
function AtHome({ of: a }: { of: HowReached }) {
  const id = useId(), [said, setSaid] = useState(""), only = a.onlyHttps, can = only || location.protocol === "https:"
  const { busy, problem, send } = useSend(async () => { const now = parseAway(object(await ask("PUT", "/v1/away/https", { only: !only }), "answer")); put("away", () => now) }, () => setSaid(only ? say("Fenir opens without HTTPS in your home again.") : say("Browsers get in only over HTTPS now.")))
  return <section className="part">
    <Titled name={say("In your home", "where Fenir is opened")}>{say("This works for devices in your own network, and nobody outside it gets an answer there. Everyone signs in as always. Fenir’s app doesn’t need this address: it finds Fenir by itself, and its way is always encrypted.")}</Titled>
    {a.home.length > 0 && !only && <>
      <p className="muted">{say("A browser on your home’s network opens Fenir at this address.")}</p>
      <ul className="at-home">{a.home.map((at) => <li key={at}><bdi>{at}</bdi> <button type="button" className="text-button" aria-label={say("Copy {address}", { address: at })} onClick={async () => setSaid((await copy(at)) ? say("The address is copied.") : say("This browser doesn’t allow copying. Select the address instead."))}>{say("Copy", "a button")}</button></li>)}</ul>
    </>}
    <div className="turn"><div><b id={id}>{say("Only over HTTPS")}</b><p className="small muted" id={`${id}more`}>{can ? say("Without HTTPS, someone else on your network could read along. With this on, browsers need Fenir’s HTTPS address, also at home.") : say("Without HTTPS, someone else on your network could read along. To turn this on, open Fenir at an HTTPS address first.")}</p></div>
      <button type="button" className="switch" role="switch" aria-checked={only} aria-disabled={busy || !can} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => { if (!busy && can) { setSaid(""); send() } }} /></div>
    <p className="problem" role="alert">{problem}</p>
    <Said>{said}</Said>
  </section>
}

function Address({ way, now, onDone, onClose }: { way: "relay" | "address"; now: string | null; onDone: () => void; onClose: () => void }) {
  const [at, setAt] = useState(now ?? ""), input = useRef<HTMLInputElement>(null), { label, placeholder } = typed()[way], { busy, problem, send } = useSend(() => change({ way, [way]: at.trim() }), onDone)
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (at.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label={label} ref={input} value={at} onChange={setAt} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={placeholder} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "what Fenir is doing") : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>{say("Cancel", "a button")}</button>}>{say("Use it")}</Submit>
  </form>
}
