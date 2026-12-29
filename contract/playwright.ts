// The same as reporter.ts, for the web app's tests: a line of JSON for each one that carries a behavior's id.
// Playwright wants an @ in front of a tag.
import fs from "node:fs"
import path from "node:path"
import type { TestResult } from "./matrix.ts"
import { systems } from "./reporter.ts"

type Case = { title: string; tags: string[]; parent: { project(): { name: string } | undefined } }
export default class {
  readonly file = path.join(import.meta.dirname, "..", "behaviors-web.jsonl")
  onBegin(): void { fs.writeFileSync(this.file, "") }
  onTestEnd(test: Case, { status }: { status: string }): void {
    const result = status === "passed" || status === "skipped" ? status : "failed", where = test.parent.project()?.name ?? "browser"
    for (const tag of test.tags.filter((t) => t.includes(".")))
      fs.appendFileSync(this.file, `${JSON.stringify({ behavior: tag.replace(/^@/, ""), system: systems[process.platform]!, test: `${test.title} (${where})`, result } satisfies TestResult)}\n`)
  }
}
