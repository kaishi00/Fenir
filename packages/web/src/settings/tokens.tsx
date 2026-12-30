// What the models took, by day and by account. The provider's own counts, our estimates and what nobody knows stay
// apart, and none of them is ever added to another.
import type { Spent, Totals } from "@fenir/protocol"
import { useRef, useState } from "react"
import { app } from "../chats/state.ts"
import { dayOf, dateOf } from "../chats/when.ts"
import { useStore } from "../store.ts"
import { daysAgo, longest, useList } from "./lists.ts"
import { Choice } from "./settings.tsx"

const number = (n: number) => n.toLocaleString("en-US")
const nobody = (): Totals => ({ final: { input: 0, output: 0, cached: null }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } })
/** Each kind with its own. */
function together(all: Spent[]): Totals {
  const sum = nobody()
  for (const { totals: t } of all) {
    for (const k of ["final", "estimated"] as const) {
      sum[k].input += t[k].input
      sum[k].output += t[k].output
      if (t[k].cached !== null) sum[k].cached = (sum[k].cached ?? 0) + t[k].cached
    }
    sum.unknown.requests += t.unknown.requests
    sum.unknown.input += t.unknown.input
  }
  return sum
}
const both = (t: { input: number; output: number }) => t.input + t.output
const counted = (t: Totals) => (both(t.final) ? number(both(t.final)) : "None")
const estimated = (t: Totals) => (both(t.estimated) ? `At least about ${number(both(t.estimated))}` : "None")
const unknown = (t: Totals) => (t.unknown.requests ? `${number(t.unknown.requests)} ${t.unknown.requests === 1 ? "request" : "requests"}, about ${number(t.unknown.input)} sent` : "None")
const keyOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }

export function TokensPage() {
  const all = useList("tokens"), accounts = useList("accounts"), models = useStore(app, (a) => a.models), [range, setRange] = useState<"7" | "14" | "30">("14")
  if (!all) return <section className="part"><p className="muted" role="status">Loading your tokens</p></section>
  if (!all.length) return <section className="part"><p className="muted">No tokens in the last {longest} days. Every request to a model shows up here with what it took.</p></section>
  const days = Array.from({ length: Number(range) }, (_, i) => { const at = daysAgo(Number(range) - 1 - i), key = keyOf(at), of = all.filter((s) => s.day === key); return { at, of, sum: together(of) } })
  const shown = days.flatMap((d) => d.of), sum = together(shown), { input, output, cached } = sum.final
  const nameOf = (id: string) => (id === "chatgpt" ? "ChatGPT plan" : accounts?.find((a) => a.id === id)?.name ?? models?.models.find((m) => m.ref.account === id)?.accountName ?? (accounts && models ? "An account that was removed" : "Loading its name"))
  const by = [...new Set(shown.map((s) => s.account))].map((id) => ({ id, sum: together(shown.filter((s) => s.account === id)) })).sort((a, b) => both(b.sum.final) - both(a.sum.final))
  return <>
    <section className="part">
      <div className="amounts">
        <div><p><b>{counted(sum)}</b> <span className="muted">{both(sum.final) ? "tokens, counted by the providers" : "of these days was counted by a provider"}</span></p>
          {both(sum.final) > 0 && <p className="small muted">{number(input)} sent to the models{cached ? `, ${number(cached)} of them reused from before` : ""}, and {number(output)} written by them</p>}</div>
        <Choice label="How far back" all={[["7", "7 days"], ["14", "14 days"], ["30", "30 days"]] as const} chosen={range} onChoose={setRange} />
      </div>
      <Days days={days} nameOf={nameOf} />
      <details><summary>Every day as a table</summary><div className="wide" tabIndex={0} role="region" aria-label="Every day"><table>
        <thead><tr><th scope="col">Day</th><th scope="col">Counted</th><th scope="col">Estimated</th><th scope="col">Not known</th></tr></thead>
        <tbody>{days.filter((d) => d.of.length).reverse().map((d) => <tr key={d.at}><th scope="row">{dayOf(d.at, true)}</th><td>{counted(d.sum)}</td><td>{estimated(d.sum)}</td><td>{unknown(d.sum)}</td></tr>)}</tbody>
      </table></div></details>
    </section>
    <section className="part">
      <h2>By account</h2>
      {by.length ? <ul className="spent">{by.map((a) => <li key={a.id}><b>{nameOf(a.id)}</b><dl>
        <div><dt className="small muted">Counted</dt><dd>{counted(a.sum)}</dd></div>
        <div><dt className="small muted">Estimated</dt><dd>{estimated(a.sum)}</dd></div>
        <div><dt className="small muted">Not known</dt><dd>{unknown(a.sum)}</dd></div>
      </dl></li>)}</ul> : <p className="muted">Nothing in these days.</p>}
      <p className="small muted">Estimated is for answers without a count from the provider, such as those that were stopped or cut off. Not known is for requests that broke off before anything came back. Fenir never adds the three together.</p>
    </section>
  </>
}

type Day = { at: number; of: Spent[]; sum: Totals }
/** One bar for each day, as high as what was counted. A finger, the mouse and the arrow keys all read one day. */
function Days({ days, nameOf }: { days: Day[]; nameOf: (account: string) => string }) {
  const [on, setOn] = useState<number>(), frame = useRef<HTMLDivElement>(null)
  const amounts = days.map((d) => both(d.sum.final)), most = Math.max(1, ...amounts), top = amounts.indexOf(most), every = days.length > 14 ? 7 : days.length > 7 ? 3 : 1
  const at = on === undefined ? undefined : Math.min(on, days.length - 1), day = at === undefined ? undefined : days[at]
  const point = (e: React.PointerEvent) => { const r = frame.current!.getBoundingClientRect(); setOn(Math.max(0, Math.min(days.length - 1, Math.floor((e.clientX - r.left) / r.width * days.length)))) }
  const parts = (d: Day) => [`${counted(d.sum)} counted`, ...(both(d.sum.estimated) ? [`${estimated(d.sum)} estimated`] : []), ...(d.sum.unknown.requests ? [`${unknown(d.sum)}, not known`] : [])]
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
      {day.of.length > 1 && day.of.filter((s) => both(s.totals.final)).map((s) => <span key={`${s.account} ${s.purpose}`}>{counted(s.totals)} <span className="muted">{nameOf(s.account)}</span></span>)}
    </div>}
  </div></div>
}
