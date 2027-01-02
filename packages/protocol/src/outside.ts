// What happens outside of Fenir that bots can wait for, and what the settings show of it.
import { id, integer, list, object, oneOf, text } from "./parse.ts"

/** Where events come from that a person's bots can wait for. `kind`: "other" for anything that can send a web request. `address`: the end of the web address for it, which only who sends there should know. `signed`: only what is signed with `secret` counts. GitHub's always has to be. `asks`: Fenir asks GitHub itself about once a minute, while something waits for it. `last`: when something came the last time, in the last 30 days. */
export type EventSource = { id: string; name: string; kind: "github" | "other"; address: string; secret: string; signed: boolean; asks: boolean; last: number | null; created: number }
/** What is waited for outside. `what`: how the bot calls it. */
export type EventWait = { id: string; chat: string; what: string; since: number; until: number }
/** One that came, without what was in it. `kind`: null if nobody can wait for such a thing. `woke`: how many went on because of it. */
export type Arrival = { source: string; kind: string | null; about: string | null; at: number; woke: number }
export type Outside = { sources: EventSource[]; waits: EventWait[]; events: Arrival[] }

const orNull = <T,>(x: unknown, f: (x: unknown) => T): T | null => (x === null ? null : f(x))
export function parseSource(x: unknown): EventSource {
  const s = object(x, "source")
  return { id: id(s.id), name: text(s.name, "name"), kind: oneOf(s.kind, "kind", ["github", "other"] as const), address: text(s.address, "address"), secret: text(s.secret, "secret"), signed: s.signed === true, asks: s.asks === true, last: orNull(s.last, (v) => integer(v, "last")), created: integer(s.created, "created") }
}
export function parseOutside(x: unknown): Outside {
  const o = object(x, "answer")
  return {
    sources: list(o.sources, "sources", parseSource),
    waits: list(o.waits, "waits", (y) => { const w = object(y, "wait"); return { id: id(w.id), chat: id(w.chat), what: text(w.what, "what"), since: integer(w.since, "since"), until: integer(w.until, "until") } }),
    events: list(o.events, "events", (y) => { const e = object(y, "event"); return { source: id(e.source), kind: orNull(e.kind, (v) => text(v, "kind")), about: orNull(e.about, (v) => text(v, "about")), at: integer(e.at, "at"), woke: integer(e.woke, "woke") } }),
  }
}
