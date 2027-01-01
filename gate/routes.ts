// Each route tried across two people, in a household of its own. That takes a while for each, most of all on Windows, so they are
// in files that run beside each other. Every case is in one of them, whatever is added.
import { describe, test } from "node:test"
import { cases, household } from "./household.ts"

const files = 4
/** `file`: 1 to 4. In a copy that has a check taken out, one file has all of them, and the name says which one runs. */
export function eachRoute(file: number): void {
  const some = Object.entries(cases).filter((_, i) => process.env.FENIR_GATE_COPY || i % files === file - 1)
  describe("each route", { tags: ["household.isolation"] }, () => {
    for (const [name, crossing] of some) test(name, async (t) => crossing(await household(t)))
  })
}
