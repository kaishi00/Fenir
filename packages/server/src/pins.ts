// The models a person keeps at hand, each with the way they last had it answer.
import type { Choice, Update } from "@fenir/protocol"
import type { Access, Server } from "./storage.ts"

export interface Pins {
  /** The one that was pinned last at the end. Also those that can't be used now. */
  list(a: Access): Choice[]
  set(a: Access, choice: Choice, on: boolean): Choice[]
  /** They now have it answer this way, for a chat or a bot. */
  used(a: Access, choice: Choice | null): void
  /** Its account is gone. */
  forget(a: Access, account: string): void
}
type Row = { account: string; model: string; effort: Choice["effort"] | null; fast: number }

/** `tell`: says to a person's apps which they are now. */
export function openPins(server: Server, tell: (person: string, u: Update) => void): Pins {
  const list = (a: Access) => (server.space(a).prepare("SELECT account, model, effort, fast FROM pins ORDER BY rowid").all() as Row[])
    .map(({ account, model, effort, fast }): Choice => ({ account, model, ...(effort ? { effort } : {}), ...(fast ? { fast: true } : {}) }))
  /** Runs it, and says so if that changed anything. */
  function change(a: Access, sql: string, ...values: (string | number | null)[]): Choice[] {
    const { changes } = server.space(a).prepare(sql).run(...values), pins = list(a)
    if (changes) tell(a.person, { kind: "pins", pins })
    return pins
  }
  const how = (c: Choice) => [c.effort ?? null, Number(c.fast ?? false)]
  return {
    list,
    set: (a, c, on) => on ? change(a, "INSERT INTO pins (account, model, effort, fast) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", c.account, c.model, ...how(c))
      : change(a, "DELETE FROM pins WHERE account = ? AND model = ?", c.account, c.model),
    used(a, c) { if (c) change(a, "UPDATE pins SET effort = ?1, fast = ?2 WHERE account = ?3 AND model = ?4 AND (effort IS NOT ?1 OR fast <> ?2)", ...how(c), c.account, c.model) },
    forget(a, account) { change(a, "DELETE FROM pins WHERE account = ?", account) },
  }
}
