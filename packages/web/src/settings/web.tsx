// How bots use the web. Everyone sees whether they may search it, who gets the words and how often theirs did.
// The owner sets it for everyone, and sees how often each person's bots searched, but never what for.
import { object, parseWeb, type Web } from "@fenir/protocol"
import { useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Titled, Why } from "../chats/why.tsx"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { ask } from "../server.ts"
import { say } from "../words.ts"
import { secret, unfolds, useSend } from "./adder.tsx"
import { get, put, refresh, useList } from "./lists.ts"
import { Allow, Line } from "./models.tsx"
import { Said } from "./settings.tsx"
import { number, say } from "../words.ts"

type Owner = NonNullable<Web["owner"]>
/** Only what differs is sent, and the server answers with all that counts now. */
async function change(body: Record<string, unknown>): Promise<void> {
  try { const now = parseWeb(object(await ask("PUT", "/v1/web", body), "answer")); put("web", () => now) } catch (e) { refresh("web"); throw e }
}
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n.toLocaleString("en-US")} times`)
const often = (n: { today: number; month: number }) => (n.month ? `${n.today ? `Searched ${times(n.today)} today` : "Not today"}, ${times(n.month)} in the last 30 days` : "Not in the last 30 days")
const who = (w: Web) => (w.service === "parallel" ? w.note : "The SearXNG that was set up here gets what a bot searches for, and passes it on to the search engines it is set to ask. They don’t get who asked.")
const always = "Whether this is on or not, a bot that may use the web can open a page whose address you give it. The site then sees where Fenir runs, as it sees a browser, but not who asked. Under each answer you see what was sent and read."

export function WebPage({ me }: { me: Me }) {
  const w = useList("web")
  if (!w) return <section className="part"><p className="muted" role="status">Loading how bots use the web</p></section>
  return <>
    <section className="part">
      {w.owner ? <Allow name="Bots may search the web" note={who(w)} on={w.on} path="/v1/web" trying="Trying one search first" onLost={() => refresh("web")} onDone={(on) => { put("web", (now) => ({ ...now, on })); refresh("web") }} />
        : <><p><b>{w.on ? "Your bots may search the web." : "Searching the web is turned off here."}</b>{!w.on && <span className="muted"> Whoever looks after this Fenir can turn it on.</span>}</p>{w.on && <p className="small muted">{who(w)}</p>}</>}
      <div className="with-why"><p className="small muted">{say("Also without searching, a bot that may use the web can open a page whose address you give it. That site sees where Fenir runs.")}</p><Why about={say("Opening pages")}>{always}</Why></div>
      {me.role !== "owner" && (w.on || w.month > 0) && <p className="small">{often(w)}{w.limit === null ? "" : `. At most ${times(w.limit)} a day`}</p>}
    </section>
    {w.owner && <><Services of={w} owner={w.owner} /><Limits of={w} owner={w.owner} /><Browsers owner={w.owner} /><Home owner={w.owner} /></>}
  </>
}

function Services({ of: w, owner: o }: { of: Web; owner: Owner }) {
  const rows = useRef<HTMLUListElement>(null), [open, setOpen] = useState<string>(), [said, setSaid] = useState("")
  useGlide(rows)
  const turn = (id: string) => (open === id ? setOpen(undefined) : (setOpen(id), setSaid("")))
  const done = (id: string, words: string) => { flushSync(() => { setOpen(undefined); setSaid(words) }); requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-glide="${id}"] > button`)?.focus()) }
  const line = (id: string, name: string, what: string, form: React.ReactNode) => <Line id={id} name={name} what={what} state="" why={undefined} open={open === id} onOpen={turn}>{form}</Line>
  const used = (is: boolean, what: string) => `${is ? "In use. " : ""}${what}`
  return <section className="part"><h2>What it is done with</h2>
    <ul className="lines" ref={rows}>
      {line("parallel", "Parallel", used(w.service === "parallel", o.key === null ? "Free, without an account." : `With your key${o.key ? `, ending ${o.key}` : ""}.`), <>
        {w.service !== "parallel" && <p className="small muted">{w.note}</p>}
        {w.service !== "parallel" && <Do body={{ service: "parallel" }} busy="Trying one search" onDone={() => done("parallel", "Bots search with Parallel now.")}>Search with Parallel</Do>}
        <KeyForm has={o.key !== null} onDone={() => done("parallel", "The key works.")} />
        {o.key !== null && <Do quiet body={{ key: null }} busy="Removing it" onDone={() => done("parallel", "The key is removed.")}>Remove the key</Do>}
      </>)}
      {line("searxng", "SearXNG", used(w.service === "searxng", o.searxng === null ? "A search engine that you run yourself. Not set up." : `At ${o.searxng}`), <>
        {o.searxng !== null && w.service !== "searxng" && <Do body={{ service: "searxng" }} busy="Trying one search" onDone={() => done("searxng", "Bots search with SearXNG now.")}>Search with SearXNG</Do>}
        <AddressForm label="Where it runs" now={o.searxng} body={(searxng) => ({ searxng, service: "searxng" })} onDone={() => done("searxng", "SearXNG works. Bots search with it now.")}>Try it and use it</AddressForm>
        {w.service === "searxng" && <p className="small muted">If you remove it, bots search with Parallel. {w.note}</p>}
        {o.searxng !== null && <Do quiet body={{ searxng: null, ...(w.service === "searxng" ? { service: "parallel" } : {}) }} busy="Removing it" onDone={() => done("searxng", w.service === "searxng" ? "SearXNG is removed. Bots search with Parallel now." : "SearXNG is removed.")}>{w.service === "searxng" ? "Remove it, and search with Parallel" : "Remove it"}</Do>}
      </>)}
      {line("firecrawl", "Firecrawl", o.firecrawl === null ? "Reads pages that show nothing without a browser, and gets their addresses for that. You run it yourself. Not set up." : `Reads pages that show nothing without a browser, and gets their addresses for that, at ${o.firecrawl}`, <>
        <Firecrawl now={o.firecrawl} onDone={() => done("firecrawl", "Firecrawl works.")} />
        {o.firecrawl !== null && <Do quiet body={{ firecrawl: null }} busy="Removing it" onDone={() => done("firecrawl", "Firecrawl is removed.")}>Remove it</Do>}
      </>)}
    </ul>
    <Said>{said}</Said>
  </section>
}

/** One press that changes something. */
function Do({ body, go = () => change(body ?? {}), busy: doing, quiet = false, label, onDone, children }: { body?: Record<string, unknown>; /** In place of `body`. */ go?: () => Promise<void>; busy: string; quiet?: boolean; label?: string; onDone: () => void; children: string }) {
  const { busy, problem, send } = useSend(go, onDone)
  return <div className="buttons"><button type="button" className={quiet ? "text-button" : "button"} aria-label={label} aria-disabled={busy} onClick={() => send()}>{busy ? doing : children}</button><p className="problem small" role="alert">{problem}</p></div>
}
function KeyForm({ has, onDone }: { has: boolean; onDone: () => void }) {
  const [key, setKey] = useState(""), input = useRef<HTMLInputElement>(null), { busy, problem, send } = useSend(() => change({ key: key.trim() }), onDone)
  return <form onSubmit={(e) => { if (key.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label={has ? "New key" : "Key, if the free search isn’t enough"} ref={input} value={key} onChange={setKey} {...secret} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Trying one search" : undefined}>Try this key</Submit>
  </form>
}
const typed = { type: "text", inputMode: "url", autoComplete: "off", autoCapitalize: "none", spellCheck: false, placeholder: "http://homeserver:8080" } as const
function AddressForm({ label, now, body, onDone, children }: { label: string; now: string | null; body: (address: string) => Record<string, unknown>; onDone: () => void; children: string }) {
  const [at, setAt] = useState(now ?? ""), input = useRef<HTMLInputElement>(null), { busy, problem, send } = useSend(() => change(body(at.trim())), onDone)
  return <form onSubmit={(e) => { if (at.trim()) send(e); else { e.preventDefault(); input.current?.focus() } }}>
    <Field label={label} ref={input} value={at} onChange={setAt} {...typed} />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Trying one search" : undefined}>{children}</Submit>
  </form>
}
/** It opens whatever a page leads to by itself, past Fenir's own check, so the owner has to say that it can't reach the home. */
function Firecrawl({ now, onDone }: { now: string | null; onDone: () => void }) {
  const [at, setAt] = useState(now ?? ""), [outside, setOutside] = useState(false), input = useRef<HTMLInputElement>(null), { busy, problem, setProblem, send } = useSend(() => change({ firecrawl: at.trim(), outside }), onDone)
  return <form onSubmit={(e) => { if (at.trim() && outside) return send(e); e.preventDefault(); if (!at.trim()) input.current?.focus(); else setProblem("Tick first that it can’t reach your home.") }}>
    <Field label="Where it runs" ref={input} value={at} onChange={setAt} {...typed} />
    <label className="tick"><input type="checkbox" checked={outside} onChange={(e) => { setOutside(e.target.checked); setProblem("") }} /><span>It runs where it can’t reach anything in my home. It follows wherever a page leads, and Fenir can’t stop it there.</span></label>
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Trying one page" : undefined}>Try it and use it</Submit>
  </form>
}

function Limits({ of: w, owner: o }: { of: Web; owner: Owner }) {
  const people = useList("people"), [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const done = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part"><h2>How often</h2>
    <p className="muted">{w.limit === null ? "There’s no limit." : `Each person’s bots may search ${times(w.limit)} a day.`} You see how often they did, not what for.</p>
    {people && <ul className="lines limits">{o.people.flatMap((n) => { const p = people.find((p) => p.id === n.person); return p ? [<li key={p.id}><span className="person" data-letter={[...p.name][0]} /><div><b>{p.name}</b><p className="small muted">{often(n)}</p></div></li>] : [] })}</ul>}
    {open ? <Limit now={w.limit} onDone={done} onClose={() => done("")} /> : <div><button type="button" className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>{w.limit === null ? "Set a limit" : "Change the limit"}</button></div>}
    <Said>{said}</Said>
  </section>
}
function Limit({ now, onDone, onClose }: { now: number | null; onDone: (words: string) => void; onClose: () => void }) {
  const [n, setN] = useState(now === null ? "" : String(now)), input = useRef<HTMLInputElement>(null), limit = /^\s*\d+\s*$/.test(n) && Number.isSafeInteger(Number(n)) ? Number(n) : undefined
  // One at a time, so that saving and taking away can't cross.
  const [taking, setTaking] = useState(false), to = useRef<number | null>(null), { busy, problem, setProblem, send } = useSend(() => change({ limit: to.current }), () => onDone(to.current === null ? "There’s no limit now." : "The limit is saved."))
  const go = (limit: number | null, e?: React.FormEvent) => { if (busy) return e?.preventDefault(); to.current = limit; setTaking(limit === null); send(e) }
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (limit) return go(limit, e); e.preventDefault(); setProblem("Type a whole number, from 1 on."); input.current?.focus() }}>
    <Field label="Searches a day for each person" ref={input} value={n} onChange={setN} inputMode="numeric" autoComplete="off" placeholder="50" />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? (taking ? "Taking it away" : "Saving") : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>Cancel</button>}>Save the limit</Submit>
    {now !== null && !busy && <div className="buttons"><button type="button" className="text-button" onClick={() => go(null)}>No limit</button></div>}
  </form>
}

/** How many browsers of bots run at once on Fenir's computer. */
function Browsers({ owner: { browsers: now } }: { owner: Owner }) {
  const [open, setOpen] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null)
  const done = (words: string) => { flushSync(() => { setOpen(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part"><h2>{say("Browsers at the same time")}</h2>
    <p className="muted">{now === "auto" ? say("Fenir runs as many of the bots’ browsers at once as fit well into its computer’s memory.") : now === null ? say("There’s no fixed number of browsers that run at once.") : say("Fenir runs {n, plural, one {# browser} other {# browsers}} at once.", { n: now })} {say("Each takes about {n} MB. A bot that has to wait for one goes on as soon as one is free. When the memory is almost used up, the next one waits whatever you choose here.", { n: number(350) })}</p>
    <p className="muted">{say("Your own bots’ browsers and those of everyone else are counted apart. Browsers in the Fenir app on someone’s own computer don’t count.")}</p>
    {open ? <AtOnce now={now} onDone={done} onClose={() => done("")} /> : <div><button type="button" className="button" ref={opener} onClick={() => { setOpen(true); setSaid("") }}>{say("Change how many run")}</button></div>}
    <Said>{said}</Said>
  </section>
}
function AtOnce({ now, onDone, onClose }: { now: Owner["browsers"]; onDone: (words: string) => void; onClose: () => void }) {
  const [n, setN] = useState(typeof now === "number" ? String(now) : ""), input = useRef<HTMLInputElement>(null), to = useRef<Owner["browsers"]>(now)
  const { busy, problem, setProblem, send } = useSend(() => change({ browsers: to.current }), () => onDone(say("How many browsers run at once is saved.")))
  const go = (browsers: Owner["browsers"], e?: React.FormEvent) => { if (busy) return e?.preventDefault(); to.current = browsers; send(e) }
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { const count = /^\s*\d+\s*$/.test(n) ? Number(n) : 0; if (count > 0 && Number.isSafeInteger(count)) return go(count, e); e.preventDefault(); setProblem(say("Type a whole number, from 1 on.")); input.current?.focus() }}>
    <Field label={say("Browsers that run at once")} ref={input} value={n} onChange={setN} inputMode="numeric" autoComplete="off" placeholder="4" />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? say("Saving", "a button, while it saves") : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>{say("Cancel", "a button that closes a form")}</button>}>{say("Save this number")}</Submit>
    {!busy && <div className="buttons">{now !== "auto" && <button type="button" className="text-button" onClick={() => go("auto")}>{say("Let Fenir decide")}</button>}{now !== null && <button type="button" className="text-button" onClick={() => go(null)}>{say("No fixed number")}</button>}</div>}
  </form>
}

/** The server takes the whole list, so it is made from what holds now, and refused if another device changed that meanwhile. */
const networks = async (f: (all: string[]) => string[]): Promise<void> => { const was = (await get("web")).owner?.home ?? []; await change({ home: f(was), was }) }
function Home({ owner: { home } }: { owner: Owner }) {
  const [adds, setAdds] = useState(false), [said, setSaid] = useState(""), opener = useRef<HTMLButtonElement>(null), more = useId()
  const done = (words: string) => { flushSync(() => { setAdds(false); setSaid(words) }); requestAnimationFrame(() => opener.current?.focus()) }
  return <section className="part"><Titled name={say("Your home stays closed")}>Fenir finds the networks it is on by itself. If there are others, such as one for guests or behind a VPN, add them here.</Titled>
    <p className="muted" id={more}>{say("No bot opens an address in your home, such as the router’s page. Add networks that Fenir isn’t on itself, such as one for guests.")}</p>
    {home.length > 0 && <ul className="lines">{home.map((n) => <li key={n}><div><b>{n}</b></div><Do quiet label={`Remove ${n}`} go={() => networks((all) => all.filter((x) => x !== n))} busy="Removing it" onDone={() => done(`${n} is removed.`)}>Remove</Do></li>)}</ul>}
    {adds ? <Network onDone={() => done("The network is added.")} onClose={() => done("")} /> : <div><button type="button" className="button" ref={opener} aria-describedby={more} onClick={() => { setAdds(true); setSaid("") }}><Icon name="plus" size={16} />Add a network</button></div>}
    <Said>{said}</Said>
  </section>
}
function Network({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [n, setN] = useState(""), input = useRef<HTMLInputElement>(null), { busy, problem, send } = useSend(() => networks((all) => [...all, n.trim()]), onDone)
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { if (n.trim()) return send(e); e.preventDefault(); input.current?.focus() }}>
    <Field label="The network’s addresses" ref={input} value={n} onChange={setN} {...typed} inputMode="text" placeholder="203.0.113.0/24" />
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy ? "Saving" : undefined} beside={!busy && <button type="button" className="text-button" onClick={onClose}>Cancel</button>}>Add it</Submit>
  </form>
}
