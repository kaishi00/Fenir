import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Password, shortest, Submit } from "../gate/fields.tsx"
import { useWait } from "../gate/wait.ts"
import { dayOf, sameDay, timeOf } from "../chats/when.ts"
import type { Me } from "../me.ts"
import { rise, useGlide } from "../motion.ts"
import { askMine } from "../chats/state.ts"
import { NoAnswer, Refused } from "../server.ts"
import { get, put, useList, type Device } from "./lists.ts"
import { Said } from "./settings.tsx"

const last = (d: Device) => { const day = dayOf(d.seen), now = Date.now(); return sameDay(d.seen, now) ? `Last used today at ${timeOf(d.seen)}` : sameDay(d.seen, now - 86_400_000) ? "Last used yesterday" : `Last used on ${day}` }

/** What a phone's own service has already taken can't be called back. */
const late = "If a notification was already on its way there, it can still show."
export function Devices({ me }: { me: Me }) {
  const all = useList("devices"), rows = useRef<HTMLUListElement>(null), head = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState<string>(), [said, setSaid] = useState(""), [problem, setProblem] = useState("")
  useGlide(rows)
  const here = all?.find((d) => d.id === me.session), others = (all ?? []).filter((d) => d !== here).sort((a, b) => b.seen - a.seen)
  const rest = async () => (await get("devices")).filter((d) => d.id !== me.session)
  async function end(some: Device[], what: string) {
    if (busy) return
    setBusy(what)
    setSaid("")
    setProblem("")
    try {
      // For all of them the server says who they are, until none is left: one may have signed in since.
      for (let left = what === "all" ? await rest() : some; left.length; left = what === "all" ? await rest() : []) for (const d of left) {
        // One that is gone already was signed out by itself, or from another device.
        await askMine("DELETE", `/v1/devices/${d.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
        put("devices", (now) => now.filter((x) => x.id !== d.id))
      }
      setSaid(what !== "all" ? `${some[0]!.device} is signed out. ${late}` : `The others are signed out. ${late}`)
      head.current?.focus()
    } catch (e) { setProblem(`${(e as Error).message} ${e instanceof NoAnswer ? "Whether it’s signed out isn’t known yet." : "It’s still signed in."}`) } finally { setBusy(undefined) }
  }
  return <section className="part">
    <h2 ref={head} tabIndex={-1}>Where you’re signed in</h2>
    {all ? <ul className="lines" ref={rows}>
      {here && <li><div><b>{here.device}</b><p className="small muted">This device</p></div></li>}
      {others.map((d) => <li key={d.id} data-glide={d.id}><div><b>{d.device}</b><p className="small muted">{last(d)}</p></div>
        <button className="button" aria-label={`${busy === d.id ? "Signing out" : "Sign out"} ${d.device}`} aria-disabled={!!busy} onClick={() => void end([d], d.id)}>{busy === d.id ? "Signing out" : "Sign out"}</button></li>)}
    </ul> : <p className="muted" role="status">Loading your devices</p>}
    {others.length > 1 && <div><button className="text-button" aria-disabled={!!busy} onClick={() => void end(others, "all")}>{busy === "all" ? "Signing the others out" : "Sign out all the others"}</button></div>}
    <p className="problem" role="alert">{problem}</p>
    <Said>{said}</Said>
  </section>
}

export function ChangePassword({ me }: { me: Me }) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const close = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part">
    <h2>Password</h2>
    {open ? <Form me={me} close={close} /> : <div><button className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>Change your password</button></div>}
    <Said>{said}</Said>
  </section>
}
function Form({ me, close }: { me: Me; close: (said: string) => void }) {
  const [now, setNow] = useState(""), [next, setNext] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), [wait, setWait, over] = useWait()
  const first = useRef<HTMLInputElement>(null), second = useRef<HTMLInputElement>(null)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy || wait) return
    if (!now) return first.current?.focus()
    if (next.length < shortest) { setProblem(`The new one needs at least ${shortest} characters.`); return second.current?.focus() }
    setBusy(true)
    setProblem("")
    try {
      await askMine("PUT", "/v1/me/password", { now, next })
      put("devices", (all) => all.filter((d) => d.id === me.session))
      close("Your password is changed, and your other devices are signed out.")
    } catch (e) {
      setBusy(false)
      setWait(e instanceof Refused ? e.wait : 0)
      if (e instanceof Refused && e.status === 403) { first.current?.focus(); first.current?.select() }
      setProblem(e instanceof NoAnswer ? `${e.message} It may be changed already. If the old one is refused next time, it was.` : (e as Error).message)
    }
  }
  return <form className="unfolds" ref={(e) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e); first.current?.focus() } }} onSubmit={(e) => void save(e)}>
    {/* So that a password manager knows whose it is. */}
    <input className="unseen" type="text" autoComplete="username" value={me.name} readOnly tabIndex={-1} aria-hidden="true" />
    <Password label="The one you use now" ref={first} value={now} onChange={setNow} />
    <Password label="New password" ref={second} value={next} onChange={setNext} fresh />
    <p className="small muted">Your other devices are signed out when you save it.</p>
    <p className="problem" role="alert">{over ? "" : problem}</p>
    <Submit busy={busy ? "Saving" : undefined} wait={wait} beside={!busy && <button type="button" className="text-button" onClick={() => close("")}>Cancel</button>}>Save it</Submit>
  </form>
}
