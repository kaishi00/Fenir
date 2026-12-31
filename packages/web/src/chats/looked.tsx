// What a bot looked up on the web, under its answer: how much in one line, which opens to the words that
// were sent and the pages that it read. Nothing here is loaded from those pages, no picture and no icon.
import type { Did } from "@fenir/protocol"
import { useId, useState } from "react"
import { Icon } from "../icon.tsx"
import { Slide } from "./slide.tsx"

type Web = Extract<Did, { kind: "web" }>
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`)
/** Such as "Searched once, read 3 pages". Empty if there was nothing. */
export function lookedUp({ searches: { length: s }, pages: { length: p } }: Web): string {
  const read = p && `${s ? "read" : "Read"} ${p === 1 ? "one page" : `${p} pages`}`
  return [s && `Searched ${times(s)}`, read].filter(Boolean).join(", ")
}
/** Where an address leads. Undefined if it isn't a page on the web, and then it can't be tapped. */
export const siteOf = (address: string): string | undefined => { const url = URL.canParse(address) ? new URL(address) : undefined; return url && /^https?:$/.test(url.protocol) ? url.host : undefined }

export function Looked({ of: d }: { of: Web }) {
  const [open, setOpen] = useState(false), id = useId(), said = lookedUp(d)
  if (!said) return null
  return <div className="looked">
    <button type="button" className="text-button small" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>{said}<Icon name="down" size={15} /></button>
    <Slide open={open} id={id}>{() => <div className="recap-in small">
      {d.searches.length > 0 && <section><h3 className="muted">What was sent</h3><ul>{d.searches.map(({ words }, i) => <li key={i} className={words === null ? "muted" : "sent"}>{words ?? "What it searched for was forgotten."}</li>)}</ul></section>}
      {d.pages.length > 0 && <section><h3 className="muted">What it read</h3><ul>{d.pages.map(({ title, address }, i) => {
        const site = siteOf(address)
        return <li key={i}>{site === undefined ? <span>{title || address}</span> : <><a href={address} target="_blank" rel="noopener noreferrer">{title || address}</a>{title && <span className="muted"> {site}</span>}</>}</li>
      })}</ul></section>}
    </div>}</Slide>
  </div>
}
