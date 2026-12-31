// What the models took, by day and by account. The provider's own counts, our estimates and what nobody knows stay
// apart, and none of them is ever added to another. How the input splits up is an estimate too, and says so.
import type { Part, Spent, Totals } from "@fenir/protocol"
import { useRef, useState } from "react"
import { accountOf, app } from "../chats/state.ts"
import { dayOf, dateOf } from "../chats/when.ts"
import { useStore } from "../store.ts"
import { daysAgo, longest, useList } from "./lists.ts"
import { Choice } from "./settings.tsx"
import { about, both, counted, estimated, makeupOf, number, percent, reused, together, unknown, type Makeup } from "./totals.ts"

const keyOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }

export function TokensPage() {
  const all = useList("tokens"), accounts = useList("accounts"), models = useStore(app, (a) => a.models), [range, setRange] = useState<"7" | "14" | "30">("14")
  if (!all) return <section className="part"><p className="muted" role="status">Loading your tokens</p></section>
  if (!all.length) return <section className="part"><p className="muted">No tokens in the last {longest} days. Every request to a model shows up here with what it took.</p></section>
  const days = Array.from({ length: Number(range) }, (_, i) => { const at = daysAgo(Number(range) - 1 - i), key = keyOf(at), of = all.filter((s) => s.day === key); return { at, of, sum: together(of) } })
  const shown = days.flatMap((d) => d.of), sum = together(shown), made = makeupOf(shown), { input } = sum.final
  const from = (id: string) => { const m = models?.models.find((m) => m.ref.account === id); return m && accountOf(m) }
  const nameOf = (id: string) => (id === "chatgpt" ? "ChatGPT plan" : id === "claude" ? "Claude plan" : accounts?.find((a) => a.id === id)?.name ?? from(id) ?? (accounts && models ? "An account that was removed" : "Loading its name"))
  const by = [...new Set(shown.map((s) => s.account))].map((id) => ({ id, sum: together(shown.filter((s) => s.account === id)), made: makeupOf(shown.filter((s) => s.account === id)) })).sort((a, b) => both(b.sum.final) - both(a.sum.final))
  return <>
    <section className="part">
      <div className="amounts">
        <div><p><b>{counted(sum)}</b> <span className="muted">{both(sum.final) ? "tokens, counted by the providers" : "of these days was counted by a provider"}</span></p></div>
        <Choice label="How far back" all={[["7", "7 days"], ["14", "14 days"], ["30", "30 days"]] as const} chosen={range} onChoose={setRange} />
      </div>
      {both(sum.final) > 0 && <Whole sum={sum} made={made} />}
      <Days days={days} nameOf={nameOf} />
      <details><summary>Every day as a table</summary><div className="wide" tabIndex={0} role="region" aria-label="Every day"><table>
        <thead><tr><th scope="col">Day</th><th scope="col">Counted</th><th scope="col">Estimated</th><th scope="col">Not known</th></tr></thead>
        <tbody>{days.filter((d) => d.of.length).reverse().map((d) => <tr key={d.at}><th scope="row">{dayOf(d.at, true)}</th><td>{counted(d.sum)}</td><td>{estimated(d.sum)}</td><td>{unknown(d.sum)}</td></tr>)}</tbody>
      </table></div></details>
    </section>
    {input > 0 && <Sent made={made} input={input} />}
    {shown.length > 0 && <section className="part">
      <h2>What it was for</h2>
      <ul className="work">{grouped(shown, (s) => work[s.purpose] ?? "Other work").map(([name, of]) => ({ name, sum: together(of), made: makeupOf(of) })).sort((a, b) => both(b.sum.final) - both(a.sum.final)).map((w) =>
        <li key={w.name}><span>{w.name}</span>{both(w.sum.final) ? <><b>{counted(w.sum)}</b><span className="muted">{reused(w.made, w.sum)}</span></> : <span className="muted none">None counted</span>}</li>)}</ul>
    </section>}
    <section className="part">
      <h2>By account</h2>
      {by.length ? <ul className="spent">{by.map((a) => <li key={a.id}><b>{nameOf(a.id)}</b><dl>
        <div><dt className="small muted">Counted</dt><dd>{counted(a.sum)}{both(a.sum.final) > 0 && <span className="small muted reuse">{reused(a.made, a.sum)}</span>}</dd></div>
        <div><dt className="small muted">Estimated</dt><dd>{estimated(a.sum)}</dd></div>
        <div><dt className="small muted">Not known</dt><dd>{unknown(a.sum)}</dd></div>
      </dl></li>)}</ul> : <p className="muted">Nothing in these days.</p>}
      <p className="small muted">Estimated is for answers without a count from the provider, such as those that were stopped or cut off. Not known is for requests that broke off before anything came back. Fenir never adds the three together.</p>
    </section>
  </>
}

/** Object.groupBy is missing in Safari before 17.4. */
const grouped = (all: Spent[], by: (s: Spent) => string): [string, Spent[]][] => [...new Set(all.map(by))].map((key) => [key, all.filter((s) => by(s) === key)])
/** What requests were for, by what the server calls it. */
const work: Record<string, string> = { chat: "Answers in chats", task: "Tasks", summary: "Summaries of long chats", notice: "Noticing and sorting memories", scope: "Noticing and sorting memories" }

/** All that was counted in one bar: what was sent, whether it was reused, and what was written. */
function Whole({ sum: { final: { input, output } }, made }: { sum: Totals; made: Makeup }) {
  const parts = [
    { kind: "old", name: "Sent, and reused from before", n: made.reused, more: made.reused > 0 && `${percent(made.reused, input)} of what was sent` },
    { kind: "new", name: "Sent, not reused", n: made.told - made.reused },
    { kind: "unsaid", name: "Sent, reuse not known", n: input - made.told },
    { kind: "out", name: "Written by the models", n: output, more: made.thought > 0 && `at least ${number(made.thought)} of it thinking` },
  ].filter((p) => p.n > 0)
  return <div className="whole">
    <div className="whole-bar" aria-hidden="true">{parts.map((p) => <i key={p.kind} className={p.kind} style={{ flexGrow: p.n / (input + output) }} />)}</div>
    <dl>{parts.map((p) => <div key={p.kind}><dt className="small muted"><i className={p.kind} />{p.name}</dt><dd><b>{number(p.n)}</b>{p.more && <span className="small muted"> {p.more}</span>}</dd></div>)}</dl>
    {made.reused > 0 && <p className="small muted">Most providers charge much less for what they reuse.</p>}
  </div>
}

type Row = { name: string; more?: string; of: Part[]; within?: Row[] }
const rows: Row[] = [
  { name: "Tools", of: ["tools", "results"], within: [{ name: "What they were asked and gave back", of: ["results"] }, { name: "Their descriptions, sent every time", of: ["tools"] }] },
  { name: "The conversation", more: "Messages and answers", of: ["chat"] },
  { name: "Fenir's own instructions", more: "The same for every bot", of: ["rules"] },
  { name: "Summaries of long chats", of: ["summary"] },
  { name: "Files and pictures", of: ["files"] },
  { name: "Dates and times", more: "When you wrote, and when a bot answered", of: ["times"] },
  { name: "Memory", more: "Memories and passages from other chats", of: ["memory"] },
  { name: "Follow-ups", more: "What your bots mean to come back to", of: ["follows"] },
  { name: "Personality and instructions", more: "Of each bot", of: ["bot"] },
  { name: "About you", of: ["about"] },
]
/** What the input was made of, the largest first. */
function Sent({ made: { parts, split }, input }: { made: Makeup; input: number }) {
  const amount = (r: Row) => r.of.reduce((n, p) => n + parts[p], 0), sorted = (all: Row[]) => all.filter((r) => amount(r) > 0).sort((a, b) => amount(b) - amount(a)), most = Math.max(...rows.map(amount))
  const line = (r: Row, within = false): React.ReactNode => <li key={r.name}>
    <div className="line"><span>{r.name}{r.more && <small className="muted">{r.more}</small>}</span><b>{percent(amount(r), split)}</b><span className="muted">{about(amount(r))}</span></div>
    <i className="bar" {...(within ? { "data-within": "" } : {})} style={{ width: `${amount(r) / most * 100}%` }} />
    {r.within && <ul>{sorted(r.within).map((w) => line(w, true))}</ul>}
  </li>
  return <section className="part">
    <h2>What was sent</h2>
    {split > 0 && <ul className="sent">{sorted(rows).map((r) => line(r))}</ul>}
    <p className="small muted">{split > 0 ? "Providers only say how much was sent in all. How it splits up is Fenir's estimate." : "Fenir didn't keep yet what these requests were made of."}{split > 0 && input > split && ` ${number(input - split)} tokens from before Fenir kept this are left out.`}</p>
  </section>
}

type Day = { at: number; of: Spent[]; sum: Totals }
/** One bar for each day, as high as what was counted. A finger, the mouse and the arrow keys all read one day. */
function Days({ days, nameOf }: { days: Day[]; nameOf: (account: string) => string }) {
  const [on, setOn] = useState<number>(), frame = useRef<HTMLDivElement>(null)
  const amounts = days.map((d) => both(d.sum.final)), most = Math.max(1, ...amounts), top = amounts.indexOf(most), every = days.length > 14 ? 7 : days.length > 7 ? 3 : 1
  const at = on === undefined ? undefined : Math.min(on, days.length - 1), day = at === undefined ? undefined : days[at]
  const point = (e: React.PointerEvent) => { const r = frame.current!.getBoundingClientRect(); setOn(Math.max(0, Math.min(days.length - 1, Math.floor((e.clientX - r.left) / r.width * days.length)))) }
  const parts = (d: Day) => [`${counted(d.sum)} counted`, ...(both(d.sum.estimated) ? [`${estimated(d.sum)} estimated`] : []), ...(d.sum.unknown.requests ? [`${unknown(d.sum)}, not known`] : [])]
  const accounts = grouped(day?.of.filter((s) => both(s.totals.final)) ?? [], (s) => s.account)
  const read = days[at ?? days.length - 1]!
  return <div className="chart"><div className="days" ref={frame} role="slider" tabIndex={0} aria-label="Tokens a day" aria-valuemin={1} aria-valuemax={days.length} aria-valuenow={(at ?? days.length - 1) + 1} aria-valuetext={`${dateOf(read.at)}: ${parts(read).join("; ")}`}
    onPointerDown={point} onPointerMove={point} onPointerLeave={(e) => { if (e.pointerType === "mouse") setOn(undefined) }} onBlur={() => setOn(undefined)}
    onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) setOn(days.length - 1) }}
    onKeyDown={(e) => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -days.length, End: days.length }[e.key]
      if (step === undefined) return
      e.preventDefault()
      setOn(Math.max(0, Math.min(days.length - 1, (at ?? days.length - 1) + step)))
    }}>
    {days.map((d, i) => <span key={d.at} {...(i === at ? { "data-on": "" } : {})}>
      <i className={!amounts[i] && d.of.length ? "part" : ""} style={{ height: `${amounts[i]! / most * 100}%` }}>{i === top && at === undefined && <em>{number(most)}</em>}</i>
      <small {...((days.length - 1 - i) % (every === 7 ? 14 : 6) ? { "data-spare": "" } : {})}>{(days.length - 1 - i) % every === 0 ? new Date(d.at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}</small></span>)}
    {day && <div className="day-tip" aria-hidden="true" style={at! < days.length / 2 ? { left: `${(at! + 1) / days.length * 100}%` } : { right: `${(days.length - at!) / days.length * 100}%` }}>
      <span className="muted">{dateOf(day.at)}</span><b>{counted(day.sum)} counted</b>
      {parts(day).slice(1).map((p) => <span key={p}>{p}</span>)}
      {accounts.length > 1 && accounts.map(([id, of]) => <span key={id}>{counted(together(of))} <span className="muted">{nameOf(id)}</span></span>)}
    </div>}
  </div></div>
}
