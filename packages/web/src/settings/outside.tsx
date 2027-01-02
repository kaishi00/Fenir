// What bots can wait for outside of Fenir: who tells of it, what has to be entered there, what is waited for now and what came.
import { object, parseSource, type Arrival, type EventSource, type Outside } from "@fenir/protocol"
import { useId, useRef, useState, type ReactNode } from "react"
import { Code } from "../chats/rich/code.tsx"
import { askMine, Over } from "../chats/state.ts"
import { dayOf, momentIn, timeOf, zoneHere } from "../chats/when.ts"
import { Titled } from "../chats/why.tsx"
import { Field, Submit } from "../gate/fields.tsx"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import type { Me } from "../me.ts"
import { useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer, Refused } from "../server.ts"
import { rich, say } from "../words.ts"
import { unfolds, unknown } from "./adder.tsx"
import { put, refresh, useList } from "./lists.ts"
import { Choice, Said } from "./settings.tsx"

/** A name, which stays as it is in every language. */
const github = "GitHub"
const put1 = (s: EventSource) => put("events", (all) => ({ ...all, sources: all.sources.some((x) => x.id === s.id) ? all.sources.map((x) => (x.id === s.id ? s : x)) : [...all.sources, s] }))
const sourceIn = (x: unknown) => parseSource(object(x, "answer").source)
/** Whether something on the internet could get to this address. Nobody can tell for sure from here, but this rules out those that it can't. */
export function isOutside(at: string): boolean {
  const u = URL.parse(at), host = u?.hostname ?? ""
  return u?.protocol === "https:" && host.includes(".") && !/^[\d.]+$/.test(host) && !/\.(local|lan|home|internal|arpa|ts\.net|localhost)$/.test(host)
}
const when = (at: number) => say("{day} at {time}", { day: dayOf(at, true), time: timeOf(at) })

/** Asks the server for one thing at a time, and says what went wrong. */
function useActs() {
  const [busy, setBusy] = useState<string>(), [problem, setProblem] = useState("")
  async function act(what: string, f: () => Promise<void>): Promise<void> {
    if (busy) return
    setBusy(what)
    setProblem("")
    try { await f() } catch (e) {
      if (e instanceof Over) return
      if (e instanceof NoAnswer) refresh("events") // it may have been done
      setProblem(unknown(e as Error))
    }
    setBusy(undefined)
  }
  return { busy, problem, act }
}
/** What is gone already counts as taken away. */
const without = (path: string) => askMine("DELETE", path).catch((e) => { if (!(e instanceof Refused && e.status === 404)) throw e })

export function OutsidePage({ me }: { me: Me }) {
  const all = useList("events"), rows = useRef<HTMLUListElement>(null), opener = useRef<HTMLButtonElement>(null), [adds, setAdds] = useState(false), [open, setOpen] = useState<string>(), [said, setSaid] = useState("")
  useGlide(rows)
  const back = () => requestAnimationFrame(() => opener.current?.focus())
  return <section className="part">
    <p className="muted">{say("A bot can wait for something that happens elsewhere, such as the checks of a pull request, and goes on once it has. Until then it uses no tokens.")}</p>
    {all ? all.sources.length > 0 && <ul className="lines" ref={rows}>{all.sources.map((s) => <One key={s.id} of={s} owner={me.role === "owner"} open={open === s.id} onOpen={(on) => { setSaid(""); setOpen(on ? s.id : undefined) }} onGone={() => { setSaid(say("{name} is removed.", { name: s.name })); back() }} />)}</ul> : <p className="muted" role="status">{say("Loading what your bots can wait for")}</p>}
    {adds ? <Add owner={me.role === "owner"} taken={all?.sources.some((s) => s.kind === "github") ?? false} onClose={(s) => { setAdds(false); if (s) { setSaid(say("{name} is added.", { name: s.name })); if (!s.asks) return setOpen(s.id) } back() }} />
      : <div><button type="button" className="button first" ref={opener} onClick={() => { setAdds(true); setSaid("") }}><Icon name="plus" size={16} />{say("Connect something")}</button></div>}
    <Said>{said}</Said>
    {all && all.waits.length > 0 && <Waits all={all.waits} />}
    {all && all.events.length > 0 && <Came all={all} />}
  </section>
}

const howsOf = () => [["told", say("GitHub tells Fenir")], ["asks", say("Fenir asks GitHub")]] as const
/** What each of the two needs, and whose rights it uses. */
const How = ({ asks, owner }: { asks: boolean; owner: boolean }) => <p className="small muted">{!asks ? say("At once, but GitHub has to reach your Fenir from the internet.")
  : owner ? say("About once a minute, only while a bot waits. Works at home too. Fenir uses the GitHub account that is signed in on its computer, so your bots can wait for anything which that account can see.")
  : say("About once a minute, only while a bot waits. Works at home too, for public repositories.")}</p>

/** The ID is made once, so that asking again after no answer adds no second one. */
function Add({ owner, taken, onClose }: { owner: boolean; taken: boolean; onClose: (s?: EventSource) => void }) {
  const away = useList("away"), reached = [away?.address, location.origin].some((a) => a && isOutside(a))
  const [kind, setKind] = useState<EventSource["kind"]>(taken ? "other" : "github"), [how, setHow] = useState<"told" | "asks">(), [signed, setSigned] = useState(false), [name, setName] = useState(""), [id] = useState(newId), first = useRef<HTMLInputElement>(null), { busy, problem, act } = useActs()
  const asks = kind === "github" && (how ?? (reached ? "told" : "asks")) === "asks", called = name.trim() || (kind === "github" ? github : "")
  return <form className="unfolds" ref={unfolds} onSubmit={(e) => { e.preventDefault(); if (!called) return first.current?.focus(); void act("add", async () => { const s = sourceIn(await askMine("POST", "/v1/events/sources", { id, name: called, kind, signed: signed || kind === "github", asks })); put1(s); onClose(s) }) }}>
    <h2>{say("Connect something")}</h2>
    <Choice label={say("What it is")} all={[["github", github], ["other", say("Another service")]] as const} chosen={kind} onChoose={setKind} />
    {kind === "github" ? <div className="field"><Choice label={say("How Fenir hears of it")} all={howsOf()} chosen={asks ? "asks" : "told"} onChoose={setHow} /><How asks={asks} owner={owner} /></div>
      : <p className="small muted">{say("Anything that can send a web request, such as a shop, a form or Home Assistant.")}</p>}
    <Field label={say("Name, as you call it to your bots")} ref={first} value={name} onChange={setName} maxLength={60} placeholder={kind === "github" ? github : say("Shop", "an example of a service")} autoComplete="off" />
    {kind === "other" && <Signed on={signed} onChange={setSigned} />}
    <p className="problem" role="alert">{problem}</p>
    <Submit busy={busy && say("Adding it")} beside={!busy && <button type="button" className="text-button" onClick={() => onClose()}>{say("Cancel", "a button that closes a form")}</button>}>{say("Add it")}</Submit>
  </form>
}
function Signed({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const id = useId()
  return <div className="turn"><div><b id={id}>{say("It signs what it sends")}</b><p className="small muted" id={`${id}more`}>{say("Then only what is signed with a secret counts. Otherwise anybody who knows the address can wake your bots.")}</p></div>
    <button type="button" className="switch" role="switch" aria-checked={on} aria-labelledby={id} aria-describedby={`${id}more`} onClick={() => onChange(!on)} /></div>
}

function One({ of: s, owner, open, onOpen, onGone }: { of: EventSource; owner: boolean; open: boolean; onOpen: (on: boolean) => void; onGone: () => void }) {
  const [sure, setSure] = useState(false), { busy, problem, act } = useActs(), git = s.kind === "github"
  const remove = () => void act("remove", async () => { await without(`/v1/events/sources/${s.id}`); put("events", (all) => ({ sources: all.sources.filter((x) => x.id !== s.id), waits: all.waits, events: all.events.filter((e) => e.source !== s.id) })); refresh("events"); onGone() })
  const choose = (how: "told" | "asks") => { if (s.asks !== (how === "asks")) void act("how", async () => put1(sourceIn(await askMine("PATCH", `/v1/events/sources/${s.id}`, { asks: how === "asks" })))) }
  return <li data-glide={s.id}><div><b>{s.name}</b>
    <p className="small muted" role="status">{s.last !== null ? say("Last heard from: {when}", { when: when(s.last) }) : s.asks ? say("Fenir asks GitHub while a bot waits") : say("Nothing has come yet")}</p></div>
    <button type="button" className="button" aria-expanded={open} aria-label={say("Set up {name}", { name: s.name })} onClick={() => { setSure(false); onOpen(!open) }}>{say("Set up")}</button>
    {open && <div className="link unfolds" ref={unfolds}>
      {git && <div className="field"><Choice label={say("How Fenir hears of it")} all={howsOf()} chosen={s.asks ? "asks" : "told"} onChoose={choose} /><How asks={s.asks} owner={owner} /></div>}
      {!s.asks && <Enter of={s} />}
      {sure ? <div className="field"><p>{say("Nothing from there reaches your bots any more. Whoever waits for it is told so and goes on.")}{!s.asks && ` ${say("What you entered there stays until you delete it.")}`}</p>
        <div className="buttons"><button type="button" className="button" ref={unfolds} aria-disabled={!!busy} onClick={remove}>{busy === "remove" ? say("Removing", "a button, while it works") : say("Remove {name}", { name: s.name })}</button><button type="button" className="text-button" onClick={() => setSure(false)}>{say("Keep it")}</button></div></div>
        : <div><button type="button" className="text-button" onClick={() => setSure(true)}>{say("Remove it from Fenir")}</button></div>}
    </div>}
    <p className="problem small" role="alert">{problem}</p>
  </li>
}

/** What the person enters at the service. */
function Enter({ of: s }: { of: EventSource }) {
  const away = useList("away"), ways = [away?.address, location.origin].filter((a) => !!a) as string[], at = ways.find(isOutside) ?? ways[0]!, git = s.kind === "github"
  if (!s.address) return <p className="muted" role="status">{say("Loading the address")}</p> // no copy of it is kept on this device
  return <>
    {!isOutside(at) && <p className="small broken">{git ? say("This Fenir has no address that GitHub can reach. At home, let Fenir ask GitHub instead.") : say("Only devices in your own network can reach this address.")}</p>}
    {git && <ol className="to-enter"><li><span>{rich("Open the repository on GitHub, then <b>Settings</b>, <b>Webhooks</b> and <b>Add webhook</b>.", { b })}</span></li><li><span>{rich("Enter the two below, and choose <b>application/json</b> as the content type.", { b })}</span></li>
      <li><span>{rich("Choose <b>Let me select individual events</b>, and there: Check suites, Issue comments, Pull request review comments, Pull request reviews, Pull requests, Statuses and Workflow runs.", { b })}</span></li></ol>}
    <div className="field"><Code kind={git ? say("Payload URL") : say("Address", "where a service sends something")} text={`${at.replace(/\/$/, "")}/v1/events/in/${s.address}`} open /></div>
    {s.signed && <div className="field"><Code kind={say("Secret", "what a service signs with")} text={s.secret} open />{!git && <p className="small muted">{say("It has to sign as GitHub does, in the header X-Hub-Signature-256.")}</p>}</div>}
    <p className="small muted">{say("Keep both to yourself. Once something has come from there, you see it here.")}</p>
  </>
}

function Waits({ all }: { all: Outside["waits"] }) {
  const { busy, problem, act } = useActs(), rows = useRef<HTMLUListElement>(null)
  useGlide(rows)
  const end = (id: string) => void act(id, async () => { await without(`/v1/events/waits/${id}`); put("events", (x) => ({ ...x, waits: x.waits.filter((w) => w.id !== id) })) })
  return <><h2>{say("Your bots wait for", "over a list of what they wait for")}</h2>
    <ul className="lines" ref={rows}>{all.map((w) => <li key={w.id} data-glide={w.id}><div><a {...linkTo({ id: "chat", chat: w.chat })}><b>{w.what}</b></a><p className="small muted">{say("Until {when} at most", { when: momentIn(w.until, zoneHere()) })}</p></div>
      <button type="button" className="text-button" aria-label={say("Go on without {what}", { what: w.what })} aria-disabled={!!busy} onClick={() => end(w.id)}>{say("Go on without")}</button></li>)}</ul>
    <p className="problem small" role="alert">{problem}</p></>
}

const b = (inside: ReactNode) => <b>{inside}</b>
const names = (e: Arrival): string => {
  const about = e.about?.replace(/@([0-9a-f]{7})[0-9a-f]+$/, "@$1") ?? ""
  switch (e.kind) {
    case "checks": return say("Checks of {about}", { about })
    case "review": return say("Review of {about}", { about })
    case "comment": return say("Comment on {about}", { about })
    case "closed": return say("{about} was merged or closed", { about })
    case "message": return say("A message", "from a service")
    default: return say("Something that bots can’t wait for")
  }
}
function Came({ all }: { all: Outside }) {
  const [open, setOpen] = useState(false), from = (id: string) => all.sources.find((s) => s.id === id)?.name
  return <><Titled name={say("What came lately")}>{say("The last 100 of the last 30 days. What was in them isn’t kept here, only in the chats that waited for it.")}</Titled>
    <ul className="lines">{all.events.slice(0, open ? undefined : 5).map((e, i) => <li key={`${e.at} ${i}`}><div>{names(e)}<p className="small muted">{[from(e.source), when(e.at), e.woke > 0 && say("{n, plural, one {woke # chat} other {woke # chats}}", { n: e.woke })].filter(Boolean).join(" · ")}</p></div></li>)}</ul>
    {all.events.length > 5 && <div><button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? say("Show less") : say("Show all {n}", { n: all.events.length })}</button></div>}</>
}
