// Writes one line of JSON for each test that carries a behavior's id.
import type { TestEvent } from "node:test/reporters"
import type { System } from "./behaviors.ts"
import type { TestResult } from "./matrix.ts"

const systems: Partial<Record<NodeJS.Platform, System>> = { linux: "Linux", darwin: "Mac", win32: "Windows" }

export default async function* reporter(events: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  for await (const { type, data } of events) {
    if ((type !== "test:pass" && type !== "test:fail") || data.details.type === "suite") continue
    const result = data.skip !== undefined ? "skipped" : type === "test:pass" ? "passed" : "failed"
    // An id has a dot in it. Other labels are for something else.
    for (const behavior of data.tags.filter((tag) => tag.includes(".")))
      yield `${JSON.stringify({ behavior, system: systems[process.platform]!, test: data.name, result } satisfies TestResult)}\n`
  }
}
