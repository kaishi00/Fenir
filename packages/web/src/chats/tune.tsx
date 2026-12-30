// How much a model thinks, and whether it answers faster for more: only what this one has.
import type { Choice, Effort, Fast, Offered } from "@fenir/protocol"
import { useId, useRef, type CSSProperties } from "react"
import { Icon } from "../icon.tsx"
import { arrows } from "../settings/settings.tsx"

/** Where there is little room. */
const short: Partial<Record<Effort, string>> = { minimal: "Min", xhigh: "Extra" }
const names: Record<Effort, string> = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" }
export const effortName = (e: Effort): string => names[e]
/** This model, with what it can still do of what was chosen before. */
export const able = (m: Offered, c: Choice | null | undefined): Choice => ({ ...m.ref, ...(c?.effort && m.efforts.includes(c.effort) ? { effort: c.effort } : {}), ...(c?.fast && m.fast ? { fast: true } : {}) })
/** Undefined if there is nothing to choose, or it doesn't say what it does by itself. */
export const effortOf = (m: Offered | undefined, c: Choice | null): Effort | undefined => (m?.efforts.length ? able(m, c).effort ?? m.effort : undefined) ?? undefined
export const fastOf = (m: Offered | undefined, c: Choice | null): boolean => !!m && !!able(m, c).fast

const costs = (f: Fast): string => f.costs === "price" ? `Quicker answers. About ${f.times} times the price` : f.costs === "plan" ? "Quicker answers. Uses up the plan sooner" : "Quicker answers. Paid from usage credits"

/** The same steps, small, for what isn't being changed. Off has none filled. */
export function Level({ of: m, effort }: { of: Offered; effort: Effort | undefined }) {
  const steps = m.efforts.filter((e) => e !== "off"), to = steps.findIndex((e) => e === effort)
  return <span className="level" aria-hidden="true">{steps.map((e, i) => <i key={e} style={{ height: Math.round(4 + (9 * i) / Math.max(1, steps.length - 1)) }} data-on={i <= to || undefined} />)}</span>
}

export function Tune({ of: m, choice, onChange }: { of: Offered; choice: Choice; onChange: (c: Choice) => void }) {
  const group = useRef<HTMLDivElement>(null), about = useId(), { effort: picked } = able(m, choice), now = effortOf(m, choice), fast = fastOf(m, choice), own = picked !== undefined && picked !== m.effort
  const steps = m.efforts.filter((e) => e !== "off"), part = (e: Effort) => steps.findIndex((x) => x === e), to = now ? part(now) : -1
  const set = (effort: Effort | undefined, fast: boolean) => onChange({ ...m.ref, ...(effort ? { effort } : {}), ...(fast ? { fast: true } : {}) })
  // Pressing what it does by itself isn't a choice: if its provider changes that one day, this chat goes along.
  return <div className="tune">
    {m.efforts.length > 0 ? <div>
      <div className="tune-top"><b>Effort</b><span className="muted small">{own ? m.effort ? `Default is ${names[m.effort].toLowerCase()}` : "" : m.effort ? "Its default" : "Left to the model"}</span>
        {own && <button type="button" className="text-button" onClick={() => { set(undefined, fast); group.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus() }}>Use its default</button>}</div>
      <div className="efforts" role="radiogroup" aria-label="Effort" aria-describedby={m.guessed ? about : undefined} ref={group} onKeyDown={arrows}>
        {m.efforts.map((e, i) => <button key={e} type="button" className="step" role="radio" aria-label={names[e]} aria-checked={e === now} tabIndex={e === now || (!i && !m.efforts.some((x) => x === now)) ? 0 : -1} data-off={e === "off" || undefined} onClick={() => set(e === m.effort ? undefined : e, fast)}>
          <i><u data-on={(e !== "off" && part(e) <= to) || undefined} style={{ "--part": `${Math.round((100 * part(e)) / Math.max(1, steps.length - 1))}%` } as CSSProperties} /></i><span>{short[e] ?? names[e]}</span></button>)}
      </div>
      {m.guessed && <p className="muted small" id={about}>Fenir can’t tell which of these it has. If one doesn’t work, choose another.</p>}
    </div> : <p className="muted small">{m.name} has no effort setting.</p>}
    {m.fast && <button type="button" className="fast" role="switch" aria-checked={fast} onClick={() => set(picked, !fast)}><Icon name="bolt" size={20} /><span><b>Fast mode</b><small>{costs(m.fast)}</small></span><i className="knob" /></button>}
  </div>
}
