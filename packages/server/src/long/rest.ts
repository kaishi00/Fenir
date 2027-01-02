// What a command printed after a place that its bot was told while it ran, in what was saved of it.
import type { Gap } from "@fenir/protocol"

/** `rest`: the ID of a saved output, of which a model knows the first `after` of `total` bytes, as they were printed. */
export type AskedRest = { rest: string; after: number; total: number; bytes: number }
/** `exact`: it begins right there. Else perhaps earlier, see below. `next`: the piece where the rest goes on. `gap`: what was never kept. */
export type Rest = { text: string; exact: boolean; next?: number; gap?: Gap }

/** At most so many bytes longer can a text have become, of which this is what Unicode's normal form made. Nothing else makes one longer: marks that were one sign with their letter and are signs of their own now, and a few Chinese characters that take four bytes in place of three. The test tries all of Unicode. */
export const longerBy = (text: string): number => Buffer.byteLength(text.match(/\p{M}+/gu)?.join("") ?? "") + (text.match(/[\u{20000}-\u{3ffff}]/gu)?.length ?? 0)

/**
 * A place counts bytes as they were printed. What is saved has no colors and no lines that were written over, and some
 * letters take other bytes there, and nobody noted where. So this begins as much earlier as all of that could make.
 * It never leaves out anything that the model doesn't know, and would rather repeat some.
 */
export function restIn(pieces: { at: number; text: string }[], gap: Gap | undefined, { after, total, bytes }: Omit<AskedRest, "rest">): Rest {
  const text = pieces.map((p) => p.text).join(""), all = Buffer.from(text), missing = gap?.bytes ?? 0
  // The line in place of what is missing.
  const lines = gap ? text.split("\n") : [], line = gap?.from === undefined ? lines.indexOf("[…]") : gap.from - 1, mark = lines[line] === "[…]" ? Buffer.byteLength("[…]\n") : 0
  const cut = mark ? Buffer.byteLength(lines.slice(0, line).map((l) => `${l}\n`).join("")) : 0
  const longer = 2 * (text.match(/\ufffd/g)?.length ?? 0) + longerBy(text) // a byte that is no letter became three
  const gone = Math.max(0, total - missing - (all.length - mark) + longer)
  let at = Math.max(0, after - gone)
  if (gap && at >= cut) at = Math.max(cut, after - missing - gone + mark)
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
