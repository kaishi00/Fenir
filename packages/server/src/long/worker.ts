// The thread that looks through a long text, or makes a short one of what a command printed.
import type { Gap } from "@fenir/protocol"
import { shorten } from "../shorten.ts"
import type { Db } from "../storage.ts"
import { answer } from "../threads.ts"
import { find, type Asked, type Found } from "./find.ts"
import { findLines, type AskedLines, type FoundLines } from "./lines.ts"

/** `short`: the ID of a saved output, for a model that has room for `bytes`. */
export type Shorten = { short: string; code: string; bytes: number }

/** `rest`: the ID of a saved output, of which a model knows the first `after` of `total` bytes, as they were printed. */
export type AskedRest = { rest: string; after: number; total: number; bytes: number }
/** `exact`: it begins right there. Else earlier, since colors and lines that were written over aren't in what is saved, and nobody knows before which place. `next`: the piece where the rest goes on. `gap`: what was never kept. */
export type Rest = { text: string; exact: boolean; next?: number; gap?: Gap }

/** Null if it is gone. It never leaves out anything that the model doesn't know, and would rather repeat some. */
function restOf(db: Db, { rest, after, total, bytes }: AskedRest): Rest | null {
  const r = db.prepare("SELECT gap FROM long WHERE id = ? AND kind = 'output' AND whole = 1").get(rest) as { gap: string | null } | undefined
  if (!r) return null
  const pieces = db.prepare("SELECT at, text FROM pieces WHERE long = ? ORDER BY at").all(rest) as { at: number; text: string }[], text = pieces.map((p) => p.text).join(""), all = Buffer.from(text), gap = r.gap === null ? undefined : JSON.parse(r.gap) as Gap
  // The line in place of what is missing.
  const lines = gap ? text.split("\n") : [], line = gap?.from === undefined ? lines.indexOf("[…]") : gap.from - 1, mark = lines[line] === "[…]" ? "[…]\n" : "", cut = mark ? Buffer.byteLength(lines.slice(0, line).map((l) => `${l}\n`).join("")) : all.length
  const missing = gap?.bytes ?? 0, kept = total - missing, have = all.length - Buffer.byteLength(mark)
  const gone = Math.max(0, kept - have + 2 * (text.match(/\ufffd/g)?.length ?? 0)) // a byte that is no letter became three
  let at = Math.max(0, after - gone)
  if (mark && at >= cut) at = Math.max(cut, after - missing - gone + Buffer.byteLength(mark))
  at = Math.min(at, all.length)
  if (gone) at = at && all.lastIndexOf(10, at - 1) + 1
  while (at && ((all[at] ?? 0) & 0xc0) === 0x80) at--
  let end = Math.min(all.length, at + bytes)
  if (end < all.length) {
    const last = all.lastIndexOf(10, end - 1) + 1
    if (last > at + bytes / 2) end = last
    while (((all[end] ?? 0) & 0xc0) === 0x80) end--
  }
  let next: number | undefined
  if (end < all.length) for (let n = 0, i = 0; i < pieces.length; i++) { n += Buffer.byteLength(pieces[i]!.text); if (n > end) { next = pieces[i]!.at; break } }
  return { text: all.subarray(at, end).toString("utf8"), exact: !gone, ...(next === undefined ? {} : { next }), ...(gap ? { gap } : {}) }
}

/** Null if it is gone. */
function shortened(db: Db, { short, code, bytes }: Shorten): string | null {
  const r = db.prepare("SELECT gap FROM long WHERE id = ? AND kind = 'output' AND whole = 1").get(short) as { gap: string | null } | undefined
  if (!r) return null
  const text = db.prepare("SELECT text FROM pieces WHERE long = ? ORDER BY at").all(short).map((p) => p.text as string).join(""), gap = r.gap === null ? undefined : JSON.parse(r.gap) as Gap
  if (!gap) return shorten(text, { code, most: bytes })
  // The line in place of what is missing isn't one of the output's.
  const lines = text.split("\n"), at = gap.from === undefined ? lines.indexOf("[…]") : gap.from - 1
  if (lines[at] === "[…]") lines.splice(at, 1)
  return shorten(lines.join("\n"), { code, gap, most: bytes })
}
answer((db, ask: Asked | AskedLines | AskedRest | Shorten): Found[] | FoundLines | Rest | string | null => ("rest" in ask ? restOf(db, ask) : "short" in ask ? shortened(db, ask) : "lines" in ask ? findLines(db, ask) : find(db, ask)))
