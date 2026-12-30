// When something comes, over clock changes, short months and a change of time zone.
import assert from "node:assert/strict"
import { test } from "node:test"
import { parseRepeat, type Repeat } from "@fenir/protocol"
import { clockIn, lastBy, momentInWords, nextAfter, repeatInWords, type When } from "../src/schedules/times.ts"

const ny = "America/New_York"
/** The first few, as a clock there shows them. */
function some(at: string, repeat: Repeat | null, n: number, zone = ny, from = "2026-01-01T00:00:00Z"): string[] {
  const all: string[] = [], w: When = { at, zone, repeat }
  for (let now = Date.parse(from), last: string | undefined; all.length < n;) {
    const next = nextAfter(w, now, last)
    if (next === undefined) break
    all.push(clockIn(next, zone))
    now = next
    last = clockIn(next, zone).slice(0, 10)
  }
  return all
}

test("the clock time stays over both changes of a year", { tags: ["remind.on-time"] }, () => {
  assert.deepEqual(some("2027-03-13T07:00", { unit: "day", every: 1 }, 3), ["2027-03-13T07:00", "2027-03-14T07:00", "2027-03-15T07:00"])
  assert.deepEqual(some("2027-11-06T07:00", { unit: "day", every: 1 }, 3), ["2027-11-06T07:00", "2027-11-07T07:00", "2027-11-08T07:00"])
  // 2:30 isn't there on March 14, and 1:30 comes twice on November 7.
  assert.deepEqual(some("2027-03-13T02:30", { unit: "day", every: 1 }, 3), ["2027-03-13T02:30", "2027-03-14T03:30", "2027-03-15T02:30"])
  assert.deepEqual(some("2027-11-06T01:30", { unit: "day", every: 1 }, 3), ["2027-11-06T01:30", "2027-11-07T01:30", "2027-11-08T01:30"])
  assert.equal(nextAfter({ at: "2027-11-07T01:30", zone: ny, repeat: null }, 0), Date.parse("2027-11-07T05:30:00Z"))
  assert.equal(nextAfter({ at: "2027-11-07T01:10", zone: ny, repeat: null }, Date.parse("2027-11-07T05:50:00Z")), Date.parse("2027-11-07T06:10:00Z")) // the second 1:10, when the first is over
  // Hours are counted as they pass.
  assert.deepEqual(some("2027-03-14T00:00", { unit: "minute", every: 120 }, 3), ["2027-03-14T00:00", "2027-03-14T03:00", "2027-03-14T05:00"])
})

test("weeks, months and years", { tags: ["remind.on-time"] }, () => {
  assert.deepEqual(some("2027-01-05T09:00", { unit: "week", every: 2 }, 3), ["2027-01-05T09:00", "2027-01-19T09:00", "2027-02-02T09:00"])
  // From a Wednesday on. The Monday of that week is over.
  assert.deepEqual(some("2027-01-06T09:00", { unit: "week", every: 1, days: [1, 3, 5] }, 4), ["2027-01-06T09:00", "2027-01-08T09:00", "2027-01-11T09:00", "2027-01-13T09:00"])
  assert.deepEqual(some("2027-01-31T09:00", { unit: "month", every: 1 }, 4), ["2027-01-31T09:00", "2027-02-28T09:00", "2027-03-31T09:00", "2027-04-30T09:00"])
  assert.deepEqual(some("2027-01-02T09:00", { unit: "month", every: 1, days: [1], nth: 1 }, 3), ["2027-01-04T09:00", "2027-02-01T09:00", "2027-03-01T09:00"])
  assert.deepEqual(some("2027-01-02T09:00", { unit: "month", every: 1, days: [5], nth: -1 }, 3), ["2027-01-29T09:00", "2027-02-26T09:00", "2027-03-26T09:00"])
  assert.deepEqual(some("2028-02-29T09:00", { unit: "year", every: 1 }, 5, ny).map((x) => x.slice(0, 10)), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"])
  assert.deepEqual(some("2027-01-05T09:00", { unit: "day", every: 3, until: "2027-01-11" }, 9), ["2027-01-05T09:00", "2027-01-08T09:00", "2027-01-11T09:00"])
  // Far from where it began, it is still the same days, and found at once.
  const far = performance.now()
  assert.equal(clockIn(nextAfter({ at: "1990-01-02T09:00", zone: ny, repeat: { unit: "week", every: 2 } }, Date.parse("2027-01-06T00:00:00Z"))!, ny), "2027-01-12T09:00")
  assert.ok(performance.now() - far < 100)
})

test("a trip gives it once a day", { tags: ["remind.zone"] }, () => {
  const w = { at: "2027-01-04T07:00", repeat: { unit: "day", every: 1 } } as const
  // It came at 7 in New York, which is 21:00 in Tokyo, and then goes by Tokyo.
  const came = nextAfter({ ...w, zone: ny }, Date.parse("2027-01-04T00:00:00Z"))!
  assert.equal(clockIn(nextAfter({ ...w, zone: "Asia/Tokyo" }, came, "2027-01-04")!, "Asia/Tokyo"), "2027-01-05T07:00")
  // Back again: 7 on January 5 in Tokyo was 17:00 on January 4 in New York.
  assert.equal(clockIn(nextAfter({ ...w, zone: ny }, Date.parse("2027-01-04T22:00:00Z"), "2027-01-05")!, ny), "2027-01-06T07:00")
})

test("of what was missed only the last counts", { tags: ["remind.on-time"] }, () => {
  const at = Date.parse("2027-01-04T12:00:00Z"), days = { at: "2027-01-04T07:00", zone: ny, repeat: { unit: "day", every: 1 } } as const, day = 86_400_000
  assert.deepEqual(lastBy(days, at, at + 10 * day + 1), { due: at + 10 * day, before: 10 })
  assert.deepEqual(lastBy(days, at, at), { due: at, before: 0 })
  const often = { ...days, repeat: { unit: "minute", every: 15 } } as const
  assert.deepEqual(lastBy(often, at, at + 365 * day), { due: at + 365 * day, before: 365 * 96 })
  assert.deepEqual(lastBy({ ...often, repeat: { ...often.repeat, until: "2027-01-04" } }, at, at + 5 * day), { due: Date.parse("2027-01-05T04:45:00Z"), before: 67 })
  assert.deepEqual(lastBy({ ...days, repeat: null }, at, at + day), { due: at, before: 0 })
})

test("what isn't a time or a repeat is refused, and models read the rest in words", () => {
  for (const at of ["2027-02-30T09:00", "2027-01-05T25:00"]) assert.throws(() => nextAfter({ at, zone: ny, repeat: null }, 0), /no such/)
  for (const bad of [{ unit: "minute", every: 14 }, { unit: "day", days: [1] }, { unit: "month", nth: 2 }, { unit: "month", nth: 0, days: [1] }, { unit: "week", days: [8] }, { unit: "hour" }, { unit: "day", until: "soon" }]) assert.throws(() => parseRepeat(bad), JSON.stringify(bad))
  assert.equal(repeatInWords({ unit: "week", every: 2, days: [2] }), "every 2 weeks on Tuesday")
  assert.equal(repeatInWords({ unit: "month", every: 1, days: [5], nth: -1, until: "2027-06-30" }), "every month on the last Friday until 2027-06-30")
  assert.equal(momentInWords(Date.parse("2027-01-08T20:00:00Z"), ny), "Friday, January 8, 2027 at 3:00 PM (America/New_York)")
})
