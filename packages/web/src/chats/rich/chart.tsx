// A chart, drawn from the numbers a bot wrote. Colors tell series apart, never alone: names stand beside them, and all numbers are in a table one can open.
import { readChart, type Chart as Of } from "@fenir/protocol"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Code, CopyIt } from "./code.tsx"
import { every, exact, inUnit, range, short, ticks } from "./scale.ts"
import { pointOf, rectOf } from "../../look/size.ts"

const color = (i: number) => ({ "--series": `var(--series-${i + 1})` })
const wide = (words: string) => words.length * 7
const nameOf = (series: Of["series"], i: number) => series[i]!.name || (series.length > 1 ? `Series ${i + 1}` : "")
/** A year has no comma. */
const under = (x: string | number) => String(x)

export function Chart({ text }: { text: string }) {
  const chart = useMemo(() => readChart(text), [text]), [numbers, setNumbers] = useState(false)
  if (!chart) return <Code kind="chart" text={text} open={false} />
  const { kind, title, unit, series } = chart, named = series.length > 1
  return <figure className="numbers">
    <figcaption><b>{title || "Chart"}</b>{unit && <span className="small muted">{unit}</span>}</figcaption>
    {named && <ul className="legend small">{series.map((s, i) => <li key={i} style={color(i)}>{nameOf(series, i)}</li>)}</ul>}
    {kind === "share" ? <Share of={chart} /> : <Plot of={chart} />}
    <div className="does"><button type="button" className="text-button small" aria-expanded={numbers} onClick={() => setNumbers(!numbers)}>{numbers ? "Hide the numbers" : "Show the numbers"}</button><CopyIt text={text} what="the chart as text" /></div>
    {numbers && <Numbers of={chart} />}
  </figure>
}

function Numbers({ of: { x, series, unit, title } }: { of: Of }) {
  return <div className="wide" tabIndex={0} role="region" aria-label={`Numbers${title ? ` of ${title}` : ""}`}><table><thead><tr><td />{series.map((s, i) => <th key={i} scope="col">{nameOf(series, i) || unit || "Value"}</th>)}</tr></thead>
    <tbody>{x.map((name, i) => <tr key={i}><th scope="row">{under(name)}</th>{series.map((s, k) => <td key={k}>{s.y[i] == null ? "–" : exact(s.y[i]!)}</td>)}</tr>)}</tbody></table></div>
}

function Share({ of: { x, series, unit } }: { of: Of }) {
  const y = series[0]!.y.map((n) => n ?? 0), all = y.reduce((a, b) => a + b, 0), part = (n: number) => { const p = (100 * n) / all; return p > 0 && p < 1 ? "under 1%" : `${Math.round(p)}%` }
  return <><div className="parts" aria-hidden="true">{y.map((n, i) => n > 0 && <span key={i} style={{ ...color(i), flexGrow: (100 * n) / all }} />)}</div>
    <ul className="legend parted small">{x.map((name, i) => <li key={i} style={color(i)}>{under(name)} {series[0]!.y[i] == null ? <span className="muted">no number</span> : <><b>{part(y[i]!)}</b> <span className="muted">{inUnit(y[i]!, unit)}</span></>}</li>)}</ul></>
}

function Plot({ of: c }: { of: Of }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(0), [picked, setAt] = useState<number>()
  useLayoutEffect(() => {
    // In the same picture as the new width, so that it never sticks out.
    const e = box.current!, sized = new ResizeObserver(() => flushSync(() => setW(e.clientWidth)))
    setW(e.clientWidth)
    sized.observe(e)
    return () => sized.disconnect()
  }, [])
  const p = useMemo(() => (w ? place(c, w) : undefined), [c, w]), n = c.x.length
  // The chart may have become shorter since.
  const at = picked !== undefined && picked < n ? picked : undefined
  const near = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = rectOf(e.currentTarget), at = pointOf(e), x = at.x - r.x, y = at.y - r.y
    let best = 0, least = Infinity
    for (let i = 0; i < n; i++) {
      const [px, py] = p!.middle(i), far = c.kind === "points" ? Math.min(...c.series.flatMap((s) => (s.y[i] === null ? [] : [Math.hypot(px - x, p!.along(s.y[i]!) - y)]))) : p!.lying ? Math.abs(py - y) : Math.abs(px - x)
      if (far < least) { least = far; best = i }
    }
    setAt(best)
  }
  const says = at === undefined ? undefined : c.series.flatMap((s, i) => (s.y[at] == null ? [] : [{ i, name: nameOf(c.series, i), y: s.y[at]! }])), [mx, my] = at === undefined || !p ? [0, 0] : p.middle(at)
  const told = says && `${under(c.x[at!]!)}: ${says.map((s) => `${s.name && c.series.length > 1 ? `${s.name} ` : ""}${inUnit(s.y, c.unit)}`).join(", ") || "no number"}`
  return <div className="plot" data-kind={c.kind}><div ref={box} />
    {p && <svg width={w} height={p.height} role="slider" tabIndex={0} aria-label={`${c.title || "Chart"}, one place at a time`} aria-valuemin={1} aria-valuemax={n} aria-valuenow={(at ?? 0) + 1} aria-valuetext={told ?? `${n} places. The arrow keys go through them.`}
      onPointerMove={near} onPointerDown={near} onPointerLeave={(e) => { if (e.pointerType === "mouse") setAt(undefined) }} onBlur={() => setAt(undefined)}
      onKeyDown={(e) => {
        const to = { ArrowRight: (at ?? -1) + 1, ArrowDown: (at ?? -1) + 1, ArrowLeft: (at ?? n) - 1, ArrowUp: (at ?? n) - 1, Home: 0, End: n - 1 }[e.key]
        if (to !== undefined) { e.preventDefault(); setAt(Math.min(n - 1, Math.max(0, to))) } else if (e.key === "Escape" && at !== undefined) { e.stopPropagation(); setAt(undefined) }
      }}>
      <g className="grid">{p.lines.map((l) => <g key={l.n}><line {...l.line} data-zero={l.n === 0 || undefined} /><text {...l.text}>{l.words}</text></g>)}</g>
      <g className="names">{p.names.map((t) => <text key={t.i} x={t.x} y={t.y} textAnchor={t.anchor}>{t.words}</text>)}</g>
      {at !== undefined && !p.lying && c.kind === "line" && <line className="here" x1={mx} x2={mx} y1={p.top} y2={p.bottom} />}
      {c.series.map((s, i) => <g key={i} style={color(i)}>{c.kind === "bar"
        ? s.y.map((y, k) => (y === null ? null : <path key={k} className="column" data-dim={(at !== undefined && at !== k) || undefined} d={p.bar(k, i, y)} />))
        : <>{c.kind === "line" && <path className="line-of" d={p.line(s.y)} />}
          {s.y.map((y, k) => (y === null || (c.kind === "line" && k !== at && !p.lone(s.y, k)) ? null : <circle key={k} className="dot" cx={p.middle(k)[0]} cy={p.along(y)} r={k === at ? 5 : 4} />))}</>}</g>)}
    </svg>}
    {says && p && <div className="tip small" data-below={p.lying || undefined} aria-hidden="true" style={{ left: Math.min(Math.max(mx, 80), Math.max(80, w - 80)), top: p.lying ? my + p.half : c.kind === "points" && says[0] ? p.along(says[0].y) : p.top }}><span className="muted">{under(c.x[at!]!)}</span>{says.map((s) => <span key={s.i} className="tip-row" style={color(s.i)}><b>{inUnit(s.y, c.unit)}</b>{c.series.length > 1 && <span className="muted">{s.name}</span>}</span>)}</div>}
  </div>
}

/** Where everything stands in a chart this wide. */
function place({ kind, x, series }: Of, w: number) {
  const all = series.flatMap((s) => s.y.filter((y) => y !== null)), marks = ticks(...range(all, kind === "bar")), low = marks[0]!, high = marks.at(-1)!, big = Math.max(Math.abs(low), Math.abs(high))
  const names = x.map(under), widest = Math.max(...names.map(wide)), n = x.length, k = series.length
  const side = Math.max(...marks.map((m) => wide(short(m, big)))) + 10
  // Bars lie down where their names wouldn't fit under them.
  const lying = kind === "bar" && widest + 8 > (w - side) / n && n <= 60, thick = lying ? Math.min(18, Math.max(8, 36 / k)) : 0
  const left = lying ? Math.min(widest + 12, w * 0.4) : side, right = w - 12, top = 12, height = lying ? n * (k * (thick + 2) + 12) + 40 : 250, bottom = height - 28
  const part = (y: number) => (y - low) / (high - low), along = (y: number) => (lying ? left + part(y) * (right - left) : bottom - part(y) * (bottom - top))
  // Numbers stand where they are, and names one after the other.
  const real = kind !== "bar" && x.every((v) => typeof v === "number") && (kind === "points" || x.every((v, i) => i === 0 || v > x[i - 1]!)), xs = real ? (x as number[]) : []
  const under0 = real && kind === "points" ? ticks(Math.min(...xs), Math.max(...xs)) : [], x0 = under0[0] ?? xs[0] ?? 0, x1 = under0.at(-1) ?? xs.at(-1) ?? 1
  const band = (lying ? bottom - top : right - left) / n, inner = real ? 6 : 0
  const middle = (i: number): [number, number] => (lying ? [(left + right) / 2, top + band * (i + 0.5)] : [real ? left + inner + (x1 === x0 ? 0.5 : (xs[i]! - x0) / (x1 - x0)) * (right - left - 2 * inner) : left + band * (i + 0.5), 0])
  const fits = (words: string, room: number) => (wide(words) <= room ? words : `${words.slice(0, Math.max(1, Math.floor(room / 7) - 1))}…`)
  const step = every(Math.min(widest, 120), (right - left) / n), anchor = (px: number, words: string) => (px + wide(words) / 2 > w ? "end" : px - wide(words) / 2 < 0 ? "start" : "middle") as "end" | "start" | "middle"
  const gap = lying || band / k > 5 ? 2 : 0, each = lying ? thick : Math.min(24, (band * 0.75) / k - gap)
  // Numbers can stand close together, so a name is left out where the one before it still is.
  let taken = -Infinity
  const free = (i: number) => { const px = middle(i)[0], half = wide(fits(names[i]!, 120)) / 2; if (px - half < taken) return false; taken = px + half + 12; return true }
  return {
    height, top, bottom, lying, middle, along, half: band / 2,
    lines: marks.map((m) => { const a = along(m); return { n: m, words: short(m, big), line: lying ? { x1: a, x2: a, y1: top, y2: bottom } : { x1: left, x2: right, y1: a, y2: a }, text: lying ? { x: a, y: height - 8, textAnchor: "middle" as const } : { x: left - 8, y: a + 4, textAnchor: "end" as const } } }),
    names: under0.length ? under0.map((v, i) => { const px = left + inner + ((v - x0) / (x1 - x0)) * (right - left - 2 * inner); return { i, words: under(v), x: px, y: height - 8, anchor: anchor(px, under(v)) } })
      : names.flatMap((name, i) => (lying ? [{ i, words: fits(name, left - 12), x: left - 8, y: middle(i)[1] + 4, anchor: "end" as const }] : (real ? !free(i) : i % step) ? [] : [{ i, words: fits(name, 120), x: middle(i)[0], y: height - 8, anchor: anchor(middle(i)[0], fits(name, 120)) }])),
    /** From nothing to there, round only at its end. */
    bar(i: number, s: number, y: number): string {
      const across = (lying ? middle(i)[1] : middle(i)[0]) - (k * (each + gap) - gap) / 2 + s * (each + gap), from = along(0), to = along(y), long = Math.abs(to - from), r = Math.min(4, long, each / 2), d = to < from ? -1 : 1
      return lying ? `M${from} ${across}H${to - d * r}Q${to} ${across} ${to} ${across + r}V${across + each - r}Q${to} ${across + each} ${to - d * r} ${across + each}H${from}Z`
        : `M${across} ${from}V${to - d * r}Q${across} ${to} ${across + r} ${to}H${across + each - r}Q${across + each} ${to} ${across + each} ${to - d * r}V${from}Z`
    },
    /** Broken where there is no number. */
    line: (y: (number | null)[]) => y.map((v, i) => (v === null ? "" : `${i === 0 || y[i - 1] === null ? "M" : "L"}${middle(i)[0]} ${along(v)}`)).join(""),
    /** A number with none beside it, which no line would show. */
    lone: (y: (number | null)[], i: number) => (y[i - 1] ?? null) === null && (y[i + 1] ?? null) === null,
  }
}
