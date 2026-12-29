// Puts the evidence for each behavior side by side: the tests' results from
// every system, and the checks on real computers.
//   node contract/matrix.ts <the behaviors.jsonl of each system>
// Fails if a behavior lacks evidence and doesn't say why.
import fs from "node:fs"
import path from "node:path"
import { behaviors, type Behavior, type System } from "./behaviors.ts"
import { read, type Check } from "./checks.ts"

export type TestResult = { behavior: string; system: System; test: string; result: "passed" | "failed" | "skipped"; joined?: true }
const tested: System[] = ["Linux", "Mac", "Windows"]
const real = (s: System) => (s === "Server" ? "server" : s === "Phone" ? "phone" : `${s} computer`)

export function matrix(contract: Record<string, Behavior>, tests: TestResult[], checks: Check[]): { text: string; problems: string[] } {
  const rows: string[] = [], cases: string[] = [], problems: string[] = []
  for (const [id, b] of Object.entries(contract)) {
    const every = tests.filter((t) => t.behavior === id), seen = checks.filter((c) => id in c.shows)
    const mine = every.filter((t) => !t.joined), joined = every.filter((t) => t.joined)
    const missing: string[] = []
    for (const s of tested) {
      const here = mine.filter((t) => t.system === s)
      if (here.some((t) => t.result === "failed")) missing.push(`a test failed on ${s}`)
      else if (!here.some((t) => t.result === "passed")) missing.push(`no test passed on ${s}`)
    }
    if (joined.some((t) => t.result === "failed")) missing.push("a joined test failed")
    else if (b.joined && !joined.some((t) => t.result === "passed")) missing.push("no joined test passed")
    for (const s of b.real ?? []) {
      const here = seen.filter((c) => c.system === s)
      if (here.some((c) => c.shows[id] === "failed")) missing.push(`doesn't work on a real ${real(s)}`)
      else if (!here.length) missing.push(`not tried on a real ${real(s)}`)
    }
    if (missing.length && !b.open) problems.push(`${id}: ${missing.join(", ")}`)
    if (!missing.length && b.open) problems.push(`${id}: complete, so take out its \`open\``)

    const count = (what: string, of: TestResult[]) => {
      const said = (["passed", "failed", "skipped"] as const).map((r) => [of.filter((t) => t.result === r).length, r] as const)
      return `${what}: ${said.filter(([n]) => n).map(([n, r]) => `${n} ${r}`).join(", ") || "none"}`
    }
    const counts = [...tested.map((s) => count(s, mine.filter((t) => t.system === s))), ...(b.joined || joined.length ? [count("Joined", joined)] : [])]
    const untried = (b.real ?? []).filter((s) => !seen.some((c) => c.system === s))
    const onReal = [...seen.map((c) => `${c.system}: ${c.shows[id]}, ${c.check} (${c.date}, ${c.commit})`), ...untried.map((s) => `${s}: not tried`)]
    rows.push(`| \`${id}\`<br>${b.promise} | ${missing.length ? `not complete: ${b.open ?? missing.join(", ")}` : "complete"} | ${counts.join("<br>")} | ${onReal.join("<br>") || "not needed"} |`)
    cases.push(`**\`${id}\`**\n${[...new Set(every.map((t) => t.test))].map((name) => `- ${name}`).join("\n") || "- no test"}\n`)
  }
  for (const id of new Set([...tests.map((t) => t.behavior), ...checks.flatMap((c) => Object.keys(c.shows))])) if (!(id in contract)) problems.push(`${id} isn't in contract/behaviors.ts`)
  const text = `| Behavior | Status | Automated tests | On real computers |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n\n<details><summary>The tests behind each one</summary>\n\n${cases.join("\n")}\n</details>\n`
  return { text, problems }
}

if (import.meta.main) {
  const tests = process.argv.slice(2).flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as TestResult))
  const { text, problems } = matrix(behaviors, tests, read(path.join(import.meta.dirname, "checks.json")))
  console.log(text)
  for (const p of problems) console.log(`- ${p}`)
  process.exitCode = problems.length ? 1 : 0
}
