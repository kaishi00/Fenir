// A table that one can sort by a column, and copy so that a spreadsheet or a letter takes it as one.
import { useRef, useState, type ReactNode } from "react"
import { copyTable } from "../../copy.ts"
import { useGlide } from "../../motion.ts"
import { CopyIt } from "./code.tsx"
import { order } from "./order.ts"

/** `linked`: a link is in it. */
export type Cell = { words: string; drawn: ReactNode; linked: boolean }
export type Side = "left" | "center" | "right" | undefined
/** `live`: it is still being written, so there is nothing to press yet. */
export function Table({ head, rows, sides, live }: { head: Cell[]; rows: Cell[][]; sides: Side[]; live: boolean }) {
  const [by, setBy] = useState<{ at: number; down: boolean }>(), body = useRef<HTMLTableSectionElement>(null), sorts = !live && rows.length > 1
  useGlide(body)
  const sorted = by && sorts ? order(rows.map((r) => r[by.at]?.words ?? ""), by.down) : rows.map((_, i) => i)
  // Up, down, and then as the bot wrote it.
  const press = (at: number) => setBy(by?.at !== at ? { at, down: false } : by.down ? undefined : { at, down: true })
  const sort = (k: number) => (sorts && by?.at === k ? (by.down ? "descending" : "ascending") : undefined)
  return <div className="table">
    <div className="wide" tabIndex={0} role="region" aria-label="Table"><table>
      <thead><tr>{head.map((c, k) => <th key={k} data-side={sides[k]} aria-sort={sort(k)}>{sorts && c.words ? <>{c.linked && c.drawn}<button type="button" className="sort" onClick={() => press(k)}>{c.linked ? <span className="unseen">Sort by {c.words}</span> : c.drawn}<i aria-hidden="true">{sort(k) === "descending" ? "↓" : "↑"}</i></button></> : c.drawn}</th>)}</tr></thead>
      <tbody ref={body}>{sorted.map((i) => <tr key={i} data-glide={i}>{rows[i]!.map((c, k) => <td key={k} data-side={sides[k]}>{c.drawn}</td>)}</tr>)}</tbody>
    </table></div>
    {!live && <div className="does"><CopyIt text={() => copyTable([head, ...sorted.map((i) => rows[i]!)].map((r) => r.map((c) => c.words)))} what="the table" /></div>}
  </div>
}
