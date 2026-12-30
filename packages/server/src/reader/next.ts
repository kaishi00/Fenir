// What a chat's next request is, and with which summary it begins.
import type { ModelRef } from "@fenir/protocol"
import { contextOf, type Fit, type For, type With } from "../context.ts"
import type { Db } from "../storage.ts"
import { inUse, use, waiting } from "./summaries.ts"
import { limits, takesOver, type Known, type Limits, type Past } from "./when.ts"

/** A model's numbers, with what its last requests showed. */
export function limitsOf(db: Db, ref: ModelRef, known: Known): Limits {
  const past = known.cache && db.prepare(`SELECT chat, began, started, ended, input, cached FROM requests
    WHERE account = ? AND model = ? AND purpose = 'chat' AND counted = 'final' AND ended IS NOT NULL ORDER BY started DESC, rowid DESC LIMIT 50`).all(ref.account, ref.model) as Past[] | undefined
  return limits(known, past)
}

/** `summary`: the ID of the one it begins with. If one that waits takes over, that is saved, so call it only where the request is saved too. */
export function nextOf(db: Db, chat: string, to: For, l: Limits, now: number, answering?: string): Fit & { summary: string | null } {
  const has = inUse(db, chat), ready = waiting(db, chat), o: With = { answering, summary: has }, fit = contextOf(db, chat, to, o)
  if (ready) {
    const last = db.prepare("SELECT account, model, began, coalesce(ended, started) AS at FROM requests WHERE chat = ? AND purpose IN ('chat', 'summary') AND began IS NOT NULL AND counted <> 'none' ORDER BY started DESC, rowid DESC LIMIT 1").get(chat)
    const then = contextOf(db, chat, to, { ...o, summary: ready }), changed = last?.began !== fit.began || last.account !== to.ref.account || last.model !== to.ref.model
    if (takesOver(l, { now: fit.needs, then: then.needs, idleMs: last ? now - (last.at as number) : Infinity, changed, inAnswer: answering !== undefined })) {
      use(db, ready, now)
      return { ...then, summary: ready.id }
    }
  }
  return { ...fit, summary: has?.id ?? null }
}
