// The person's own other computers, a Mac or a PC, that their bots can run commands on: a code pairs one, and it works while Fenir runs there.
import { object, text } from "@fenir/protocol"
import { useEffect, useRef, useState } from "react"
import { Code } from "../chats/rich/code.tsx"
import { askMine, Over } from "../chats/state.ts"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import { rise, useGlide } from "../motion.ts"
import { NoAnswer, Refused } from "../server.ts"
import { put, refreshRunners, useList, type Runner } from "./lists.ts"
import { Said } from "./settings.tsx"

/** It opens under what was pressed, and the keyboard begins in its first field. */
export const unfold = (e: HTMLElement | null) => { if (e && !e.dataset.open) { e.dataset.open = ""; rise(e); e.querySelector<HTMLElement>("input, button")?.focus() } }
const systems: Record<string, string> = { darwin: "Mac", win32: "Windows", linux: "Linux" }
/** Nothing tells when one goes to sleep or wakes. */
const lookEveryMs = 5000

export function Computers() {
  const all = useList("runners")?.filter((r) => r.kind === "remote"), rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null), [adds, setAdds] = useState(false), [said, setSaid] = useState("")
  useGlide(rows)
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) refreshRunners() }, lookEveryMs); return () => clearInterval(t) }, [])
  const back = () => requestAnimationFrame(() => opener.current?.focus()), added = useRef(false)
  // What closes it can be the computer, and not a press, so the button may come later than the next frame.
  useEffect(() => { if (adds) added.current = true; else if (added.current) opener.current?.focus() }, [adds])
  return <>
    <h2>Your computers</h2>
    <p className="muted">Your bots can run commands on another Mac, Windows or Linux computer of yours, for example to build an iPhone app. Fenir itself works without any. Only your own bots can use one, each as its settings allow.</p>
    {all ? all.length > 0 && <ul className="lines" ref={rows}>{all.map((r) => <One key={r.id} of={r} onGone={() => { setSaid(`${r.name} is removed.`); back() }} />)}</ul> : <p className="muted" role="status">Loading your computers</p>}
    {adds && all ? <Add all={all} onClose={(r) => { setAdds(false); if (r) setSaid(`${r.name} is added. You can tell a bot to run something there now.`) }} />
      : <div><button type="button" className="button first" ref={opener} aria-disabled={!all} onClick={() => { if (all) { setAdds(true); setSaid("") } }}><Icon name="plus" size={16} />Add a computer</button></div>}
    <Said>{said}</Said>
  </>
}

function One({ of: r, onGone }: { of: Runner; onGone: () => void }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState("")
  async function remove(): Promise<void> {
    if (busy) return
    setBusy(true)
    setProblem("")
    try {
      await askMine("DELETE", `/v1/runners/${r.id}`).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })
      put("runners", (all) => all.filter((x) => x.id !== r.id))
      return onGone()
    } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refreshRunners()
      setProblem(e instanceof NoAnswer ? `${e.message} It may have been done already.` : (e as Error).message)
    }
    setBusy(false)
  }
  return <li data-glide={r.id}><div><b>{r.name}</b><p className="small muted">{systems[r.platform] ?? r.platform}</p>
    <p className="small">{r.on ? "Ready" : "Asleep, or Fenir isn’t running there. What a bot starts there waits for it."}</p></div>
    <button type="button" className="text-button" aria-label={`Remove ${r.name}`} aria-expanded={sure} onClick={() => setSure(!sure)}>Remove</button>
    {sure && <div className="link unfolds" ref={unfold}><p>Your bots can’t use it anymore. Of what still runs there, nobody will hear how it ended. No file on it is deleted.</p>
      <div className="buttons"><button type="button" className="button" aria-disabled={busy} onClick={() => void remove()}>{busy ? "Removing" : `Remove ${r.name}`}</button><button type="button" className="text-button" onClick={() => setSure(false)}>Keep it</button></div></div>}
    <p className="problem small" role="alert">{problem}</p>
  </li>
}

/** Where another computer reaches Fenir: the secret that it gets must not go there unencrypted, and its Fenir refuses that too. */
const from = (x: string): string | undefined => { const u = URL.parse(x.trim()); return u?.protocol === "https:" ? u.origin : undefined }

/** First its name, then what to type there. It closes by itself once the computer is there. */
function Add({ all, onClose }: { all: Runner[]; onClose: (r?: Runner) => void }) {
  const [name, setName] = useState(""), [typed, setTyped] = useState(""), [code, setCode] = useState<string>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState(""), field = useRef<HTMLInputElement>(null), at = useRef<HTMLInputElement>(null), steps = useRef<HTMLDivElement>(null)
  const address = from(location.origin) ?? from(typed)
  /** Those from before aren't the new one. */
  const [before] = useState(() => new Set(all.map((r) => r.id)))
  const here = code === undefined ? undefined : all.find((r) => !before.has(r.id))
  useEffect(() => { if (here) onClose(here) }, [here])
  useEffect(() => { if (code) { rise(steps.current); steps.current?.focus() } }, [code])
  async function make(): Promise<void> {
    if (busy) return
    if (!name.trim()) return field.current?.focus()
    if (!address) { at.current?.focus(); return setProblem("The address begins with https://, such as https://fenir.example.com.") }
    setBusy(true)
    setProblem("")
    try { setCode(text(object(await askMine("POST", "/v1/runners/code", { name: name.trim() }), "answer").code, "code")) } catch (e) {
      if (e instanceof Over) return
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  const cancel = <button type="button" className="text-button" onClick={() => onClose()}>Cancel</button>
  return <form className="unfolds" ref={unfold} onSubmit={(e) => { e.preventDefault(); void make() }}>
    <h3>Add a computer</h3>
    {code === undefined ? <>
      <Field label="Name, as you call it to your bots" ref={field} value={name} onChange={(x) => { setName(x); setProblem("") }} maxLength={40} placeholder="macbook" autoComplete="off" autoCapitalize="none" />
      {!from(location.origin) && <><Field label="Fenir’s address, for that computer" ref={at} value={typed} onChange={(x) => { setTyped(x); setProblem("") }} maxLength={253} placeholder="https://fenir.example.com" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <p className="small muted">You opened Fenir without encryption, which works only on its own computer or at home. Another computer needs its address that begins with https://.</p></>}</>
      : <div className="unfolds" ref={steps} tabIndex={-1} role="group" aria-label={`What to do on ${name.trim()}`}>
        <p>Do this on {name.trim()}, in its Terminal, or in PowerShell on Windows. It needs Node 26, pnpm and Git.</p>
        <Code kind="1. Get Fenir" text={"git clone https://github.com/kaishi00/Fenir\ncd Fenir\npnpm install"} open />
        <p className="small muted">On Windows and Linux, let it set up the box for commands once: <code>powershell -ExecutionPolicy Bypass -File scripts\setup\windows.ps1</code> or <code>sudo sh scripts/setup/linux.sh</code>. A Mac needs nothing.</p>
        <Code kind="2. Pair it, within 10 minutes" text={`node packages/runner/src/main.ts pair ${address} ${code}`} open />
        <Code kind="3. Let Fenir run there" text="node packages/runner/src/main.ts run" open />
        <p className="small muted">It works as long as this last one runs, so leave its window open. After a restart, run it again.</p>
        <p role="status">Waiting for {name.trim()}</p>
      </div>}
    <p className="problem" role="alert">{problem}</p>
    {code === undefined ? <Submit busy={busy ? "Making a code" : undefined} beside={!busy && cancel}>Go on</Submit> : <div className="buttons"><button type="button" className="button" aria-disabled={busy} onClick={() => void make()}>Make a new code</button>{cancel}</div>}
  </form>
}
