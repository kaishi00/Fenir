// Code, with its colors, and what stands above anything that a bot wrote as a block: what it is, and Copy.
import { memo, useMemo, useState, type ReactNode } from "react"
import { copy } from "../../copy.ts"
import { useLoaded } from "./load.ts"

export function CopyIt({ text, what }: { text: string | (() => Promise<boolean>); what: string }) {
  const [copied, setCopied] = useState(false)
  const take = async () => { if (await (typeof text === "string" ? copy(text) : text())) { setCopied(true); setTimeout(() => setCopied(false), 1500) } }
  return <button type="button" className="text-button small" onClick={() => void take()}>{copied ? "Copied" : "Copy"}<span className="unseen"> {what}</span></button>
}
export function Block({ name, text, children, more }: { name: ReactNode; text: string; children: ReactNode; more?: ReactNode }) {
  return <div className="code"><div className="code-top"><span>{name}</span><span className="code-does">{more}<CopyIt text={text} what="the code" /></span></div>{children}</div>
}

const lib = () => import("./colors.ts")
/** Past this, colors would take longer than a click may wait. */
const most = 30_000
/** Longer ones fold to `shows` lines. */
const long = 30, shows = 20
const Colored = memo(function Colored({ text, kind }: { text: string; kind: string }) {
  const colors = useLoaded("colors", lib), all = useMemo(() => colors?.pieces(text, kind), [colors, text, kind])
  return all ? <>{all.map((p, i) => (p.is ? <span key={i} data-is={p.is}>{p.text}</span> : p.text))}</> : text
})
/** `open`: it is still being written, so it has no colors yet and doesn't fold. */
export function Code({ kind, text, open }: { kind: string; text: string; open: boolean }) {
  const [whole, setWhole] = useState(false), lines = useMemo(() => text.split("\n"), [text]), folds = !open && lines.length > long, now = folds && !whole ? lines.slice(0, shows).join("\n") : text
  return <Block name={kind} text={text}>
    <pre tabIndex={0} role="region" aria-label={kind ? `Code, ${kind}` : "Code"}><code>{open || !kind || now.length > most ? now : <Colored text={now} kind={kind} />}</code></pre>
    {folds && <button type="button" className="text-button small more-lines" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? "Show less" : `Show all ${lines.length} lines`}</button>}
  </Block>
}
/** While a drawing is being written. It is drawn once, when it is complete. */
export const Coming = ({ what }: { what: string }) => <p className="drawing small muted">Drawing {what}</p>
