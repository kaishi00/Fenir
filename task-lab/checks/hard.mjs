// The hidden checks for the harder group, run like run.mjs.
import assert from "node:assert/strict"; import path from "node:path"; import { pathToFileURL } from "node:url"
const [, , dir, name] = process.argv, eq = assert.deepEqual, err = (code, at) => ({ ok: false, error: { code, at } })
const tx = (date, payee, cents, kind = "payment", category = null, n = 1) => ({ id: `${date}-${n}`, date, payee, cents, kind, category })
const all = {
  filter: ({ compile: f }) => {
    const t = [tx("2026-05-03", "REWE Markt", -6000, "payment", "groceries"), tx("2026-05-31", "Miete", -70000, "payment", "Rent"), tx("2026-06-01", 'Bar "Zum \\ Eck"', -1250), tx("2025-12-31", "Chef", 300000, "income", "pay")], hits = (s) => { const r = f(s); assert.ok(r.ok, `${s}: ${JSON.stringify(r)}`); return t.flatMap((x, i) => (r.value(x) ? [i] : [])) }
    return {
      "the example": () => eq(hits('amount < -50,00 and (payee ~ "rewe" or not category = groceries)'), [0, 1]),
      "not, and, or": () => { eq(hits("kind = income or kind = payment and amount < -100"), [1, 3]); eq(hits("not kind = income and amount > -100"), [0, 2]); eq(hits("not not kind = income"), [3]) },
      "side by side means and, in any case": () => { eq(hits("KIND = Payment Amount > -100"), [0, 2]); eq(hits("kind = payment NOT category = none OR kind = income"), [0, 1, 3]) },
      "dates within a month and a year": () => { eq(hits("date = 2026-05"), [0, 1]); eq(hits("date <= 2026-05"), [0, 1, 3]); eq(hits("date > 2026-05"), [2]); eq(hits("date != 2026"), [3]); eq(hits("date >= 2026-05-31"), [1, 2]) },
      "none, and texts in quotes": () => { eq(hits("category = none"), [2]); eq(hits('category = "none"'), []); eq(hits("category != rent"), [0, 2, 3]); eq(hits('payee ~ "\\"zum \\\\"'), [2]) },
      "amounts": () => { eq(hits("amount = 3.000,00"), [3]); eq(hits("amount=-12,50"), [2]); eq(hits("amount >= 3000"), [3]) },
      "empty fits all": () => { eq(hits(""), [0, 1, 2, 3]); eq(hits("   "), [0, 1, 2, 3]) },
      "where it is wrong": () => { for (const [s, at] of [["amount <", 8], ["amount < abc", 9], ["amount ~ 5", 7], ["(kind = income", 14], ["kind = income)", 13], ["kind = income or", 16], ["foo = 1", 0], ['payee = "abc', 8], ["date = 2026-13", 7], ["and kind = income", 0]]) eq(f(s), err("syntax", at), s) },
    }
  },
  merge: ({ merge: f }) => ({
    "the same isn't counted twice": () => eq(f([tx("2026-05-03", "Rewe", -100, "payment", "food")], [tx("2026-05-03", "REWE", -100, "payment", null, 7)]), [tx("2026-05-03", "Rewe", -100, "payment", "food")]),
    "two coffees": () => eq(f([tx("2026-05-03", "Cafe", -300, "payment", "a", 1)], [tx("2026-05-03", "Cafe", -300, "payment", "b", 1), tx("2026-05-03", "Cafe", -300, "payment", "c", 2)]).map((t) => [t.id, t.category]), [["2026-05-03-1", "a"], ["2026-05-03-2", "c"]]),
    "more known than fresh": () => eq(f([1, 2, 3].map((n) => tx("2026-05-03", "Cafe", -300, "payment", null, n)), [tx("2026-05-03", "Cafe", -300)]).length, 3),
    "the smallest free number": () => eq(f([tx("2026-05-03", "a", -1, "payment", null, 1), tx("2026-05-03", "b", -1, "payment", null, 3)], [tx("2026-05-03", "c", -1, "payment", null, 3)]).map((t) => t.id + t.payee), ["2026-05-03-1a", "2026-05-03-2c", "2026-05-03-3b"]),
    "numbers as numbers": () => eq(f([tx("2026-05-03", "a", -1, "payment", null, 10), tx("2026-05-03", "b", -1, "payment", null, 9)], []).map((t) => t.id), ["2026-05-03-9", "2026-05-03-10"]),
    "a refund isn't a payment": () => eq(f([tx("2026-05-03", "a", 100, "refund")], [tx("2026-05-03", "a", 100, "income", null, 2)]).length, 2),
    "nothing twice within known, either way round": () => eq(f([], [tx("2026-05-04", "a", -1), tx("2026-05-03", "a", -1)]).map((t) => t.date), ["2026-05-03", "2026-05-04"]),
    "changes nothing": () => { const a = Object.freeze([Object.freeze(tx("2026-05-04", "a", -1)), Object.freeze(tx("2026-05-03", "b", -1))]); eq(f(a, Object.freeze([Object.freeze(tx("2026-05-04", "c", -1))])).length, 3); eq(a[0].date, "2026-05-04") },
  }),
  settle: ({ settle: f }) => {
    const check = (b, n) => { const t0 = performance.now(), r = f(b); assert.ok(performance.now() - t0 < 2000, "too slow"); assert.ok(r.ok, JSON.stringify(r)); const left = { ...b }; for (const p of r.value) { assert.ok(p.cents > 0 && p.from !== p.to); left[p.from] += p.cents; left[p.to] -= p.cents } assert.ok(Object.values(left).every((x) => x === 0), "not at 0"); assert.equal(r.value.length, n); eq(r.value, r.value.toSorted((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1))) }
    return {
      "two people": () => eq(f({ Ana: 500, Ben: -500 }), { ok: true, value: [{ from: "Ben", to: "Ana", cents: 500 }] }),
      "nobody owes": () => { eq(f({}), { ok: true, value: [] }); eq(f({ a: 0, b: 0 }), { ok: true, value: [] }) },
      "one pays two": () => check({ a: 300, b: 200, c: -500 }, 2),
      "the fewest, where the largest first isn't": () => check({ a: 700, b: 600, c: 500, d: -900, e: -400, f: -500 }, 4),
      "groups of three": () => check({ a: 10, b: 20, c: -30, d: 7, e: 8, f: -15, g: 100, h: -60, i: -40 }, 6),
      "twelve in time": () => check({ a: 11, b: 13, c: -24, d: 101, e: 103, f: -204, g: 1009, h: 1013, i: -2022, j: 10007, k: 10009, l: -20016 }, 8),
      "says what is wrong": () => { eq(f({ a: 1.5, b: -1.5 }), err("bad-balance", "a")); eq(f({ a: 1 }), err("not-even", null)); eq(f({ a: "1", b: -1 }), err("bad-balance", "a")) },
      "changes nothing": () => { const b = Object.freeze({ a: 5, b: -5 }); f(b); eq(b, { a: 5, b: -5 }) },
    }
  },
  dates: ({ nextDates: f }) => ({
    "weeks from the start": () => eq(f({ every: 2, unit: "week", start: "2026-05-04" }, "2026-05-10", 3), { ok: true, value: ["2026-05-18", "2026-06-01", "2026-06-15"] }),
    "the 31st in short months": () => eq(f({ every: 1, unit: "month", start: "2026-01-31" }, "2026-01-01", 4).value, ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]),
    "a leap year, over the end of a year": () => eq(f({ every: 3, unit: "month", start: "2027-11-30" }, "2027-12-01", 2).value, ["2028-02-29", "2028-05-30"]),
    "a day before the start": () => eq(f({ every: 2, unit: "month", start: "2026-05-20", day: 5 }, "2026-05-01", 2).value, ["2026-07-05", "2026-09-05"]),
    "workdays and free days": () => { eq(f({ every: 1, unit: "month", start: "2026-05-01", day: 1, workday: "after", free: ["2026-05-01", "2026-05-04"] }, "2026-05-01", 2).value, ["2026-05-05", "2026-06-01"]); eq(f({ every: 1, unit: "month", start: "2026-05-01", day: 31, workday: "before" }, "2026-05-01", 1).value, ["2026-05-29"]) },
    "decided after it was moved": () => { eq(f({ every: 1, unit: "month", start: "2026-05-01", day: 31, workday: "before" }, "2026-05-30", 1).value, ["2026-06-30"]); eq(f({ every: 1, unit: "month", start: "2026-05-01", day: 31, workday: "after" }, "2026-06-01", 1).value, ["2026-06-01"]); eq(f({ every: 1, unit: "week", start: "2026-05-02", workday: "before" }, "2026-05-01", 1).value, ["2026-05-08"]) },
    "what is wrong, in order": () => { const r = { every: 1, unit: "week", start: "2026-05-04" }; eq(f({ ...r, every: 0, unit: "x" }, "x", -1), err("bad-rule", "every")); eq(f({ ...r, day: 32 }, "x", 1), err("bad-rule", "day")); eq(f({ ...r, free: ["2026-02-30"] }, "x", 1), err("bad-rule", "free")); eq(f(r, "2026-02-30", 1), err("bad-from", null)); eq(f(r, "2026-05-04", 1.5), err("bad-count", null)) },
    "none, and nothing thrown": () => { eq(f({ every: 1, unit: "week", start: "2026-05-04" }, "2026-05-04", 0), { ok: true, value: [] }); eq(f(null, "2026-05-04", 1), err("bad-rule", "every")) },
  }),
}
const out = {}; let m, why, cases = {}
try { m = await import(pathToFileURL(path.join(dir, "src", `${name}.js`)).href) } catch (e) { why = String(e.message).slice(0, 200) }
try { cases = all[name](m ?? {}) } catch {}
for (const [k, f] of Object.entries(cases)) try { if (!m) throw new Error(why); f(); out[k] = true } catch (e) { out[k] = String(e.message).replace(/\s+/g, " ").slice(0, 160) }
console.log(JSON.stringify(out))
