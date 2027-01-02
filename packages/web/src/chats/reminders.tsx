// Reminders and scheduled tasks: what a bot set or would like to, a reminder that came, and all that are still to come.
import { planAccounts, longestJob, longestReminder, object, parseSchedule, type Bot, type Check, type Choice, type Job, type Planned, type Reminded, type Repeat, type Schedule } from "@fenir/protocol"
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Icon } from "../icon.tsx"
import { newId } from "../ids.ts"
import { rise, useGlide } from "../motion.ts"
import { linkTo } from "../places.ts"
import { NoAnswer } from "../server.ts"
import { put, refresh, useList } from "../settings/lists.ts"
import { useStore } from "../store.ts"
import { say } from "../words.ts"
import { line } from "./connection.ts"
import { useBots } from "./lists.tsx"
import { ModelMenu } from "./model.tsx"
import { accountOf, app, askMine, modelFor, nameOf, Over, same } from "./state.ts"
import { Under } from "./under.tsx"
import { comingDay, momentIn, timeIn, timeOf, zoneHere, zoneName } from "./when.ts"

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], places = ["first", "second", "third", "fourth"], longest = 24 * 3_600_000
/** "2027-01-08T15:00" as a clock shows it, whatever the time zone. */
const read = (at: string) => momentIn(Date.parse(`${at}Z`), "UTC")
export const and = (all: string[]) => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`)
function often(r: Repeat): string {
  const one = r.days?.length === 5 && r.days.every((d, i) => d === i + 1) && r.every === 1 ? "Every weekday" : r.every === 1 ? `Every ${r.unit}` : r.unit === "minute" && r.every % 60 === 0 ? (r.every === 60 ? "Every hour" : `Every ${r.every / 60} hours`) : `Every ${r.every} ${r.unit}s`
  const on = r.nth !== undefined ? ` on the ${r.nth < 0 ? "last" : places[r.nth - 1]} ${weekdays[r.days![0]! - 1]}` : r.days && one !== "Every weekday" ? ` on ${and(r.days.map((d) => weekdays[d - 1]!))}` : ""
  return `${one}${on}${r.until ? `, until ${new Date(`${r.until}T12:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` : ""}`
}
const missed = (s: Pick<Planned, "missed" | "job">) => (s.job ? s.missed === "skip" ? say("If Fenir is off or still at the last one then, it’s left out.") : say("If Fenir is off or still at the last one then, it’s done once afterwards.") : s.missed === "skip" ? "If Fenir is off then, it’s left out." : "If Fenir is off then, it comes once when it’s back.")
type Set = Pick<Planned, "words" | "job">
const thing = (s: Set) => (s.job ? "scheduled task" : "reminder"), nameIt = (s: Set) => s.job?.title ?? s.words
const goes: Record<Job["to"], string> = { inbox: "What comes of it goes to Inbox.", chat: "What comes of it goes to the chat it was asked for in.", "bot-chat": "What comes of it goes to the Bot Chat.", history: "What comes of it stays with its schedule. You aren’t told." }
const hears: Record<Job["tell"], string> = { always: "", news: " You hear of it only when there is something to tell.", once: " You hear of it once there is something to tell. Then it ends." }
/** What a scheduled task does, where that goes and which model does it. A reminder's words say it all. */
export function Work({ of: s, bot: said, id }: { of: Set; /** What to call it while its bots aren't there yet. */ bot: string; id: string }) {
  const models = useStore(app, (a) => a.models), { job } = s, all = useBots(), bot = all.find((b) => b.id === id)?.name ?? said, repositories = useList("repositories"), actor = !job?.by ? bot : all.find((b) => b.id === job.by)?.name ?? say("a bot that is deleted"), web = all.find((b) => b.id === id && b.commands === "contained" && b.web) !== undefined
  if (!job) return null
  const from = job.model && models?.models.find((m) => same(m.ref, job.model))
  const { check } = job, named = (id: string) => (repositories ? repositories.find((r) => r.id === id)?.name ?? say("a repository that was removed") : "…"), where = job.repository && say("It works in {repository}, each time in a new copy.", { repository: named(job.repository) }), known = [...new Set(job.also?.map(named))], also = job.act && known.length > 0 && <p className="small muted">{say("What follows may also work in {repositories}.", { repositories: and(known) })}</p>
  if (check) return <><p className="small muted">First this runs, without a model:</p><pre className="found"><code>{check.command}</code></pre>
    <p className="small muted">{check.minutes !== null && `${say("{n, plural, one {After # minute it is stopped.} other {After # minutes it is stopped.}}", { n: check.minutes })} `}{check.sites.length ? `In its box it reaches ${and(check.sites)}. ` : ""}{web ? `${say("It can reach any public site, as long as {bot} may use the web.", { bot })} ` : ""}If it prints nothing and ends well, you hear nothing. {s.words ? `Otherwise ${bot} gets what it found and does this:` : "Otherwise you are told what it found, and no model is asked."}</p>
    {s.words && <p className="does-what">{s.words}</p>}
    {s.words && where && <p className="small muted">{where}</p>}
    <p className="small muted">{goes[job.to]}{job.act ? ` Then ${actor} acts on it: ${job.act}` : ""}{job.tell === "always" ? " You hear of it each time." : job.tell === "news" ? " You hear of the same thing only once." : " You hear of it once. Then it ends."}</p>
    {also}
    {job.model && s.words && <p className="small muted">{nameOf(models, job.model)} does it{from && `, from ${accountOf(from)}`}.</p>}</>
  return <>{s.words.length > 240 ? <details><summary>What it does</summary><p className="does-what">{s.words}</p></details> : <p className="does-what">{s.words}</p>}
    {where && <p className="small muted">{where}</p>}
    <p className="small muted">{goes[job.to]} {job.act ? `Then ${actor} acts on it: ${job.act}` : "Nothing else happens with it."}{hears[job.tell]}</p>
    {also}
    {job.model && <p className="small muted">{nameOf(models, job.model)} does it{from && `, from ${accountOf(from)}`}.</p>}</>
}
/** All that was saved: the day, the time and the time zone, how often, and what happens if Fenir is off. */
export const When = ({ of: s, zone, next }: { of: Omit<Planned, "zone">; zone: string; next?: number | null }) =>
  <p className="small muted">{next ? momentIn(next, zone) : read(s.at)}, {zoneName(zone)}. {s.repeat && `${often(s.repeat)}. `}{missed(s)}</p>

export const still = (s: Schedule) => s.state === "on" || s.state === "paused" || s.state === "proposed"
/** Puts it where it belongs on this device too, before the server's list comes again. */
function known(s: Schedule): Schedule {
  put("schedules", (all) => ({ ...all, schedules: [...all.schedules.filter((x) => x.id !== s.id), ...(still(s) || (s.state === "over" && s.now?.run?.checking) ? [s] : [])].sort((x, y) => (x.next ?? Infinity) - (y.next ?? Infinity)) }))
  return s
}
const schedule = async (method: "POST" | "PATCH", path: string, body?: unknown) => known(parseSchedule(object(await askMine(method, `/v1/schedules${path}`, body), "answer").schedule))
/** One thing at a time that needs the server. Nothing claims to be done before it is. */
function useDoing() {
  const [doing, setDoing] = useState<string>(), [problem, setProblem] = useState("")
  async function run(name: string, f: () => Promise<unknown>): Promise<boolean> {
    if (doing) return false
    setDoing(name)
    setProblem("")
    try { await f(); return true } catch (e) {
      if (!(e instanceof Over)) setProblem(e instanceof NoAnswer ? `${e.message} Try again when it’s back.` : (e as Error).message)
      return false
    } finally { setDoing(undefined) }
  }
  return { doing, problem, run }
}

const would = { change: ["change", "", "Change it", "Changing"], cancel: ["cancel", "", "Cancel it", "Canceling"], pause: ["pause", "", "Pause it", "Pausing"], resume: ["turn", " on again", "Turn it on", "Turning it on"] } as const
/** What a bot would like to do. Nothing of it counts before the person agrees. */
function Asks({ of: s, name, onSaid }: { of: Schedule; name: string; onSaid: (s: Schedule) => void }) {
  const { doing, problem, run } = useDoing(), w = s.wants, [verb, rest, yes, busy] = w ? would[w.what] : ["set", "", "Set it", "Setting"], does = `would ${verb} this ${thing(s)}${rest}`
  const reply = (answer: "done" | "declined") => void run(answer, async () => onSaid(await schedule("POST", `/${s.id}/answer`, { answer, version: s.version })))
  // A yes to work in repositories counts for those that the person saw by their names.
  const repositories = useList("repositories"), job = (w ? w.set : s)?.job, unseen = [...(job?.repository ? [job.repository] : []), ...(job?.also ?? [])].some((id) => !repositories?.some((r) => r.id === id))
  return <div className="suggested" role="group" aria-label={`${name} ${does}: ${nameIt(s)}`}>
    <p className="small muted">{name} {does}:</p>
    {w?.set ? <><div><span className="small muted">Now</span><p>{nameIt(s)}</p><Work of={s} bot={name} id={s.bot} /><When of={s} zone={s.zone} next={s.next} /></div><div><span className="small muted">Then</span><p><b>{nameIt(w.set)}</b></p><Work of={w.set} bot={name} id={s.bot} /><When of={w.set} zone={w.set.zone ?? s.zone} /></div></>
      : <div><p><b>{nameIt(s)}</b></p><Work of={s} bot={name} id={s.bot} /><When of={s} zone={s.zone} next={s.next} /></div>}
    <div className="buttons"><button type="button" className="button first" aria-disabled={!!doing || unseen} onClick={() => { if (!unseen) reply("done") }}>{doing === "done" ? busy : yes}</button>
      <button type="button" className="button" aria-disabled={!!doing} onClick={() => reply("declined")}>{doing === "declined" ? "Saying no" : "No"}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}

/** Under an answer: what the bot did with a reminder, as it is now. */
export function SetBy({ of: given, bot }: { of: Schedule; bot: Bot | undefined }) {
  // What was just answered shows at once, also before the message itself comes again.
  const [here, setHere] = useState<{ after: Schedule; now: Schedule }>(), s = here?.after === given ? here.now : given, { doing, problem, run } = useDoing(), end = useRef<HTMLDivElement>(null), name = bot?.name ?? "Fenir"
  const said = (x: Schedule) => { flushSync(() => setHere({ after: given, now: x })); requestAnimationFrame(() => { rise(end.current); if (document.activeElement === document.body) end.current?.querySelector("p")?.focus({ preventScroll: true }) }) }
  if (s.state === "proposed" || s.wants) return <Asks of={s} name={name} onSaid={said} />
  const what = s.job ? "Scheduled task" : "Reminder", title = { on: what, proposed: "", paused: `${what}, paused`, over: `${what}, over`, canceled: `${what} canceled`, declined: `${what} not set` }[s.state]
  return <div className="reminder" ref={end}>
    <p tabIndex={-1}><span className="small muted">{title}</span></p>
    <p>{s.state === "canceled" || s.state === "declined" ? <del className="muted">{nameIt(s)}</del> : <b>{nameIt(s)}</b>}</p>
    {still(s) && <Work of={s} bot={name} id={s.bot} />}
    {still(s) && <When of={s} zone={s.zone} next={s.next} />}
    {(still(s) || s.undo) && <div className="buttons">{s.undo && <button type="button" className="text-button" aria-label={`Undo: ${nameIt(s)}`} aria-disabled={!!doing} onClick={() => void run("undo", async () => said(await schedule("POST", `/${s.id}/undo`)))}>{doing ? "Undoing" : "Undo"}</button>}
      {still(s) && <a className="text-button" {...linkTo({ id: "soon" })}>See all that’s coming up</a>}</div>}
    <p className="problem small" role="alert">{problem}</p>
  </div>
}

/** A reminder that came. */
export function Came({ of: c, text, at }: { of: Reminded; text: string; at: number }) {
  const { doing, problem, run } = useDoing(), [here, setHere] = useState<"done" | number>(), end = useRef<HTMLParagraphElement>(null), id = c.schedule, done = c.done !== null || here === "done", late = !c.again && at - c.due > 120_000
  useLayoutEffect(() => { if (here !== undefined) { rise(end.current); if (document.activeElement === document.body) end.current?.focus({ preventScroll: true }) } }, [here])
  const off = (name: string, when: () => number) => <button type="button" className="button" aria-disabled={!!doing} onClick={() => { const to = when(); void run(name, () => schedule("POST", `/${id}/put-off`, { at: to })).then((ok) => { if (ok) setHere(to) }) }}>{doing === name ? "Putting it off" : name}</button>
  const minute = (t: number) => Math.ceil(t / 60_000) * 60_000
  return <article className="reply" aria-label={`Reminder: ${text}`}>
    <p className="reply-name"><b>Reminder</b><time className="small muted" dateTime={new Date(at).toISOString()}>{timeOf(at)}</time></p>
    <p className="came" data-done={done ? "" : undefined}>{text}</p>
    {late && <p className="small muted">It was meant for {momentIn(c.due, c.zone)}, {zoneName(c.zone)}, but Fenir was off.{c.more > 0 && ` ${c.more === 1 ? "One time" : `${c.more} times`} before it ${c.more === 1 ? "was" : "were"} left out.`}</p>}
    {done ? <p className="small muted" ref={end} tabIndex={-1}>Done</p> : typeof here === "number" ? <p className="small muted" ref={end} tabIndex={-1}>It comes again {comingDay(here, zoneHere()).replace(/^To/, "to")} at {timeOf(here)}.</p>
      : id !== null && <div className="buttons"><button type="button" className="button first" aria-disabled={!!doing} onClick={() => void run("done", () => schedule("POST", `/${id}/done`, { due: c.due })).then((ok) => { if (ok) setHere("done") })}>{doing === "done" ? "Saving" : "Done"}</button>
        {Date.now() - at < longest && <>{off("In 10 minutes", () => minute(Date.now() + 600_000))}{off("In an hour", () => minute(Date.now() + 3_600_000))}{off("Tomorrow", () => { const d = new Date(minute(Date.now())); return d.setDate(d.getDate() + 1) })}</>}</div>}
    <p className="problem small" role="alert">{problem}</p>
  </article>
}

/** By the day it comes, in the order it comes. */
function byDay(all: Schedule[]): [string, Schedule[]][] {
  const days = new Map<string, Schedule[]>()
  for (const s of all) if (s.next !== null) { const day = comingDay(s.next, s.zone); days.set(day, [...days.get(day) ?? [], s]) }
  return [...days]
}
/** On Home: the next few. */
export function Soon() {
  const all = useList("schedules")
  if (!all) return null
  const { schedules, zone } = all, next = schedules.filter((s) => s.next !== null).slice(0, 5), asks = schedules.filter((s) => s.state === "proposed" || s.wants).length
  return <section className="soon"><h2 className="label">Coming up</h2>
    {next.length ? <ul className="soon-days">{byDay(next).map(([day, all]) => <li key={day}><p className="small muted day-of">{day}</p><ul className="soon-times">{all.map((s) => <li key={s.id}><time className="muted" dateTime={new Date(s.next!).toISOString()}>{timeIn(s.next!, s.zone)}</time><span>{nameIt(s)}</span></li>)}</ul></li>)}</ul>
      : <p className="small muted">Nothing yet. Ask a bot to remind you of something, or to do something at a set time.</p>}
    {asks > 0 && <p className="small">{asks === 1 ? "One waits for your yes." : `${asks} wait for your yes.`}</p>}
    {zone.here && <p className="small">You seem to be somewhere else. Which time should count?</p>}
    <a className="text-button" {...linkTo({ id: "soon" })}>{schedules.length ? "See all" : "Add one"}</a>
  </section>
}

/** The page with all of them. */
export function ComingUp() {
  const all = useList("schedules"), told = useStore(line, (l) => l.told), bots = useBots(), [adds, setAdds] = useState<"reminder" | "task" | "check">(), [said, setSaid] = useState(""), adder = useRef<HTMLDivElement>(null), from = useRef(0), list = useRef<HTMLDivElement>(null)
  useGlide(list)
  const shut = () => { flushSync(() => setAdds(undefined)); requestAnimationFrame(() => adder.current?.querySelectorAll("button")[from.current]?.focus()) }, add = (what: "reminder" | "task" | "check") => { from.current = ["reminder", "task", "check"].indexOf(what); setSaid(""); setAdds(what) }
  if (!all) return <p className="muted" role="status">{told ? "This hasn’t been loaded on this device yet. It comes when the connection is back." : "Loading"}</p>
  const { schedules, zone } = all, asks = schedules.filter((s) => s.state === "proposed" || s.wants), going = schedules.filter((s) => s.state === "over"), others = schedules.filter((s) => s.next === null && !asks.includes(s) && !going.includes(s)), runs = bots.filter((b) => all.checks.includes(b.id)), nameOf = (s: Schedule) => bots.find((b) => b.id === s.bot)?.name ?? "Fenir"
  const row = (s: Schedule) => <One key={s.id} of={s} own={zone.own} name={nameOf(s)} many={bots.length > 1} onSaid={setSaid} />
  return <div className="coming" ref={list}>
    <p className="muted">Fenir reminds you at the time you set, or has a bot do something then. Ask a bot, or add one here.</p>
    {zone.here && zone.own && <Moved own={zone.own} here={zone.here} />}
    <div>{adds ? <Form work={adds !== "reminder"} looks={adds === "check"} bots={adds === "check" ? runs : bots} own={zone.own} onClose={shut} onSaved={(s) => { setSaid(`Set: ${nameIt(s)}`); shut() }} /> : <div className="buttons" ref={adder}><button type="button" className="button first" onClick={() => add("reminder")}><Icon name="plus" size={16} />Add a reminder</button><button type="button" className="button" onClick={() => add("task")}><Icon name="plus" size={16} />Add a scheduled task</button>{runs.length > 0 && <button type="button" className="button" onClick={() => add("check")}><Icon name="plus" size={16} />Add a check</button>}</div>}</div>
    <p className="small muted copied" role="status">{said}</p>
    {asks.length > 0 && <section data-glide="asks"><h2 className="label">Waiting for your yes</h2><ul>{asks.map((s) => <li key={s.id}><Asks of={s} name={nameOf(s)} onSaid={(x) => setSaid(x.state === "declined" ? "Not set." : "Saved.")} /></li>)}</ul></section>}
    {going.length > 0 && <section data-glide="going"><h2 className="label">{say("Still running")}</h2><ul>{going.map(row)}</ul></section>}
    {byDay(schedules.filter((s) => !asks.includes(s))).map(([day, some]) => <section key={day} data-glide={day}><h2 className="label">{day}</h2><ul>{some.map(row)}</ul></section>)}
    {others.length > 0 && <section data-glide="paused"><h2 className="label">Paused</h2><ul>{others.map(row)}</ul></section>}
    {!schedules.length && !adds && <p className="muted">Nothing is coming up.</p>}
    {zone.own && <Own zone={zone.own} />}
    {schedules.some((s) => s.job) && <Fails now={all.fails} />}
  </div>
}

/** `alone`: on its own page, with what came of it below. */
export function One({ of: s, own, name, many, alone = false, onSaid }: { of: Schedule; own: string | null; name: string; many: boolean; alone?: boolean; onSaid: (what: string) => void }) {
  const { doing, problem, run } = useDoing(), [how, setHow] = useState<"writes" | "cancels">(), row = useRef<HTMLLIElement>(null)
  const back = () => { flushSync(() => setHow(undefined)); requestAnimationFrame(() => row.current?.querySelector("button")?.focus()) }
  const turn = (what: "pause" | "resume" | "cancel", done: string) => void run(what, () => schedule("POST", `/${s.id}/turn`, { what, version: s.version })).then((ok) => { if (ok) onSaid(`${done}: ${nameIt(s)}`); else refresh("schedules") })
  const now = () => void run("try", () => schedule("POST", `/${s.id}/turn`, { what: "try", version: s.version })).then((ok) => { if (ok) onSaid(`Started: ${nameIt(s)}`); else refresh("schedules") })
  const button = (what: string, on: () => void) => <button type="button" className="text-button" aria-label={`${what}: ${nameIt(s)}`} aria-disabled={!!doing} onClick={on}>{what}</button>
  // Its button goes with the run, and the focus stays in the same row.
  const stop = () => void run("stop", () => schedule("POST", `/${s.id}/turn`, { what: "stop", due: s.now!.due })).then((ok) => { if (ok) { onSaid(say("Stopping: {name}", { name: nameIt(s) })); requestAnimationFrame(() => { if (document.activeElement === document.body) row.current?.querySelector("button")?.focus() }) } else refresh("schedules") })
  const stops = s.now && !s.now.run?.checking?.stopping && button(doing === "stop" ? say("Stopping", "what the button that ends a run says meanwhile") : say("Stop this run"), stop)
  if (how === "writes") return <li ref={row}><Form of={s} bots={[]} own={own} onClose={back} onSaved={() => { onSaid(`Changed: ${nameIt(s)}`); back() }} /></li>
  return <li className="reminder" ref={row} data-glide={s.id}>
    <p><b>{nameIt(s)}</b></p>
    <Work of={s} bot={name} id={s.bot} />
    <When of={s} zone={s.zone} next={s.next} />
    {s.now && <p className="small" data-glide="now"><Under of={s.now} zone={s.zone} /></p>}
    {many && <p className="small muted">{s.job ? `${name} does it` : `From ${name}`}</p>}
    {!still(s) ? <>{!(s.now && s.state === "over") && <p className="small muted">{s.state === "canceled" ? "It was canceled." : s.state === "declined" ? "It wasn’t set." : "It is over."}</p>}{stops && <div className="buttons">{stops}</div>}</> : how === "cancels" ? <div className="buttons"><button type="button" className="button first" ref={(e) => { e?.focus() }} aria-label={`Cancel this ${thing(s)}: ${nameIt(s)}`} aria-disabled={!!doing} onClick={() => turn("cancel", "Canceled")}>{doing ? "Canceling" : `Cancel this ${thing(s)}`}</button><button type="button" className="button" onClick={back}>Keep it</button></div>
      : <div className="buttons">{button("Change", () => setHow("writes"))}{s.state === "paused" ? button(doing === "resume" ? "Turning it on" : "Turn on again", () => turn("resume", "On again")) : s.repeat && button(doing === "pause" ? "Pausing" : "Pause", () => turn("pause", "Paused"))}{stops || s.job && !s.now && button(doing === "try" ? "Starting" : "Try now", now)}{button("Cancel", () => setHow("cancels"))}{!alone && s.job && s.last && <a className="text-button" aria-label={`What came of it: ${nameIt(s)}`} {...linkTo({ id: "soon", schedule: s.id })}>What came of it</a>}</div>}
    <p className="problem small" role="alert">{problem}</p>
  </li>
}

/** For what is worth a look during the day. */
const duringDay: { id: string; name: string; repeat: Repeat | null }[] = [1, 5, 15, 60, 240].map((n) => ({ id: `${n}`, name: often({ unit: "minute", every: n }), repeat: { unit: "minute", every: n } }))
const repeats: { id: string; name: string; repeat: Repeat | null }[] = [
  { id: "none", name: "Once", repeat: null }, { id: "day", name: "Every day", repeat: { unit: "day", every: 1 } }, { id: "weekdays", name: "Every weekday", repeat: { unit: "week", every: 1, days: [1, 2, 3, 4, 5] } }, { id: "week", name: "Every week", repeat: { unit: "week", every: 1 } },
  { id: "weeks", name: "Every 2 weeks", repeat: { unit: "week", every: 2 } }, { id: "month", name: "Every month", repeat: { unit: "month", every: 1 } }, { id: "year", name: "Every year", repeat: { unit: "year", every: 1 } },
]
const Field = ({ name, children }: { name: string; children: (id: string) => ReactNode }) => { const id = useId(); return <div className="field"><label htmlFor={id}>{name}</label>{children(id)}</div> }
/** A clock here in an hour, on the hour. */
const soon = () => { const at = new Date(Date.now() + 3_600_000), d = new Date(at.getTime() - at.getTimezoneOffset() * 60_000); return `${d.toISOString().slice(0, 13)}:00` }
const planOf: Record<string, string | undefined> = { claude: "Claude", chatgpt: "ChatGPT", [planAccounts.grok]: "Grok" }
/** To set one, or to change one. */
function Form({ of: s, work = !!s?.job, looks = !!s?.job?.check, bots, own, onClose, onSaved }: { of?: Schedule; work?: boolean; /** A command runs first. */ looks?: boolean; bots: Bot[]; own: string | null; onClose: () => void; onSaved: (s: Schedule) => void }) {
  const usual = work ? [repeats[0]!, ...duringDay, ...repeats.slice(1)] : repeats, same = usual.find((r) => JSON.stringify(r.repeat) === JSON.stringify(s?.repeat ?? null)), choices = same ? usual : [...usual, { id: "kept", name: often(s!.repeat!), repeat: s!.repeat }]
  const [words, setWords] = useState(s?.words ?? ""), [at, setAt] = useState(s?.at ?? soon), [how, setHow] = useState(looks && !s ? "day" : same?.id ?? "kept"), [off, setOff] = useState<Planned["missed"]>(s?.missed ?? "once"), [picked, setBot] = useState<string>(), bot = picked ?? bots[0]?.id // they can come after the form is open
  const { doing, problem, run } = useDoing(), [lacks, setLacks] = useState(""), box = useRef<HTMLFormElement>(null), first = useRef<HTMLTextAreaElement & HTMLInputElement>(null), made = useRef(newId()), repeat = choices.find((r) => r.id === how)!.repeat
  const [title, setTitle] = useState(s?.job?.title ?? ""), [to, setTo] = useState<Job["to"]>(s?.job?.to ?? "inbox"), [tell, setTell] = useState<Job["tell"]>(s?.job?.tell ?? (looks ? "news" : "always")), [acts, setActs] = useState(!!s?.job?.act), [act, setAct] = useState(s?.job?.act ?? ""), [by, setBy] = useState(s?.job?.by), [repository, setRepository] = useState(s?.job?.repository ?? ""), [also, setAlso] = useState(s?.job?.also ?? []), repositories = useList("repositories"), coders = useList("schedules")?.checks ?? [], [model, setModel] = useState<Choice | null>(s?.job?.model ?? null), [modelProblem, setModelProblem] = useState("")
  const [command, setCommand] = useState(s?.job?.check?.command ?? ""), [sites, setSites] = useState(s?.job?.check?.sites.join(", ") ?? ""), [minutes, setMinutes] = useState(`${s?.job?.check?.minutes ?? ""}`), [asks, setAsks] = useState(!!s?.words)
  const check: Check | undefined = looks ? { command: command.trim(), sites: sites.split(/[\s,]+/).filter(Boolean), minutes: minutes.trim() ? Number(minutes) : null } : undefined
  // Only a bot that may run commands can work in one.
  const codes = work && (!looks || asks) && (repository !== "" || (!!repositories?.length && coders.includes(s?.bot ?? bot ?? ""))), worksIn = codes ? repository : ""
  // What a check only tells has no bot in it that could act, unless one was asked to.
  const mayAct = !looks || asks || !!s?.job?.act, acting = acts && mayAct, all = useBots(), does = all.find((b) => b.id === (s?.bot ?? bot)), doer = does?.name ?? "Fenir", other = !by || by === does?.id ? undefined : all.find((b) => b.id === by) ?? { id: by, name: say("a bot that is deleted") }, actor = other?.name ?? doer, models = useStore(app, (a) => a.models?.models), elsewhere = acting && coders.includes(s?.bot ?? bot ?? "") ? repositories?.filter((r) => r.id !== worksIn) ?? [] : [], job: (Omit<Job, "by" | "repository"> & { by?: string | null; repository?: string | null }) | null = work ? { title: title.trim(), to, act: acting ? act.trim() : null, ...(acting && other ? { by: other.id } : s?.job?.by ? { by: null } : {}), tell: repeat ? tell : "always", model, ...(worksIn ? { repository: worksIn } : s?.job?.repository ? { repository: null } : {}), ...(acting && (also.length || s?.job?.also) ? { also: also.filter((r) => r !== worksIn) } : {}), ...(check ? { check } : {}) } : null
  // Without a model of its own it goes with the one for its bot's tasks, as long as that one can be used, or else with its bot's.
  const tasked = does?.taskModel, its = useStore(app, (a) => modelFor(a, does && a.data.chats[does.chat], does)), plan = planOf[(model ?? (tasked && models?.some((m) => m.ref.account === tasked.account && m.ref.model === tasked.model) ? tasked : its))?.account ?? ""]
  // What happens once is meant for where the person is now. What repeats goes by their own time zone.
  const zone = s?.zone ?? (repeat ? own ?? zoneHere() : zoneHere())
  useLayoutEffect(() => { rise(box.current); first.current?.focus() }, [])
  function save(e?: FormEvent) {
    e?.preventDefault()
    if (work && !title.trim()) { setLacks("Give it a name."); first.current?.focus(); return }
    if (work && acting && !act.trim()) { setLacks(`Write what ${actor} should do with it.`); return }
    if (check && !check.command) { setLacks("Write which command to run."); return }
    if (check && check.minutes !== null && !(Number.isSafeInteger(check.minutes * 60_000) && Number.isInteger(check.minutes) && check.minutes >= 1)) { setLacks(say("Write a whole number of minutes, or leave it empty.")); return }
    if (check && asks && !words.trim()) { setLacks(`Write what ${doer} should do then.`); return }
    if (work && !check && !words.trim()) { setLacks("Write what it should do."); return }
    if (!check && !words.trim()) { setLacks("Write what it is about."); first.current?.focus(); return }
    if (!at) { setLacks("Choose a day and a time."); return }
    if (!s && !bot) { setLacks(say("Your bots are still loading. Try again in a moment.")); return }
    setLacks("")
    const what = check && !asks ? "" : words
    void run("save", async () => {
      if (s) return onSaved(await schedule("PATCH", `/${s.id}`, { words: what, at, repeat, missed: off, version: s.version, ...(job ? { job } : {}) }))
      if (repeat && !own) await askMine("PUT", "/v1/zone", { zone })
      onSaved(await schedule("POST", "", { id: made.current, bot, words: what, at, zone: repeat ? null : zone, repeat, missed: off, ...(job ? { job } : {}) }))
    })
  }
  return <form className="fact reminds" noValidate ref={box} onSubmit={save} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onClose() } }}>
    {work ? <><Field name="Name">{(id) => <input id={id} ref={first} className="input" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
      {looks ? <><Field name="Command to run">{(id) => <textarea id={id} className="input command" rows={3} maxLength={longestJob} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={command} onChange={(e) => setCommand(e.target.value)} />}</Field>
        <p className="small muted">It runs without a model. If it prints nothing and ends well, all is well and you hear nothing.</p>
        {does?.commands === "contained" && <Field name="Sites it may reach">{(id) => <input id={id} className="input" placeholder="example.org, example.com" autoCapitalize="off" autoCorrect="off" value={sites} onChange={(e) => setSites(e.target.value)} />}</Field>}
        {does?.commands === "contained" && does.web && <p className="small muted">{say("It can reach any public site, as long as {bot} may use the web.", { bot: doer })}</p>}
        <label className="tick"><input type="checkbox" checked={asks} onChange={(e) => setAsks(e.target.checked)} /><span>Let {doer} look into what it finds</span></label>
        {asks ? <Field name={`What ${doer} should do then`}>{(id) => <textarea id={id} className="input" rows={3} maxLength={longestJob} value={words} onChange={(e) => setWords(e.target.value)} />}</Field> : <p className="small muted">You are only told what it found. No model is asked.</p>}</>
      : <Field name="What it should do">{(id) => <textarea id={id} className="input" rows={3} maxLength={longestJob} value={words} onChange={(e) => setWords(e.target.value)} />}</Field>}</>
      : <Field name="What to remind you of">{(id) => <textarea id={id} ref={first} className="input" rows={1} maxLength={longestReminder} value={words} onChange={(e) => setWords(e.target.value.replace(/\n/g, " "))} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); save() } }} />}</Field>}
    {codes && <><Field name={say("Works in")}>{(id) => <select id={id} className="input" value={repository} onChange={(e) => setRepository(e.target.value)}><option value="">{say("No repository")}</option>{repositories?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}{repository && !repositories?.some((r) => r.id === repository) && <option value={repository}>{repositories ? say("One that was removed") : say("Loading", "a repository whose name is still to come")}</option>}</select>}</Field>
      {worksIn && <p className="small muted">{say("Each time it begins with the newest code, in a copy of its own.")}</p>}</>}
    <div className="pair">
      <Field name={repeat ? "First time" : "When"}>{(id) => <input id={id} className="input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value.slice(0, 16))} />}</Field>
      <Field name="How often">{(id) => <select id={id} className="input" value={how} onChange={(e) => { setHow(e.target.value); if (duringDay.some((r) => r.id === e.target.value)) setOff("skip") }}>{choices.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</Field>
      <Field name={work ? say("If Fenir is off or still at the last one") : "If Fenir is off then"}>{(id) => <select id={id} className="input" value={off} onChange={(e) => setOff(e.target.value as Planned["missed"])}><option value="once">{work ? say("Do it once afterwards") : "Remind me once it’s back"}</option><option value="skip">Leave it out</option></select>}</Field>
      {bots.length > 1 && <Field name={work ? "Who does it" : "In the Bot Chat with"}>{(id) => <select id={id} className="input" value={bot} onChange={(e) => setBot(e.target.value)}>{bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
      {work && <Field name="What comes of it goes to">{(id) => <select id={id} className="input" value={to} onChange={(e) => setTo(e.target.value as Job["to"])}><option value="inbox">Inbox</option><option value="bot-chat">The Bot Chat</option>{s?.job?.to === "chat" && <option value="chat">The chat it was asked for in</option>}<option value="history">Only its schedule, without telling me</option></select>}</Field>}
      {work && repeat && <Field name="You hear of it">{(id) => <select id={id} className="input" value={tell} onChange={(e) => setTell(e.target.value as Job["tell"])}><option value="always">{looks ? "Each time it finds something" : "Each time"}</option><option value="news">{looks ? "Only when that is something new" : "Only when there is something to tell"}</option><option value="once">Once there is something to tell, then it ends</option></select>}</Field>}
      {looks && <Field name={say("Stop it after so many minutes")}>{(id) => <input id={id} className="input" inputMode="numeric" placeholder={say("Never, it takes as long as it needs", "after how many minutes a check is stopped")} value={minutes} onChange={(e) => setMinutes(e.target.value)} />}</Field>}
    </div>
    {work && (!looks || asks) && <div className="field"><span className="as-label">Model</span><div className="all-models"><ModelMenu bot={undefined} chat={undefined} picked={model} otherwise={`The one ${doer} uses`} goes="for this scheduled task" side="left" onPick={(c) => { setModelProblem(""); if (c) setModel({ account: c.account, model: c.model }) }} onProblem={setModelProblem} /></div>
        {plan && <p className="small muted">{say("Each time uses some of what your {plan} plan allows.", { plan })}</p>}
        {model && <div><button type="button" className="text-button" onClick={(e) => { const field = e.currentTarget.closest(".field"); setModel(null); field?.querySelector<HTMLElement>(".all-models button")?.focus() }}>Use the one {doer} uses</button></div>}</div>}
    {work && mayAct && <><label className="tick"><input type="checkbox" checked={acts} onChange={(e) => setActs(e.target.checked)} /><span>Let {actor} act on what comes of it</span></label>
      {acts && (all.length > 1 || other) && <Field name={say("Who acts on it")}>{(id) => <select id={id} className="input" value={other?.id ?? does?.id} onChange={(e) => setBy(e.target.value)}>{all.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}{other && !all.some((b) => b.id === other.id) && <option value={other.id}>{other.name}</option>}</select>}</Field>}
      {acts && other && <p className="small muted">{say("It does that in its own Bot Chat, and may do only what both bots may.")}</p>}
      {acts ? <Field name={`What ${actor} should do with it`}>{(id) => <textarea id={id} className="input" rows={2} maxLength={longestReminder} value={act} onChange={(e) => setAct(e.target.value)} />}</Field> : <p className="small muted">You only get to read it. Nothing is done with it, and no further model is asked.</p>}
      {elsewhere.length > 0 && <div className="field" role="group" aria-label={say("What follows may also work in")}><span className="as-label">{say("What follows may also work in")}</span>{elsewhere.map((r) => <label className="tick" key={r.id}><input type="checkbox" checked={also.includes(r.id)} onChange={(e) => setAlso(e.target.checked ? [...also, r.id] : also.filter((x) => x !== r.id))} /><span>{r.name}</span></label>)}</div>}</>}
    <p className="small muted">{at && <>{read(at)}, {zoneName(zone)}.</>}</p>
    <div className="buttons"><button className="button first" aria-disabled={!!doing}>{doing ? "Saving" : s ? "Save" : "Set it"}</button><button type="button" className="button quiet-button" onClick={onClose}>{s ? "Leave it as it was" : "Cancel"}</button></div>
    <p className="problem small" role="alert">{lacks || problem || modelProblem}</p>
  </form>
}

const zoned = async (body: object) => { const { zone } = object(await askMine("PUT", "/v1/zone", body), "answer"), z = object(zone, "zone"); put("schedules", (all) => ({ ...all, zone: { own: z.own as string | null, here: z.here as string | null } })); refresh("schedules") }
/** When one that keeps failing is paused. What was chosen shows at once. */
function Fails({ now }: { now: number | null }) {
  const { problem, run } = useDoing(), id = useId(), all = [...new Set([1, 2, 3, 5, 10, ...(now === null ? [] : [now])])].sort((x, y) => x - y)
  const choose = (fails: number | null) => {
    put("schedules", (all) => ({ ...all, fails }))
    void run("save", async () => { await askMine("PUT", "/v1/schedules/fails", { fails }) }).then((ok) => { if (!ok) put("schedules", (all) => ({ ...all, fails: now })); refresh("schedules") })
  }
  return <section data-glide="fails"><h2 className="label">{say("When a scheduled task keeps failing")}</h2>
    <div className="field"><label htmlFor={id}>{say("It is paused, and you are told")}</label><select id={id} className="input" value={now ?? ""} onChange={(e) => choose(e.target.value === "" ? null : Number(e.target.value))}>{all.map((n) => <option key={n} value={n}>{say("{n, plural, one {After a failure} other {After # failures in a row}}", { n })}</option>)}<option value="">{say("Never, it goes on trying")}</option></select></div>
    <p className="problem small" role="alert">{problem}</p>
  </section>
}
/** Nothing moves because a device is somewhere else. It is asked once. */
function Moved({ own, here }: { own: string; here: string }) {
  const { doing, problem, run } = useDoing()
  return <div className="suggested" role="group" aria-label="Your time zone">
    <p><b>Your device is on {zoneName(here)} now.</b></p>
    <p className="small muted">Should reminders that repeat go by it too? They go by {zoneName(own)}. What comes once keeps its moment either way.</p>
    <div className="buttons"><button type="button" className="button first" aria-disabled={!!doing} onClick={() => void run("move", () => zoned({ zone: here }))}>{doing === "move" ? "Changing" : `Use ${zoneName(here)}`}</button>
      <button type="button" className="button" aria-disabled={!!doing} onClick={() => void run("keep", () => zoned({}))}>{doing === "keep" ? "Keeping" : `Keep ${zoneName(own)}`}</button></div>
    <p className="problem small" role="alert">{problem}</p>
  </div>
}
function Own({ zone }: { zone: string }) {
  const { doing, problem, run } = useDoing(), [open, setOpen] = useState(false), [to, setTo] = useState(zone), opener = useRef<HTMLButtonElement>(null), id = useId(), all = [...new Set([zone, zoneHere(), ...Intl.supportedValuesOf("timeZone")])].sort()
  const shut = () => { flushSync(() => setOpen(false)); requestAnimationFrame(() => opener.current?.focus()) }
  return <section data-glide="zone"><h2 className="label">Your time zone</h2>
    {open ? <form className="fact reminds" onSubmit={(e) => { e.preventDefault(); void run("save", () => zoned({ zone: to })).then((ok) => { if (ok) shut() }) }}>
      <div className="field"><label htmlFor={id}>Reminders that repeat go by</label><select id={id} className="input" value={to} ref={(e) => { if (e && document.activeElement === document.body) e.focus() }} onChange={(e) => setTo(e.target.value)}>{all.map((z) => <option key={z} value={z}>{z.replaceAll("_", " ")}</option>)}</select></div>
      <div className="buttons"><button className="button first" aria-disabled={!!doing}>{doing ? "Saving" : "Save"}</button><button type="button" className="button quiet-button" onClick={shut}>Leave it as it was</button></div>
      <p className="problem small" role="alert">{problem}</p>
    </form> : <div className="reminder"><p>Reminders that repeat go by {zoneName(zone)}, also when you travel.</p><div className="buttons"><button type="button" className="text-button" ref={opener} onClick={() => { setTo(zone); setOpen(true) }}>Change your time zone</button></div></div>}
  </section>
}
