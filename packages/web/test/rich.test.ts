import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { nameDrawings, readChart } from "@fenir/protocol"
import { pieces } from "../src/chats/rich/colors.ts"
import { readChanges } from "../src/chats/rich/diff.ts"
import { order } from "../src/chats/rich/order.ts"
import { every, exact, inUnit, range, short, ticks } from "../src/chats/rich/scale.ts"
import { cells, formula, plain, sides, written } from "../src/chats/split.ts"

const all = new RegExp(written.source, "g"), found = (text: string) => [...text.matchAll(all)].map((m) => m.slice(1).find((g) => g !== undefined))

describe("what a bot draws with", { tags: ["chat.drawn"] }, () => {
  test("a formula is told from money, from names in a shell and from what is escaped", () => {
    assert.deepEqual(found("With $x$ and $a_1 + b$, \\(r = 2\\), \\[y\\] and $$z$$."), ["x", "a_1 + b", "r = 2", "y", "z"])
    assert.deepEqual(found("a$b$ $x$1"), [])
    for (const none of ["It costs $5 or $10.", "$HOME/$USER", "US$5 and US$6", "$ x $", "from $5-$10", "one \\$x$ two", "$5 a month\nand $6", "$5 `a$`"]) assert.deepEqual(found(none), [], none)
    assert.deepEqual(found("$\\$5 + x$"), ["\\$5 + x"])
  })

  test("a formula on lines of its own has an end, or is still being written", () => {
    assert.deepEqual(formula(["$$", "x", "= 2", "$$", "Then."], 0), { text: "x\n= 2", next: 4, whole: true })
    assert.deepEqual(formula(["\\[x\\]"], 0), { text: "x", next: 1, whole: true })
    assert.deepEqual(formula(["$$x"], 0), { text: "", next: 1, whole: false })
    assert.equal(formula(["$$x$$ is short."], 0), undefined)
    assert.equal(formula(["x"], 0), undefined)
  })

  test("a chart is read only if everything in it can be shown", () => {
    const good = { kind: "line", title: " Rain ", unit: "mm", x: ["Mon", "Tue"], series: [{ name: "Garden", y: [1, null] }] }, read = (more: object) => readChart(JSON.stringify({ ...good, ...more }))
    assert.deepEqual(read({}), { ...good, title: "Rain" })
    assert.deepEqual(read({ title: 1, unit: undefined }), { ...good, title: "", unit: "" })
    for (const bad of [{ kind: "pie" }, { x: [] }, { x: ["Mon"] }, { series: [] }, { series: [null] }, { series: [{ y: ["1", 2] }] }, { series: [{ y: [null, null] }] }, { kind: "points" }, { kind: "share", series: [{ y: [1, -1] }] }, { kind: "share", series: [{ y: [0, 0] }] },
      { series: Array(9).fill(good.series[0]) }, { x: Array(1001).fill(1), series: [{ y: Array(1001).fill(1) }] }]) assert.equal(read(bad), undefined, JSON.stringify(bad).slice(0, 80))
    for (const bad of ["", "{", "null", "[]", "1"]) assert.equal(readChart(bad), undefined)
  })

  test("the lines of a chart stand at round numbers around all of its own", () => {
    assert.deepEqual(ticks(0, 14), [0, 5, 10, 15])
    assert.deepEqual(ticks(-3, 7), [-5, -2.5, 0, 2.5, 5, 7.5])
    for (const [a, b] of [[0, 1], [0.001, 0.0042], [-5, -5], [0, 0], [98, 103], [1e9, 3e9], [-7, 1e6]] as const) { const t = ticks(a, b); assert.ok(t.length >= 2 && t.length <= 8 && t[0]! <= a && t.at(-1)! >= b, `${a} to ${b}: ${t}`) }
    assert.deepEqual([range([98, 103], false), range([98, 103], true), range([1, 9], false), range([-4, -1], true)], [[98, 103], [0, 103], [0, 9], [-4, 0]])
    assert.deepEqual([inUnit(1200, "$"), inUnit(-3, "€"), inUnit(12.345, "%"), inUnit(5, "mm"), inUnit(0.00123, ""), short(25_000, 30_000)], ["$1,200", "-€3", "12.35%", "5 mm", "0.00123", "25K"])
    for (const [a, b] of [[1e12, 1e12 + 1], [-1e15, 1e15], [1e-15, 2e-15]] as const) { const t = ticks(a, b); assert.ok(new Set(t).size === t.length && t.length > 1 && t[0]! <= a && t.at(-1)! >= b * (1 - 1e-9), `${t}`) }
    assert.deepEqual([exact(1.004), exact(1234.5678)], ["1.004", "1,234.5678"])
    assert.deepEqual([every(30, 100), every(90, 40)], [1, 3])
  })

  test("changes are read with and without their heads, and when they were counted wrong", () => {
    const [one, two] = readChanges("diff --git a/x.ts b/x.ts\nindex 1a..2b 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -1,9 +1,9 @@ f()\n a\n-b\n+c\n+d\ndiff --git a/y b/y\n--- /dev/null\n+++ b/y\n@@ -0,0 +1 @@\n+e")
    assert.deepEqual(one, { name: "x.ts", added: 2, removed: 1, lines: [{ is: "place", text: "Line 1, f()" }, { is: "same", text: "a" }, { is: "removed", text: "b" }, { is: "added", text: "c" }, { is: "added", text: "d" }] })
    assert.deepEqual([two!.name, two!.added, two!.removed], ["y", 1, 0])
    assert.deepEqual(readChanges("-old\n+new").map((f) => [f.name, f.added, f.removed]), [["", 1, 1]])
    // Its name can be only in the first line, and a change can be only to the file itself.
    assert.deepEqual(readChanges("diff --git a/x b/x\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\n@@ -10 +12 @@\n-c\n+d").map((f) => [f.name, f.added, f.lines[0]!.text]), [["x", 1, "Line 1"], ["y", 1, "Line 12"]])
    assert.deepEqual(readChanges("diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\ndiff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\ndiff --git a/a.png b/a.png\nindex 1a..2b 100644\nBinary files a/a.png and b/a.png differ").map((f) => [f.name, ...f.lines.map((l) => l.text)]),
      [["new.ts", "Was old.ts"], ["run.sh", "Its rights are now 100755"], ["a.png", "Not text, so its changes can’t be shown"]])
    assert.deepEqual(readChanges("-a\n\\ No newline at end of file\n+a")[0]!.lines.map((l) => l.text), ["a", "No line break at the end", "a"])
    assert.deepEqual(readChanges("--- a/q\n+++ b/q\n@@ -1,2 +1,2 @@\n same\n--- old\n+++ new\n@@ -10 +10 @@\n-x").map((f) => [f.name, f.added, f.removed]), [["q", 1, 2]])
    // A removed line that looks like a head is none.
    assert.deepEqual(readChanges("--- a/q\n+++ b/q\n@@ -1,2 +1 @@\n--- x\n same").map((f) => [f.name, f.removed]), [["q", 1]])
  })

  test("colored code has the same words as the code", () => {
    const code = "// a < b && \"c\"\nconst x = `<b>${1 + 2}</b>` // it's &amp;\n"
    assert.equal(pieces(code, "ts")!.map((p) => p.text).join(""), code)
    assert.ok(pieces(code, "ts")!.some((p) => p.is === "keyword" && p.text === "const"))
    assert.equal(pieces(code, "no-such-language"), undefined)
  })

  test("a column sorts by its numbers if it has only numbers, else by its words, and empty cells come last", () => {
    assert.deepEqual(order(["$3.20", "$11", "$2.50", "–"], false), [2, 0, 1, 3])
    assert.deepEqual(order(["$3.20", "$11", "$2.50", "–"], true), [1, 0, 2, 3])
    assert.deepEqual(order(["1,200 kg", "900 kg", "-5 kg"], false), [2, 1, 0])
    assert.deepEqual(order(["1,25", "2,5", "1.200,5"], true), [2, 1, 0])
    assert.deepEqual(order(["1,250", "900", "1,000,000.5"], false), [1, 0, 2])
    assert.deepEqual(order(["10.2.1", "9.12.0"], false), [1, 0])
    assert.deepEqual(order(["Item 10", "item 2", "Äpfel", ""], false), [2, 1, 0, 3])
    assert.deepEqual(order(["2026-01-10", "2025-12-31", "2026-01-02"], false), [1, 2, 0])
  })

  test("a table's rows, sides and words", () => {
    assert.deepEqual(cells("| a \\| b | c |"), ["a | b", "c"])
    assert.deepEqual(sides("| :-- | --: | :-: | --- |"), ["left", "right", "center", undefined])
    assert.equal(plain(nameDrawings("Look:\n\n```chart\n{\"kind\":\"bar\"}\n```\n\nThat is **all**.")), "Look: Chart That is all.")
    assert.equal(nameDrawings("~~~Mermaid\nflowchart LR"), "Diagram")
    for (const same of ["```constructor\nx\n```", "```chart-js\nx\n```", "````md\n```chart\n{}\n```\n````\nEnd"]) assert.equal(nameDrawings(same), same)
    assert.equal(nameDrawings("````chart\n```\n````\nEnd"), "Chart\nEnd")
  })
})
