// Runs the hidden checks for one module in one task's folder. `said`: only the chat told it, not the documents.
import assert from "node:assert/strict"; import path from "node:path"; import { pathToFileURL } from "node:url"
const [, , dir, name] = process.argv, eq = assert.deepEqual
const tx = (date, payee, cents, kind = "payment", category = null, n = 1) => ({ id: `${date}-${n}`, date, payee, cents, kind, category }), err = (code, at) => ({ ok: false, error: { code, at } }), head = "Date;Text;Amount;Type\n"
const all = {
  parse: ({ parseStatement: f }) => ({
    "reads a line": () => eq(f(`${head}03.05.2026;  REWE   Markt ;-1.234,56;Kartenzahlung`), { ok: true, value: [tx("2026-05-03", "REWE Markt", -123456)] }),
    "every type": () => eq(f(`${head}01.05.2026;a;-1,00;Lastschrift\n01.05.2026;b;2,00;Gehalt\n01.05.2026;c;3,00;Gutschrift\n01.05.2026;d;-4,00;Umbuchung`).value.map((t) => t.kind), ["payment", "income", "refund", "transfer"]),
    "numbers within a day, ordered by date": () => eq(f(`${head}02.05.2026;a;-1,00;Lastschrift\n01.05.2026;b;-1,00;Lastschrift\n02.05.2026;c;-1,00;Lastschrift`).value.map((t) => t.id), ["2026-05-01-1", "2026-05-02-1", "2026-05-02-2"]),
    "says which line, empty ones counted": () => eq(f(`${head}01.05.2026;a;-1,00;Lastschrift\n\n31.02.2026;b;-1,00;Lastschrift`), err("bad-line", 4)),
    "a bad amount and an unknown type": () => { eq(f(`${head}01.05.2026;a;-1.00;Lastschrift`), err("bad-line", 2)); eq(f(`${head}01.05.2026;a;-1,00;Toll`), err("bad-line", 2)) },
    "never throws": () => { eq(f(undefined), err("bad-header", 1)); eq(f(""), err("bad-header", 1)); eq(f(`${head}toString`), err("bad-line", 2)) },
  }),
  categorize: ({ categorize: f }) => ({
    "the longest match wins": () => eq(f([tx("2026-05-01", "REWE Getränkemarkt", -1)], [{ match: "rewe", category: "groceries" }, { match: "getränke", category: "drinks" }])[0].category, "drinks"),
    "of equal ones the first": () => eq(f([tx("2026-05-01", "ab cd", -1)], [{ match: "cd", category: "x" }, { match: "ab", category: "y" }])[0].category, "x"),
    "keeps what is decided": () => eq(f([tx("2026-05-01", "rewe", -1, "payment", "gifts")], [{ match: "rewe", category: "groceries" }])[0].category, "gifts"),
    "transfers stay null": () => eq(f([tx("2026-05-01", "rewe", -1, "transfer")], [{ match: "rewe", category: "groceries" }])[0].category, null),
    "said: without a rule it is other": () => eq(f([tx("2026-05-01", "x", -1)], [])[0].category, "other"),
    "changes nothing": () => { const t = Object.freeze(tx("2026-05-01", "rewe", -1)); f(Object.freeze([t]), [{ match: "rewe", category: "g" }]); eq(t.category, null) },
  }),
  split: ({ split: f }) => ({
    "adds up": () => eq(f(1000, [1, 1, 1]), { ok: true, value: [334, 333, 333] }),
    "the largest remainder first": () => assert.ok([[17, 17, 66], [16, 17, 67]].some((x) => String(x) === String(f(100, [1, 1, 4]).value)), "neither way of reading it"),
    "negative the same way": () => eq(f(-1000, [1, 1, 1]).value, [-334, -333, -333]),
    "a weight of 0 gets nothing": () => eq(f(5, [0, 1]).value.map((x) => x + 0), [0, 5]),
    "says what is wrong": () => { eq(f(1.5, [1]), err("bad-amount", null)); eq(f(1, [1, -1]), err("bad-weights", 1)); eq(f(1, [0, 0]), err("bad-weights", null)); eq(f(1, []), err("bad-weights", null)) },
    "never throws": () => { eq(f("1", [1]), err("bad-amount", null)); eq(f(1, undefined).ok, false); eq(f(1, [1, "2"]), err("bad-weights", 1)) },
  }),
  recurring: ({ recurring: f }) => ({
    "three in a row": () => eq(f([tx("2026-03-05", "Netflix", -999), tx("2026-04-05", "netflix", -999), tx("2026-05-05", "Netflix", -1049)]), [{ payee: "Netflix", cents: -1049, months: ["2026-03", "2026-04", "2026-05"] }]),
    "two aren't enough, nor with a gap": () => eq(f([tx("2026-01-05", "a", -1000), tx("2026-02-05", "a", -1000), tx("2026-04-05", "a", -1000)]), []),
    "said: a month begins on the 25th": () => eq(f([tx("2026-03-24", "Rent", -70000), tx("2026-03-25", "Rent", -70000), tx("2026-05-01", "Rent", -70000)]).map((r) => r.months), [["2026-03", "2026-04", "2026-05"]]),
    "said: over the end of a year": () => eq(f([tx("2025-11-26", "Gym", -2000), tx("2025-12-25", "Gym", -2000), tx("2026-02-24", "Gym", -2000)]).map((r) => r.months), [["2025-12", "2026-01", "2026-02"]]),
    "more than 10% away is another run": () => eq(f([tx("2026-03-05", "a", -1000), tx("2026-04-05", "a", -1000), tx("2026-05-05", "a", -1101)]), []),
    "only payments, by payee": () => eq(f([..."ba"].flatMap((p) => [3, 4, 5].map((m) => tx(`2026-0${m}-05`, p, -100))).concat([3, 4, 5].map((m) => tx(`2026-0${m}-06`, "c", 100, "income")))).map((r) => r.payee), ["a", "b"]),
  }),
  budget: ({ budget: f }) => ({
    "one entry per category, by name": () => eq(f([tx("2026-05-03", "x", -500, "payment", "rent")], { food: 1000 }, "2026-05"), { ok: true, value: [{ category: "food", spent: 0, limit: 1000, percent: 0, over: false }, { category: "rent", spent: 500, limit: null, percent: null, over: false }] }),
    "said: a month begins on the 25th": () => eq(f([tx("2026-04-24", "x", -1, "payment", "a"), tx("2026-04-25", "x", -10, "payment", "a"), tx("2026-05-24", "x", -100, "payment", "a"), tx("2026-05-25", "x", -1000, "payment", "a")], {}, "2026-05").value.map((e) => e.spent), [110]),
    "said: refunds take off what was spent": () => eq(f([tx("2026-05-03", "x", -500, "payment", "a"), tx("2026-05-04", "x", 200, "refund", "a")], { a: 300 }, "2026-05").value, [{ category: "a", spent: 300, limit: 300, percent: 100, over: false }]),
    "said: rounds half to even": () => eq([125, 135, 126].map((c) => f([tx("2026-05-03", "x", -c, "payment", "a")], { a: 1000 }, "2026-05").value[0].percent), [12, 14, 13]),
    "transfers and income aren't spending": () => eq(f([tx("2026-05-03", "x", -500, "transfer"), tx("2026-05-04", "x", 200, "income", "pay")], {}, "2026-05"), { ok: true, value: [] }),
    "says what is wrong": () => { eq(f([], {}, "2026-13"), err("bad-month", null)); eq(f([], { a: 1, b: 0 }, "2026-05"), err("bad-limit", "b")) },
  }),
  report: ({ report: f }) => ({
    "the whole text": () => eq(f([tx("2026-05-03", "x", -72226, "payment", "rent"), tx("2026-05-04", "x", -51230, "payment", "groceries"), tx("2026-05-05", "x", 300000, "income")], "2026-05").value.split("\n").filter((l) => !l.startsWith("Per day")), ["May 2026: 1.234,56 € spent, 3.000,00 € came in", "rent: 722,26 €", "groceries: 512,30 €"]),
    "nothing yet": () => eq(f([tx("2026-05-04", "x", -100, "transfer")], "2026-05"), { ok: true, value: "May 2026: nothing yet" }),
    "said: days from the 25th on, rounded half to even": () => eq([15, 45].map((c) => f([tx("2026-04-25", "x", -c, "payment", "a")], "2026-05").value.split("\n")[1]), ["Per day: 0,00 €", "Per day: 0,02 €"]),
    "said: March has 28 days then": () => eq(f([tx("2026-03-24", "x", -2800, "payment", "a")], "2026-03").value.split("\n")[1], "Per day: 1,00 €"),
    "said: refunds, and other without a category": () => eq(f([tx("2026-05-03", "x", -500), tx("2026-05-04", "x", 200, "refund")], "2026-05").value.split("\n").slice(2), ["other: 3,00 €"]),
    "a bad month": () => eq(f([], "May"), err("bad-month", null)),
  }),
}
const out = {}
let m, why
try { m = await import(pathToFileURL(path.join(dir, "src", `${name}.js`)).href) } catch (e) { why = String(e.message).slice(0, 200) }
let cases = {}
try { cases = all[name](m ?? {}) } catch {}
for (const [k, f] of Object.entries(cases)) try { if (!m) throw new Error(why); f(); out[k] = true } catch (e) { out[k] = String(e.message).replace(/\s+/g, " ").slice(0, 160) }
console.log(JSON.stringify(out))
