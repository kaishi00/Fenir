// How phones reach Fenir from outside the home. The owner chooses, and everyone sees what was chosen.
import { object, parseAway, type Away } from "@fenir/protocol"
import { useRef, useState } from "react"
import { Field, Submit } from "../gate/fields.tsx"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { ask } from "../server.ts"
import { unfolds, useSend } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { Said } from "./settings.tsx"

type Way = NonNullable<Away["way"]>
const ways: Record<Way, { name: string; what: string }> = {
  fenir: { name: "Automatic", what: "Phones find your Fenir from anywhere, encrypted from end to end. Where they can’t reach it straight, Fenir’s own relay passes on what it can’t read." },
  relay: { name: "A relay of your own", what: "The same, with a relay that you run on a small server on the internet." },
  straight: { name: "Without a relay", what: "Nothing in between. Your router has to let phones in, and in some networks that never works." },
  address: { name: "Tailscale or an address of your own", what: "You take care of the way here. With Tailscale, a private network, every device needs its app." },
  home: { name: "Only at home", what: "Phones reach Fenir only in your own network." },
}
/** What has to be typed for a way. */
const typed = {
  relay: { label: "The relay’s address", placeholder: "https://relay.example.com", done: "Phones use your relay now." },
  address: { label: "Fenir’s address", placeholder: "https://fenir.example.com", done: "Phones use this address now." },
} as const
const needs = (w: Way | undefined): w is keyof typeof typed => w === "relay" || w === "address"

async function change(body: { way: Way; relay?: string; address?: string }): Promise<void> {
  try { const now = parseAway(object(await ask("PUT", "/v1/away", body), "answer")); put("away", () => now) } catch (e) { refresh("away"); throw e }
}

export function AwayPage({ me }: { me: Me }) {
  const a = useList("away")
  if (!a) return <section className="part"><p className="muted" role="status">Loading how phones reach Fenir</p></section>
  if (me.role !== "owner") return <section className="part"><p><b>{ways[a.way ?? "home"].name}</b></p><p className="muted">{ways[a.way ?? "home"].what} Whoever looks after this Fenir can change it.</p><Now of={a} /></section>
  return <Ways of={a} />
}

/** How it goes at the moment. */
function Now({ of: a }: { of: Away }) {
  if (a.trouble && a.way !== "address") return <p className="small broken">{a.trouble}</p>
  if (!a.relay) return null
  const at = URL.parse(a.relay)?.host ?? a.relay
  return a.up ? <p className="small muted">Connected to {at}.</p> : <p className="small broken">Fenir isn’t connected to {at} yet. Until it is, phones may not reach it from outside.</p>
}

function Ways({ of: a }: { of: Away }) {
  const group = useRef<HTMLUListElement>(null), [open, setOpen] = useState<Way>(), [to, setTo] = useState<Way>(), [said, setSaid] = useState("")
  const { busy, problem, setProblem, send } = useSend(() => change({ way: next.current! }), () => { setOpen(undefined); setSaid(next.current === "home" ? "Phones reach Fenir only at home now." : "That’s how phones reach Fenir now.") }), next = useRef<Way>(undefined)
  useGlide(group)
  const all = (Object.keys(ways) as Way[]), chosen = a.way ?? undefined, first = open ?? chosen ?? all.find((w) => w !== "fenir" || a.ready)
  function choose(w: Way): void {
    if (busy) return
    setSaid("")
    setProblem("")
    if (w === "fenir" && !a.ready) return
    if (needs(w)) return setOpen(w)
    setOpen(undefined)
    if (w === chosen) return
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
  const back = (w: Way) => requestAnimationFrame(() => group.current?.querySelector<HTMLElement>(`[data-way="${w}"]`)?.focus())
  return <section className="part">
    <p className="muted">How phones reach Fenir when they aren’t at home.{a.way === null && " Until you choose, they reach it only in your own network."}</p>
    <ul className="ways" role="radiogroup" aria-label="How phones reach Fenir" ref={group} onKeyDown={key}>
      {all.map((w) => { const off = w === "fenir" && !a.ready; return <li key={w} role="none">
        <button type="button" className="pick" role="radio" data-way={w} aria-checked={w === chosen} aria-disabled={off || busy} tabIndex={w === first ? 0 : -1} {...(w === chosen ? { "data-chosen": "" } : {})} onClick={() => choose(w)}>
          <b>{ways[w].name}</b>{busy && to === w && <span className="small">Saving</span>}<span className="small muted">{off ? "This comes with Fenir’s own relay, which isn’t there yet." : ways[w].what}</span>
        </button>
        {w === chosen && <Now of={a} />}
        {needs(w) && (open === w ? <Address way={w} now={w === chosen ? a[w] : null} onDone={() => { setOpen(undefined); setSaid(typed[w].done); back(w) }} onClose={() => { setOpen(undefined); back(w) }} />
          : w === chosen && a[w] && <p className="small">{a[w]} <button type="button" className="text-button" onClick={() => choose(w)}>Change the address</button></p>)}
      </li> })}
    </ul>
    <p className="problem" role="alert">{problem}</p>
    <Said>{said}</Said>
  </section>
}

function Address({ way, now, onDone, onClose }: { way: keyof typeof typed; now: string | null; onDone: () => void; onClose: () => void }) {
  const [at, setAt] = useState(now ?? ""), input = useRef<HTMLInputElement>(null), { label, placeholder } = typed[way], { busy, problem, send } = useSend(() => change({ way, [way]: at.trim() }), onDone)
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (at.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label={label} ref={input} value={at} onChange={setAt} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={placeholder} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Saving" : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>Cancel</button>}>Use it</Submit>
  </form>
}
