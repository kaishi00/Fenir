// docs/stage-1-results.md: one row per system and check. A new run replaces its row.
import fs from "node:fs"

export type Row = { system: string; part: string; check: string; result: string; when: string }
const head = "| System | Part | Check | Result | When |\n| --- | --- | --- | --- | --- |"
const start = `# Stage 1 results

What each system could do when it was tried. Written by
\`scripts/stage1/run-all.ts\`; the [README](../scripts/stage1/README.md) beside
it says how to run it. No names of people or computers go in here.

${head}
`
const cell = (s: string) => s.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replace(/\s+/g, " ").trim()
const line = (r: Row) => `| ${[r.system, r.part, r.check, r.result, r.when].map(cell).join(" | ")} |`
const key = (l: string) => l.split(/(?<!\\)\|/).slice(1, 4).join("|")

export function save(file: string, rows: Row[]): void {
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n") : start
  const at = text.indexOf(head)
  if (at < 0) throw new Error(`${file} has no results table`)
  const [before, rest] = [text.slice(0, at + head.length), text.slice(at + head.length + 1)]
  const old = rest.split("\n").filter((l) => l.startsWith("|"))
  const after = rest.split("\n").filter((l) => !l.startsWith("|")).join("\n").trim()
  const lines = new Map([...old, ...rows.map(line)].map((l) => [key(l), l]))
  const sorted = [...lines.values()].sort((a, b) => (key(a) < key(b) ? -1 : 1))
  fs.writeFileSync(file, `${before}\n${sorted.join("\n")}\n${after ? `\n${after}\n` : ""}`)
}
