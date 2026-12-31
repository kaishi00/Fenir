// The thread that looks through a long text, or makes a short one of what a command printed.
import { notKept, type Gap } from "@fenir/protocol"
import { shorten } from "../shorten.ts"
import type { Db } from "../storage.ts"
import { answer } from "../threads.ts"
import { find, type Asked, type Found } from "./find.ts"

/** `short`: the ID of a saved output, for a model that has room for `bytes`. */
export type Shorten = { short: string; code: string; bytes: number }

/** Null if it is gone. */
function shortened(db: Db, { short, code, bytes }: Shorten): string | null {
  const r = db.prepare("SELECT gap FROM long WHERE id = ? AND kind = 'output' AND whole = 1").get(short) as { gap: string | null } | undefined
  if (!r) return null
  const text = db.prepare("SELECT text FROM pieces WHERE long = ? ORDER BY at").all(short).map((p) => p.text as string).join(""), gap = r.gap === null ? undefined : JSON.parse(r.gap) as Gap
  return shorten(gap ? text.replace(`[Fenir] ${notKept(gap)}\n`, "") : text, { code, gap, most: bytes })
}
answer((db, ask: Asked | Shorten): Found[] | string | null => ("short" in ask ? shortened(db, ask) : find(db, ask)))
