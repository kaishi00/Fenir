// When a summary is made and when it takes over, for made-up models. Each choice is here with its reason.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { againAfter, dueAt, limits, takesOver, type Limits, type Past, type State } from "../src/reader/when.ts"

const minute = 60_000, short = { context: 16_000 }, usual = { context: 200_000 }, long = { context: 1_000_000 }
const cache = (minutes: number, cost: number) => ({ cache: { seconds: 60 * minutes, cost } })
/** Quiet since 1000, with 40,000 tokens that no summary covers. */
const state = (o: Partial<State> = {}): State => ({ size: 41_000, fresh: 40_000, toCover: 32_000, largest: 1000, waiting: null, quietSince: 1000, ...o })
const next = (o: Partial<Parameters<typeof takesOver>[1]> = {}) => ({ now: 41_000, then: 11_000, idleMs: minute, changed: false, inAnswer: false, ...o })

describe("a model's own numbers", { tags: ["chat.long"] }, () => {
  test("follow its window", () => {
    const of = (known: Parameters<typeof limits>[0]) => { const { room, worthAt, keep, most } = limits(known); return [room, worthAt, keep, most] }
    assert.deepEqual(of(short), [12_000, 3000, 1800, 1500]) // a quarter of the room, 15% of it, an eighth of it
    assert.deepEqual(of(usual), [191_808, 30_000, 8000, 2000])
    assert.deepEqual(of(long), [991_808, 30_000, 8000, 2000])
    assert.deepEqual(of({}), [32_000, 8000, 4800, 2000]) // nobody said how much it takes
  })

  test("a cache that nobody knows of is none", () => {
    assert.deepEqual([limits(usual).cacheMs, limits(usual).cached], [0, 1])
    const l = limits({ ...usual, ...cache(5, 0.1) })
    assert.deepEqual([l.cacheMs, l.cached], [5 * minute, 0.1])
  })

  test("what the provider reports goes before what is known of it", () => {
    /** The newest first, a minute apart. */
    const past = (...cached: (number | null)[]): Past[] => cached.map((c, i) => ({ chat: "a", began: "x", started: (cached.length - i) * minute, ended: (cached.length - i) * minute + 1000, input: 20_000, cached: c }))
    const cacheMs = (p: Past[]) => limits({ ...usual, ...cache(5, 0.1) }, p).cacheMs
    assert.equal(cacheMs(past(0, 0, 0)), 0, "two that should have found it found nothing")
    assert.equal(cacheMs(past(0, 0)), 5 * minute, "the first of them had nothing to find")
    assert.equal(cacheMs(past(9000, 0, 0, 0)), 5 * minute, "it does again")
    assert.equal(cacheMs(past(null, null, null, null)), 5 * minute, "no count isn't none")
    assert.equal(cacheMs(past(0, null, 0, 0)), 0, "and is left out")
    assert.equal(cacheMs(past(0, 0, 0).map((p, i) => ({ ...p, began: `${i}` }))), 5 * minute, "each began with something else")
    assert.equal(cacheMs(past(0, 0, 0).map((p, i) => ({ ...p, chat: `${i}` }))), 5 * minute, "each was in another chat")
    assert.equal(cacheMs(past(0, 0, 0).map((p) => ({ ...p, input: 900 }))), 5 * minute, "too short to be kept at all")
    assert.equal(cacheMs(past(0, 0, 0).map((p) => ({ ...p, started: 10 * p.started, ended: 10 * p.started }))), 5 * minute, "too long ago")
  })
})

describe("a summary is made", { tags: ["chat.long"] }, () => {
  const l = limits(usual)
  test("when it pays and the chat is quiet, while the provider still has what it read", () => {
    assert.equal(dueAt(l, state()), 1000 + 3 * minute) // no cache that runs out
    assert.equal(dueAt(limits({ ...usual, ...cache(5, 0.1) }), state()), 1000 + 2.5 * minute) // half of five minutes
    assert.equal(dueAt(limits({ ...usual, ...cache(30, 0.1) }), state()), 1000 + 3 * minute) // half would be longer than it has to wait
    assert.equal(dueAt(l, state({ quietSince: null })), null) // an answer is being written, and there is room
    assert.equal(dueAt(l, state({ fresh: 29_000, toCover: 21_000, size: 30_000 })), null) // it doesn't pay yet
    assert.equal(dueAt(limits(short), state({ fresh: 3100, toCover: 1300, size: 4000, largest: 500 })), 1000 + 3 * minute) // for a small model it does
  })
  test("at once when the room runs short, also while an answer is written", () => {
    assert.equal(dueAt(l, state({ size: 120_000, quietSince: null })), 0) // over 60%
    assert.equal(dueAt(l, state({ size: 100_000, largest: 50_000, quietSince: null })), 0) // two more like the largest wouldn't fit
    assert.equal(dueAt(l, state({ size: 100_000, largest: 40_000, quietSince: null })), null)
    assert.equal(dueAt(l, state({ size: 120_000, toCover: 0 })), null) // all of it has to stay
    assert.equal(dueAt(l, state({ size: 120_000, fresh: 15_000, toCover: 7000, quietSince: null })), null) // too little to gain
    assert.equal(dueAt(l, state({ size: 160_000, toCover: 7000, quietSince: null })), 0) // over 80%, where any of it helps
  })
  test("again only once there is as much to cover as the one that waits covers", () => {
    assert.equal(dueAt(l, state({ waiting: 32_000, toCover: 31_000, fresh: 39_000 })), null)
    assert.equal(dueAt(l, state({ waiting: 32_000, toCover: 33_000 })), 1000 + 3 * minute)
    assert.equal(dueAt(l, state({ waiting: 100_000, toCover: 90_000, size: 130_000 })), null) // it takes over before the room runs out
    assert.equal(dueAt(l, state({ waiting: 100_000, toCover: 9000, size: 160_000 })), 0) // it can't any more
  })
  test("again after one that failed, later each time", () => {
    assert.deepEqual([1, 2, 3, 9].map((n) => againAfter(n) / minute), [10, 60, 1440, 1440])
  })
})

describe("a summary takes over", { tags: ["chat.long"] }, () => {
  const kept = (cost: number, minutes = 5, known = usual): Limits => limits({ ...known, ...cache(minutes, cost) })
  test("at once where reading again is no cheaper", () => {
    for (const known of [short, usual, long]) assert.equal(takesOver(limits(known), next({ now: 9000, then: 4000 })), true)
  })
  test("while the provider has what it read, only if five more messages come out cheaper", () => {
    assert.equal(takesOver(kept(0.1), next()), true) // 11,000 + 4 × 1,100 is less than 5 × 4,100
    assert.equal(takesOver(kept(0.1), next({ now: 25_000 })), false) // 15,400 and 12,500
    assert.equal(takesOver(kept(0.025), next()), false) // at a fortieth of the price: 12,100 and 5,125
    assert.equal(takesOver(kept(0.025, 5, long), next({ now: 100_000 })), true) // 12,100 and 12,500
  })
  test("once the discount is gone", () => {
    assert.equal(takesOver(kept(0.025), next({ idleMs: 6 * minute })), true)
    assert.equal(takesOver(kept(0.025, 30), next({ idleMs: 6 * minute })), false)
    assert.equal(takesOver(kept(0.025), next({ changed: true })), true) // another model or other instructions
  })
  test("under pressure, if it fits well itself", () => {
    const l = kept(0.025)
    assert.equal(takesOver(l, next({ now: 154_000, then: 120_000 })), true) // over 80%, and 135,000 against 19,250 says no
    assert.equal(takesOver(l, next({ now: 158_000, then: 155_000 })), false) // over 80% too: one that covers more is made
    assert.equal(takesOver(l, next({ now: 200_000, then: 155_000 })), true) // or messages would be left out that it has
    assert.equal(takesOver(l, next({ now: Infinity, then: 250_000 })), true)
  })
  test("inside an answer only if the next request wouldn't fit", () => {
    assert.equal(takesOver(limits(usual), next({ now: 190_000, inAnswer: true })), false)
    assert.equal(takesOver(limits(usual), next({ now: 192_000, inAnswer: true })), true)
  })
})
