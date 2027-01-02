// The thread that looks through a long text, or makes a short one of what a command printed.
import type { Gap } from "@fenir/protocol"
import { shorten } from "../shorten.ts"
import type { Db } from "../storage.ts"
import { answer } from "../threads.ts"
import { find, type Asked, type Found } from "./find.ts"
import { restIn, type AskedRest, type Rest } from "./rest.ts"
import { findLines, type AskedLines, type FoundLines } from "./lines.ts"

/** `short`: the ID of a saved output, for a model that has room for `bytes`. */
export type Shorten = { short: string; code: string; bytes: number }

/** Null if it is gone. */
function restOf(db: Db, ask: AskedRest): Rest | null {
  const r = db.prepare("SELECT gap FROM long WHERE id = ? AND kind = 'output' AND whole = 1").get(ask.rest) as { gap: string | null } | undefined
  return r ? restIn(db.prepare("SELECT at, text FROM pieces WHERE long = ? ORDER BY at").all(ask.rest) as { at: number; text: string }[], r.gap === null ? undefined : JSON.parse(r.gap) as Gap, ask) : null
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
