// What a chat's next request is, and with which summary it begins.
import type { ModelRef } from "@fenir/protocol"
import { contextOf, type Fit, type For } from "../context.ts"
import type { Db } from "../storage.ts"
import { inUse, use, waiting } from "./summaries.ts"
import { limits, takesOver, type Known, type Limits, type Past } from "./when.ts"

/** A model's numbers, with what its last requests showed. */
export function limitsOf(db: Db, ref: ModelRef, known: Known): Limits {
  const past = known.cache && db.prepare(`SELECT chat, began, started, ended, input, cached FROM requests
    WHERE account = ? AND model = ? AND purpose = 'chat' AND counted = 'final' AND ended IS NOT NULL ORDER BY started DESC, rowid DESC LIMIT 50`).all(ref.account, ref.model) as Past[] | undefined
  return limits(known, past)
}

/** `summary`: the ID of the one it begins with. If one that waits takes over, that is saved, so call it only where the request is saved too. `before`: only the steps of `answering` before this one. */
export function nextOf(db: Db, chat: string, to: For, l: Limits, now: number, answering?: string, before?: number): Fit & { summary: string | null } {
  /** Whether an answer goes on. One that only waits for what is remembered hasn't sent anything. */
  const inAnswer = answering !== undefined && db.prepare("SELECT 1 FROM requests WHERE message = ?").get(answering) !== undefined
  let has = inUse(db, chat), ready = waiting(db, chat), fit = contextOf(db, chat, to, { answering, before, summary: has })
  if (ready) {
    const last = db.prepare("SELECT account, model, began, coalesce(ended, started) AS at FROM requests WHERE chat = ? AND purpose IN ('chat', 'summary') AND began IS NOT NULL AND counted <> 'none' ORDER BY started DESC, rowid DESC LIMIT 1").get(chat)
    const then = contextOf(db, chat, to, { answering, before, summary: ready }), changed = last?.began !== fit.began || last.account !== to.ref.account || last.model !== to.ref.model
    // Between two rounds, one that goes on just as the last one began needs no other beginning, and neither does one that still fits whole.
    if (!then.full && takesOver(l, { now: inAnswer && (!changed || fit.since === undefined) ? fit.estimate : fit.needs, then: then.needs, idleMs: last ? now - (last.at as number) : Infinity, changed, inAnswer })) {
      use(db, ready, now)
      return { ...then, summary: ready.id }
    }
  }
  // One that leaves no room for the message, as after a change to a much smaller model, isn't sent.
  if (fit.full && has) [has, fit] = [undefined, contextOf(db, chat, to, { answering, before })]
  return { ...fit, summary: has?.id ?? null }
}
