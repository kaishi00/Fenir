// What a bot means to come back to by itself.
import { id, integer, list, object, oneOf, text } from "./parse.ts"

export const followStates = ["open", "told", "resolved", "dismissed", "expired"] as const
/**
 * `quote`: the words in `message` that it is about. `look`: what the bot wants to check, `known`: what it knows by now, and `told`: what the person heard of it already.
 * `earliest`: from when on a look makes sense, and `exact`: whether that is a time and not only a day. `latest`: until when it helps. `next`: when the bot looks, and
 * `looked`: when it did last. `version`: goes up with each change. "told": it stays open, and comes up again only with something new.
 */
export type Follow = {
  id: string; bot: string; chat: string; message: string; quote: string; what: string; why: string; look: string; known: string; told: string
  earliest: number | null; exact: boolean; latest: number | null; next: number | null; looked: number | null
  state: (typeof followStates)[number]; version: number; created: number; closed: number | null
}
/** `on`: whether this bot follows up by itself. */
export type Follows = { on: boolean; follows: Follow[] }

const or = (x: unknown, what: string): number | null => (x === null || x === undefined ? null : integer(x, what))
export function parseFollow(x: unknown): Follow {
  const f = object(x, "follow")
  return {
    id: id(f.id), bot: id(f.bot, "bot"), chat: id(f.chat, "chat"), message: id(f.message, "message"),
    quote: text(f.quote, "quote"), what: text(f.what, "what"), why: text(f.why, "why"), look: text(f.look, "look"), known: text(f.known, "known"), told: text(f.told, "told"),
    earliest: or(f.earliest, "earliest"), exact: f.exact === true, latest: or(f.latest, "latest"), next: or(f.next, "next"), looked: or(f.looked, "looked"),
    state: oneOf(f.state, "state", followStates), version: integer(f.version, "version"), created: integer(f.created, "created"), closed: or(f.closed, "closed"),
  }
}
export const parseFollows = (x: unknown): Follows => { const o = object(x, "answer"); return { on: o.on === true, follows: list(o.follows, "follows", parseFollow) } }
