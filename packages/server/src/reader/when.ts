// When a chat gets a summary, and when that takes the place of what it covers.
// It only decides, from numbers that it is given: no database, no network, no clock.

const minute = 60_000
/** Without a cache that would run out, a chat counts as quiet after this. */
const quietMs = 3 * minute
/** What can be cached at all differs by model. All of them cache more than this. */
const surelyCached = 5000

/** What is known of a model. `cache`: how long its provider keeps what it has read, and the share of the full price that reading it again costs. */
export type Known = { context?: number | null | undefined; cache?: { seconds: number; cost: number } | undefined }
/** A model's own numbers, all in tokens but the last two. Nothing else in the code names a size for this. */
export type Limits = {
  /** The model's window, less what stays free for the answer. */
  room: number
  /** From this much without a summary, one pays for itself. */
  worthAt: number
  /** What stays word for word, at most. The last exchange always does, whole. */
  keep: number
  /** How long a summary gets, at most. */
  most: number
  /** How long the provider keeps what it has read. 0: not at all, or nobody knows. */
  cacheMs: number
  /** What reading that again costs, as a share of the full price. 1: no discount. */
  cached: number
}
/** A request of a chat, as its provider counted it. `began`: a fingerprint of all that stood in front. `cached`: null if the provider didn't say. */
export type Past = { chat: string | null; began: string | null; started: number; ended: number; input: number; cached: number | null }

/** Tokens that stay free for the answer. */
export const forAnswer = (context: number) => Math.min(8192, Math.floor(context / 4))

/** Whether the last two requests that should have found something in the cache found nothing. `past`: the newest first. */
function losesCache(past: Past[], cacheMs: number): boolean {
  const found: number[] = []
  for (const [i, r] of past.entries()) {
    const before = past.slice(i + 1).find((p) => p.chat === r.chat)
    if (!before || r.began === null || before.began !== r.began || before.input < surelyCached || r.started - before.ended > cacheMs || r.cached === null) continue
    if (found.push(r.cached) === 2) break
  }
  return found.length === 2 && found.every((n) => n === 0)
}

/** `past`: this model's last requests. What the provider reports counts for more than what is known of it. */
export function limits({ context, cache }: Known, past: Past[] = []): Limits {
  const room = context ? context - forAnswer(context) : 32_000, cacheMs = (cache?.seconds ?? 0) * 1000
  const has = cacheMs > 0 && !losesCache(past, cacheMs)
  return {
    room, worthAt: Math.min(30_000, Math.floor(room / 4)), keep: Math.min(8000, Math.floor(0.15 * room)), most: Math.min(2000, Math.floor(room / 8)),
    cacheMs: has ? cacheMs : 0, cached: has ? cache!.cost : 1,
  }
}

/** A chat as the reader finds it. */
export type State = {
  /** What its next request takes with the newest summary, also if that isn't in use yet. More than there is room for: it may be any number above. */
  size: number
  /** What came after the newest summary, and how much of that doesn't have to stay word for word. */
  fresh: number; toCover: number
  /** The largest exchange, with all that tools gave in it. */
  largest: number
  /** How much the summary that waits covers beyond the one in use. Null: none waits. */
  waiting: number | null
  /** When its last answer ended. Null while one is being written. */
  quietSince: number | null
}
/** From when on a summary should be made. 0: at once. Null: not as it is now. */
export function dueAt(l: Limits, c: State): number | null {
  if (c.toCover <= 0) return null
  if (c.size > 0.8 * l.room) return 0
  const enough = c.toCover >= l.worthAt / 4
  // One that waits takes over before the room runs out. So a newer one is only made once there is as much again to cover.
  if (c.waiting === null ? enough && (c.size >= 0.6 * l.room || l.room - c.size < 2 * c.largest) : false) return 0
  if (c.quietSince === null || !(c.waiting === null ? enough && c.fresh >= l.worthAt : c.toCover >= Math.max(l.worthAt, c.waiting))) return null
  return c.quietSince + Math.min(quietMs, l.cacheMs ? l.cacheMs / 2 : Infinity)
}

/**
 * Whether the summary that waits takes over with the next request. `now`: what that takes without it, and `then`: with
 * it. `idleMs`: since the last request. `changed`: what stands in front isn't what the provider read then.
 */
export function takesOver(l: Limits, o: { now: number; then: number; idleMs: number; changed: boolean; inAnswer: boolean }): boolean {
  if (o.now > l.room) return true // or messages would be left out that the summary has
  if (o.inAnswer || o.then >= o.now || o.then > 0.8 * l.room) return false
  return o.now > 0.8 * l.room || o.changed || o.idleMs > l.cacheMs || o.then + 4 * o.then * l.cached < 5 * o.now * l.cached
}

/** When to try again after so many that failed, from the end of the last. */
export const againAfter = (tries: number): number => [10 * minute, 60 * minute][tries - 1] ?? 24 * 60 * minute
