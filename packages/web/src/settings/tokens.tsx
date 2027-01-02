// What the models took, by day and by account. The provider's own counts, our estimates and what nobody knows stay
// apart, and none of them is ever added to another. How the input splits up is an estimate too, and says so.
import { planAccounts, type Part, type Spent, type Totals } from "@fenir/protocol"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { accountOf, app } from "../chats/state.ts"
import { dayOf, dateOf } from "../chats/when.ts"
import { move, useGlide } from "../motion.ts"
import { useStore } from "../store.ts"
import { forward, localeNow, number, rich, say } from "../words.ts"
import { daysAgo, useList } from "./lists.ts"
import { Choice } from "./settings.tsx"
import { about, both, counted, estimated, makeupOf, percent, reused, together, unknown, type Makeup } from "./totals.ts"
import { pointOf, rectOf } from "../look/size.ts"

const keyOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }

const ranges = ["7", "14", "30", "year", "all"] as const
type Range = typeof ranges[number]
/** A day, or a whole month. */
type Day = { at: number; of: Spent[]; sum: Totals; made: Makeup }
export const lastDays = (all: Spent[], n: number): Day[] => Array.from({ length: n }, (_, i) => { const at = daysAgo(n - 1 - i), key = keyOf(at), of = all.filter((s) => s.day === key); return { at, of, sum: together(of), made: makeupOf(of) } })

/** Every month up to this one, from the first that has any, or only the last so many. */
function lastMonths(all: Spent[], n?: number): Day[] {
  const now = new Date(), [year, month] = (all.at(-1)?.day ?? "").split("-").map(Number), since = year && month ? (now.getFullYear() - year) * 12 + now.getMonth() + 1 - month + 1 : 1
  const length = Math.max(1, n ?? since)
  return Array.from({ length }, (_, i) => { const at = new Date(now.getFullYear(), now.getMonth() - (length - 1 - i), 1).getTime(), key = keyOf(at).slice(0, 7), of = all.filter((s) => s.day === key); return { at, of, sum: together(of), made: makeupOf(of) } })
}
const monthOf = (at: number) => new Date(at).toLocaleDateString(localeNow(), { month: "long", year: "numeric" })

/** Some days or months, or the one that is picked. Everything below them is about those. */
export function TokensPage() {
  const all = useList("tokens"), accounts = useList("accounts"), models = useStore(app, (a) => a.models), [wanted, setRange] = useState<Range>(), [picked, pick] = useState<number>(), total = useRef<HTMLParagraphElement>(null)
  const range = wanted ?? (all?.length === 0 ? "all" : "14"), far = range === "year" || range === "all", months = useList("months", far && all !== undefined)
  useEffect(() => { move(total.current, [{ opacity: 0.2 }, { opacity: 1 }], 220) }, [picked, range])
  if (!all) return <section className="part"><p className="muted" role="status">{say("Loading your tokens")}</p></section>
  if (!all.length && months?.length === 0) return <section className="part"><p className="muted">{say("No tokens yet. Every request to a model shows up here with what it took.")}</p></section>
  const back = <Choice label={say("How far back")} all={ranges.map((r) => [r, r === "all" ? say("All", "how far back") : r === "year" ? say("{n, plural, one {# month} other {# months}}", { n: 12 }) : say("{n, plural, one {# day} other {# days}}", { n: Number(r) })] as const)} chosen={range} onChoose={(r) => { setRange(r); pick(undefined) }} />
  if (far && !months) return <div className="usage"><section className="part"><div className="amounts"><p className="muted" role="status">{say("Adding up every month")}</p>{back}</div></section></div>
  const days = far ? lastMonths(months!, range === "year" ? 12 : undefined) : lastDays(all, Number(range)), day = days.find((d) => d.at === picked), shown = day ? day.of : days.flatMap((d) => d.of), sum = together(shown), made = makeupOf(shown), { input } = sum.final, first = days[0]!.at
  const when = day ? (far ? say("in {month}", { month: monthOf(day.at) }) : say("on {date}", { date: dateOf(day.at) })) : range === "all" ? say("since {month}", { month: monthOf(first) }) : far ? say("{n, plural, one {in # month} other {in # months}}", { n: days.length }) : say("{days, plural, one {in # day} other {in # days}}", { days: days.length })
  const from = (id: string) => { const m = models?.models.find((m) => m.ref.account === id); return m && accountOf(m) }
  const nameOf = (id: string) => (id === "chatgpt" ? say("ChatGPT plan") : id === planAccounts.grok ? say("Grok plan") : id === "claude" ? say("Claude plan") : accounts?.find((a) => a.id === id)?.name ?? from(id) ?? (accounts && models ? say("An account that was removed") : say("Loading its name")))
  return <div className="usage">
    <section className="part">
      <div className="amounts">
        <p ref={total}>{!both(sum.final) ? far && day ? rich("<b>None</b> <m>counted by a provider in {month}</m>", { month: monthOf(day.at), ...drawn }) : day ? rich("<b>None</b> <m>counted by a provider on {date}</m>", { date: dateOf(day.at), ...drawn }) : rich("<b>None</b> <m>counted by a provider</m>", drawn) : far && day ? rich("{n, plural, one {<b>#</b> <m>token, in {month}</m>} other {<b>#</b> <m>tokens, in {month}</m>}}", { n: both(sum.final), month: monthOf(day.at), ...drawn }) : day ? rich("{n, plural, one {<b>#</b> <m>token, on {date}</m>} other {<b>#</b> <m>tokens, on {date}</m>}}", { n: both(sum.final), date: dateOf(day.at), ...drawn }) : range === "all" ? rich("{n, plural, one {<b>#</b> <m>token, since {month}</m>} other {<b>#</b> <m>tokens, since {month}</m>}}", { n: both(sum.final), month: monthOf(first), ...drawn }) : far ? rich("{n, plural, one {<b>#</b> <m>token, in {months} months</m>} other {<b>#</b> <m>tokens, in {months} months</m>}}", { n: both(sum.final), months: days.length, ...drawn }) : rich("{n, plural, one {<b>#</b> <m>token, in {days} days</m>} other {<b>#</b> <m>tokens, in {days} days</m>}}", { n: both(sum.final), days: days.length, ...drawn })}</p>
        {back}
      </div>
      <Days days={days} months={far} picked={day} onPick={pick} />
      {both(sum.final) > 0 && <Whole sum={sum} made={made} />}
    </section>
    {input > 0 && <Sent made={made} input={input} when={when} />}
    <Amounts name={say("What it was for")} when={when} all={grouped(shown, (s) => (work[s.purpose] ?? other)()).map(([name, of]) => ({ id: name, name, of }))} />
    <Amounts name={say("By account")} when={when} apart all={grouped(shown, (s) => s.account).map(([id, of]) => ({ id, name: nameOf(id), of }))} />
    {(both(sum.estimated) > 0 || sum.unknown.requests > 0) && <section className="part">
      <h2>{say("Not in the total")} <small className="muted">{when}</small></h2>
      <dl className="apart">
        {both(sum.estimated) > 0 && <div><dt>{say("Estimated", "over a part of the tokens")}</dt><dd>{estimated(sum)}</dd><dd className="small muted">{say("Answers without a count from the provider, such as those that were stopped or cut off.")}</dd></div>}
        {sum.unknown.requests > 0 && <div><dt>{say("Not known")}</dt><dd>{unknown(sum)}</dd><dd className="small muted">{say("Requests that broke off before anything came back.")}</dd></div>}
      </dl>
    </section>}
    <section className="part"><details><summary>{far ? say("Every month as a table") : say("Every day as a table")}</summary><div className="wide" tabIndex={0} role="region" aria-label={far ? say("Every month") : say("Every day")}><table>
      <thead><tr><th scope="col">{far ? say("Month", "over a column of months") : say("Day", "over a column of days")}</th><th scope="col">{say("Counted", "over a part of the tokens")}</th><th scope="col">{say("Estimated", "over a part of the tokens")}</th><th scope="col">{say("Not known")}</th></tr></thead>
      <tbody>{days.filter((d) => d.of.length).reverse().map((d) => <tr key={d.at}><th scope="row">{far ? monthOf(d.at) : dayOf(d.at, true)}</th><td>{counted(d.sum)}</td><td>{estimated(d.sum)}</td><td>{unknown(d.sum)}</td></tr>)}</tbody>
    </table></div></details></section>
  </div>
}

/** What each took, the largest first. `apart`: also says which of several has what isn't in the total. */
function Amounts({ name, when, all, apart = false }: { name: string; when: string; all: { id: string; name: string; of: Spent[] }[]; apart?: boolean }) {
  const list = useRef<HTMLUListElement>(null)
  useGlide(list)
  if (!all.length) return null
  return <section className="part">
    <h2>{name} <small className="muted">{when}</small></h2>
    <ul className="took" ref={list}>{all.map(({ id, name, of }) => ({ id, name, sum: together(of), made: makeupOf(of) })).sort((a, b) => both(b.sum.final) - both(a.sum.final)).map((w) =>
      <li key={w.id} data-glide={w.id}><span>{w.name}</span>{both(w.sum.final) ? <><b>{counted(w.sum)}</b><span className="muted">{reused(w.made, w.sum)}</span></> : <span className="muted none">{say("None counted")}</span>}
        {apart && all.length > 1 && notCounted(w.sum).map((x) => <small key={x} className="muted">{x}</small>)}</li>)}</ul>
  </section>
}

const notCounted = (t: Totals) => [...(both(t.estimated) ? [say("{amount} estimated", { amount: estimated(t) })] : []), ...(t.unknown.requests ? [say("{amount}, not known", { amount: unknown(t) })] : [])]

/** Object.groupBy is missing in Safari before 17.4. */
const grouped = (all: Spent[], by: (s: Spent) => string): [string, Spent[]][] => [...new Set(all.map(by))].map((key) => [key, all.filter((s) => by(s) === key)])
/** What requests were for, by what the server calls it. */
const noticing = () => say("Noticing and sorting memories"), other = () => say("Other work")
const work: Record<string, () => string> = { chat: () => say("Answers in chats"), task: () => say("Tasks", "what tokens were used for"), summary: () => say("Summaries of long chats"), notice: noticing, scope: noticing }
/** The number stands out from what it counts. */
const drawn = { b: (x: ReactNode) => <b>{x}</b>, m: (x: ReactNode) => <span className="muted">{x}</span> }

/** What was counted, in the three colors that the days have too. */
const partsOf = ({ final: { input, output } }: Totals, made: Makeup) => [
  { kind: "old", name: say("Sent, and reused from before"), n: made.reused, more: made.reused > 0 && say("{share} of what was sent", { share: percent(made.reused, input) }) },
  { kind: "new", name: say("Sent, not reused"), n: made.told - made.reused, more: "" },
  { kind: "unsaid", name: say("Sent, reuse not known"), n: input - made.told, more: "" },
  { kind: "out", name: say("Written by the models"), n: output, more: made.thought > 0 && say("at least {n, number} of it thinking", { n: made.thought }) },
].filter((p) => p.n > 0)

/** All of it in one bar: what was sent, whether it was reused, and what was written. */
function Whole({ sum, made }: { sum: Totals; made: Makeup }) {
  const parts = partsOf(sum, made)
  return <div className="whole">
    <div className="whole-bar" aria-hidden="true">{parts.map((p) => <i key={p.kind} className={p.kind} style={{ flexGrow: p.n / both(sum.final) }} />)}</div>
    <dl>{parts.map((p) => <div key={p.kind}><dt className="small muted"><i className={p.kind} />{p.name}</dt><dd><b>{number(p.n)}</b>{p.more && <span className="small muted"> {p.more}</span>}</dd></div>)}</dl>
    {made.reused > 0 && <p className="small muted">{say("Most providers charge much less for what they reuse.")}</p>}
  </div>
}

type Row = { name: () => string; more?: () => string; of: Part[] }
const rows: Row[] = [
  { name: () => say("Tools", "what was sent to a model"), of: ["results", "tools"] },
  { name: () => say("The conversation"), more: () => say("Messages and answers"), of: ["chat"] },
  { name: () => say("Fenir's own instructions"), more: () => say("The same for every bot"), of: ["rules"] },
  { name: () => say("Summaries of long chats"), of: ["summary"] },
  { name: () => say("Files and pictures"), of: ["files"] },
  { name: () => say("Dates and times"), more: () => say("When you wrote, and when a bot answered"), of: ["times"] },
  { name: () => say("Memory", "what was sent to a model"), more: () => say("Memories and passages from other chats"), of: ["memory"] },
  { name: () => say("Skills", "what was sent to a model"), more: () => say("Their list, and those that were opened"), of: ["skills"] },
  { name: () => say("Follow-ups", "what was sent to a model"), more: () => say("What your bots mean to come back to"), of: ["follows"] },
  { name: () => say("Personality and instructions"), more: () => say("Of each bot"), of: ["bot"] },
  { name: () => say("About you"), of: ["about"] },
]
/** What the input was made of, the largest first. */
function Sent({ made: { parts, split }, input, when }: { made: Makeup; input: number; when: string }) {
  const list = useRef<HTMLUListElement>(null), amount = (r: Row) => r.of.reduce((n, p) => n + parts[p], 0), most = Math.max(1, ...rows.map(amount))
  useGlide(list)
  const more = (r: Row) => {
    if (!r.of.includes("tools")) return r.more?.()
    const results = percent(parts.results, split), descriptions = percent(parts.tools, split)
    return !parts.tools ? say("results {results}", { results }) : !parts.results ? say("descriptions {descriptions}", { descriptions }) : say("results {results}, descriptions {descriptions}", { results, descriptions })
  }
  return <section className="part">
    <h2>{say("What was sent")} <small className="muted">{when}</small></h2>
    {split > 0 && <ul className="made-of" ref={list}>{rows.filter((r) => amount(r) > 0).sort((a, b) => amount(b) - amount(a)).map((r) => <li key={r.of[0]} data-glide={r.of[0]}>
      <div className="line-of"><span>{r.name()}{more(r) && <small className="muted">{more(r)}</small>}</span><b>{percent(amount(r), split)}</b><span className="muted">{about(amount(r))}</span></div>
      <div className="bar" style={{ width: `${amount(r) / most * 100}%` }}>{r.of.filter((p) => parts[p] > 0).map((p) => <i key={p} style={{ flexGrow: parts[p] / amount(r) }} />)}</div>
    </li>)}</ul>}
    <p className="small muted">{split > 0 ? say("Providers only say how much was sent in all. How it splits up is Fenir's estimate.") : say("Fenir didn't keep yet what these requests were made of.")}{split > 0 && input > split && ` ${say("{n, plural, one {# token from before Fenir kept this is left out.} other {# tokens from before Fenir kept this are left out.}}", { n: input - split })}`}</p>
  </section>
}

/** One bar for each day or month, as high as what was counted. The mouse reads one; a click or the arrow keys pick it, and the same one again lets go of it. */
function Days({ days, months, picked, onPick }: { days: Day[]; months: boolean; picked: Day | undefined; onPick: (at: number | undefined) => void }) {
  const frame = useRef<HTMLDivElement>(null), [near, setNear] = useState<number>()
  const amounts = days.map((d) => both(d.sum.final)), most = Math.max(1, ...amounts), at = picked && days.indexOf(picked), read = near !== undefined && near < days.length ? near : at ?? amounts.indexOf(most), every = months ? Math.max(1, Math.ceil(days.length / (days.length > 12 ? 4 : 6))) : days.length > 14 ? 7 : days.length > 7 ? 3 : 1
  const under = (e: React.PointerEvent | React.MouseEvent) => { const r = rectOf(frame.current!), { x } = pointOf(e); return Math.max(0, Math.min(days.length - 1, Math.floor((forward() > 0 ? x - r.left : r.right - x) / r.width * days.length))) }
  const words = (d: Day) => [say("{amount} counted", { amount: counted(d.sum) }), ...notCounted(d.sum)]
  const said = picked ?? days.at(-1)!
  return <div className="chart"><div className="days" ref={frame} role="slider" tabIndex={0} aria-label={months ? say("Tokens a month") : say("Tokens a day")} aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={(at ?? days.length - 1) + 1} aria-valuetext={`${months ? monthOf(said.at) : dateOf(said.at)}: ${words(said).join("; ")}`}
    {...(picked ? { "data-picked": "" } : {})} onPointerMove={(e) => { if (e.pointerType === "mouse") setNear(under(e)) }} onPointerLeave={() => setNear(undefined)}
    onClick={(e) => { const i = under(e); onPick(i === at ? undefined : days[i]!.at) }}
    onKeyDown={(e) => {
      if (e.key === "Escape" && picked) { e.preventDefault(); return onPick(undefined) }
      const step = { ArrowLeft: -forward(), ArrowDown: -1, ArrowRight: forward(), ArrowUp: 1, Home: -days.length, End: days.length }[e.key]
      if (step === undefined) return
      e.preventDefault()
      onPick(days[Math.max(0, Math.min(days.length - 1, (at ?? days.length - 1) + step))]!.at)
    }}>
    {days.map((d, i) => <span key={d.at} {...(i === at ? { "data-on": "" } : {})}>
      <span className={!amounts[i] && d.of.length ? "day-bar part-day" : "day-bar"} style={{ height: `${amounts[i]! / most * 100}%` }}>{i === read && amounts[i]! > 0 && <em>{number(amounts[i]!)}</em>}{partsOf(d.sum, d.made).reverse().map((p) => <i key={p.kind} className={p.kind} style={{ flexGrow: p.n / amounts[i]! }} />)}</span>
      <small {...((days.length - 1 - i) % (months ? 2 * every : every === 7 ? 14 : 6) ? { "data-spare": "" } : {})}>{(days.length - 1 - i) % every === 0 ? new Date(d.at).toLocaleDateString(localeNow(), months ? { month: "short", ...(days.length > 12 ? { year: "numeric" } : {}) } : { month: "short", day: "numeric" }) : ""}</small></span>)}
  </div></div>
}
