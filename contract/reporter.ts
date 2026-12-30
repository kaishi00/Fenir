// Writes one line of JSON for each test that carries a behavior's id.
import path from "node:path"
import type { TestEvent } from "node:test/reporters"
import type { System } from "./behaviors.ts"
import type { TestResult } from "./matrix.ts"

const root = path.join(import.meta.dirname, "..")
export const systems: Partial<Record<NodeJS.Platform, System>> = { linux: "Linux", darwin: "Mac", win32: "Windows" }

export default async function* reporter(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  for await (const { type, data } of events) {
    if ((type !== "test:pass" && type !== "test:fail") || data.details.type === "suite") continue
    const result = data.skip !== undefined ? "skipped" : type === "test:pass" ? "passed" : "failed"
    const joined = data.file !== undefined && path.relative(root, data.file).split(path.sep)[0] === "e2e"
    // An id has a dot in it. Other labels are for something else.
    for (const behavior of data.tags.filter((tag) => tag.includes(".")))
      yield `${JSON.stringify({ behavior, system: systems[process.platform]!, test: data.name, result, ...(joined ? { joined } : {}) } satisfies TestResult)}\n`
  }
}
