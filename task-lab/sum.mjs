// What each run took: node sum.mjs <out>
import fs from "node:fs"
const rows = fs.readFileSync(`${process.argv[2]}/requests.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)), price = { "gpt-6.2-sol": [2, 0.1, 2.5, 10], "gpt-6.1-terra": [1, 0.05, 1.25, 5], "gpt-6-luna": [0.1, 0.01, 0.125, 0.5] }
const mid = (x) => x.toSorted((a, b) => a - b)[Math.floor(x.length / 2)]
for (const [k, all] of Map.groupBy(rows.filter((r) => r.run && r.run !== "probe"), (r) => `${r.group} ${r.run}`)) {
  for (const who of ["chat", "task"]) {
    const rs = all.filter((r) => r.who === who && r.input); if (!rs.length) continue
    const s = (f, of = rs) => of.reduce((n, r) => n + (r[f] ?? 0), 0), cost = (of) => of.reduce((n, r) => { const [i, c, w, o] = price[r.model]; return n + ((r.input - (r.cached ?? 0) - (r.written ?? 0)) * i + (r.cached ?? 0) * c + (r.written ?? 0) * w + r.output * o) / 1e6 }, 0), warm = rs.filter((r) => r.warm)
    const firsts = who === "task" ? [...Map.groupBy(rs, (r) => r.goal).values()].map((x) => x[0]) : []
    console.log(`${k} ${who}: ${rs.length} requests, input ${s("input")}, cached ${s("cached")}, written ${s("written")}, output ${s("output")}, reasoning ${s("reasoning")}, $${cost(rs).toFixed(4)}${warm.length ? ` (of that warming up $${cost(warm).toFixed(4)}, ${s("input", warm)} in ${s("output", warm)} out)` : ""}, first words after ${mid(rs.filter((r) => r.wrote).map((r) => r.wrote))} ms${firsts.length ? `; begin with ${firsts.map((r) => `${r.input}/${r.cached}/${r.written}`).join(" ")} (input/cached/written), first words of those ${mid(firsts.map((r) => r.wrote ?? r.ms))} ms` : ""}`)
  }
  const bad = all.filter((r) => r.stopped || r.failed || (r.status && r.status !== 200)); if (bad.length) console.log(`  not answered: ${JSON.stringify(bad.slice(0, 3))}`)
}
for (const r of rows.filter((r) => r.headers)) if (r.headers.length) { console.log("headers", JSON.stringify(r.headers)); break }
console.log("spent", rows.findLast((r) => r.spent)?.spent)
