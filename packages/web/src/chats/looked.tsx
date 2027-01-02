// What a bot looked up on the web, for an answer from before its steps were kept: how much in one line, which opens to the words that
// were sent and the pages that it read. Nothing here is loaded from those pages, no picture and no icon.
import type { Did } from "@fenir/protocol"
import { useId, useState } from "react"
import { Icon } from "../icon.tsx"
import { Slide } from "./slide.tsx"

type Web = Extract<Did, { kind: "web" }>
export const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`)
/** Such as "Searched once, read 3 pages". Empty if there was nothing. */
export function lookedUp({ searches: { length: s }, pages: { length: p } }: Web): string {
  const read = p && `${s ? "read" : "Read"} ${p === 1 ? "one page" : `${p} pages`}`
  return [s && `Searched ${times(s)}`, read].filter(Boolean).join(", ")
}
/** Where an address leads. Undefined if it isn't a page on the web, and then it can't be tapped. */
export const siteOf = (address: string): string | undefined => {
  try { const url = new URL(address); return /^https?:$/.test(url.protocol) ? url.host : undefined } catch { return undefined }
}

export function Looked({ of: d }: { of: Web }) {
  const [open, setOpen] = useState(false), id = useId(), said = lookedUp(d)
  if (!said) return null
  return <div className="looked">
    <button type="button" className="text-button small" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{said}<Icon name="down" size={15} /></button>
    <Slide open={open} id={id}>{() => <Found of={d} />}</Slide>
  </div>
}

/** What was sent, and the pages. */
export const Found = ({ of: d }: { of: Web }) => <div className="recap-in small">
    {d.searches.length > 0 && <section><h3 className="muted">What was sent</h3><ul>{d.searches.map(({ words }, i) => <li key={i} className={words === null ? "muted" : "sent"}>{words ?? "What it searched for was forgotten."}</li>)}</ul></section>}
    {d.pages.length > 0 && <section><h3 className="muted">What it read</h3><ul>{d.pages.map(({ title, address }, i) => {
      const site = siteOf(address)
      return <li key={i}>{site === undefined ? <span>{title || address}</span> : <><a href={address} target="_blank" rel="noopener noreferrer">{title || address}</a>{title && <span className="muted"> {site}</span>}</>}</li>
    })}</ul></section>}
  </div>
