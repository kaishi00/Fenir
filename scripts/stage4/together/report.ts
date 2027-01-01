// The two ways beside each other.
import type { Asked } from "./account.ts"
import { jobs } from "./jobs.ts"
import type { Result, Way } from "./try.ts"

const n = (x: number) => Math.round(x).toLocaleString("en")
const ways: Way[] = ["one", "group"]
export function report(all: Result[], asked: Asked[], model: string): string {
  const of = (way: Way, job?: string) => all.filter((r) => r.way === way && !r.problem && (!job || r.job === job)), sum = (rs: Result[], f: (r: Result) => number) => rs.reduce((x, r) => x + f(r), 0)
  /** Of its requests: how long they waited because too many were asked at once, or too often for the account. */
  const waited = (r: Result) => asked.filter((q) => q.run === `${r.job} ${r.way} ${r.n}`).reduce((x, q) => x + q.waited, 0) / 1000
  const both = (job: string, f: (rs: Result[]) => string) => ways.map((w) => { const rs = of(w, job); return rs.length ? f(rs) : "-" }).join(" | "), mean = (rs: Result[], f: (r: Result) => number) => sum(rs, f) / rs.length
  // Only what was tried both ways says something about the two.
  const pairs = ways.map((w) => of(w).filter((r) => of(w === "one" ? "group" : "one").some((x) => x.job === r.job && x.n === r.n)))
  const row = (name: string, f: (rs: Result[]) => string) => `| ${name} | ${pairs.map((rs) => (rs.length ? f(rs) : "-")).join(" | ")} |`
  return `# One task or several, with ${model}

| Job | Right: one | several | Seconds: one | several | Waited for the account: one | several | New tokens: one | several | Reused: one | several |
|---|---|---|---|---|---|---|---|---|---|---|
${jobs.filter((j) => all.some((r) => r.job === j.id)).map((j) => `| ${j.id} | ${both(j.id, (rs) => `${rs.filter((r) => r.right).length} of ${rs.length}`)} | ${both(j.id, (rs) => n(mean(rs, (r) => r.seconds)))} | ${both(j.id, (rs) => n(mean(rs, waited)))} | ${both(j.id, (rs) => n(mean(rs, (r) => r.input - r.cached + r.output)))} | ${both(j.id, (rs) => n(mean(rs, (r) => r.cached)))} |`).join("\n")}

| Of those tried both ways | One task | Several |
|---|---|---|
${[
    row("Right", (rs) => `${rs.filter((r) => r.right).length} of ${rs.length}`),
    row("Something didn't reach the other part, or threw it off", (rs) => n(rs.filter((r) => r.checks.some((c) => c.link && !c.ok)).length)),
    row("Seconds, all added up", (rs) => n(sum(rs, (r) => r.seconds))),
    row("Seconds that requests waited for the account, all added up", (rs) => n(sum(rs, waited))),
    row("From the last end to the bot going on, in milliseconds at most", (rs) => { const all = rs.flatMap((r) => r.handed ?? []); return all.length ? n(Math.max(...all)) : "-" }),
    row("Requests", (rs) => n(sum(rs, (r) => r.requests))),
    row("New tokens", (rs) => n(sum(rs, (r) => r.input - r.cached + r.output))),
    row("Reused tokens", (rs) => n(sum(rs, (r) => r.cached))),
    row("Helpers", (rs) => n(sum(rs, (r) => r.helpers))),
    row("Messages between tasks", (rs) => n(sum(rs, (r) => r.told))),
    row("Woken by one, and nothing came of it", (rs) => n(sum(rs, (r) => r.idle))),
    row("Done twice", (rs) => n(sum(rs, (r) => r.twice))),
    row("The person had to step in", (rs) => n(sum(rs, (r) => r.stepped))),
  ].join("\n")}
${all.some((r) => r.problem) ? `\nNot counted:\n\n${all.filter((r) => r.problem).map((r) => `- ${r.job}, ${r.way}: ${r.problem}`).join("\n")}\n` : ""}`
}
