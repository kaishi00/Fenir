// Some modules may be touched by one file only, so that they can be replaced.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"

const root = path.join(import.meta.dirname, "..")
const only: Record<string, string> = {
  "@earendil-works/pi-ai": "packages/engine/src/pi.ts",
  "@anthropic-ai/sandbox-runtime": "packages/runner/src/containment.ts",
  "playwright-core": "packages/browser/src/box.ts",
  "node:sqlite": "packages/server/src/storage.ts",
}

function misplaced(file: string, source: string): string[] {
  return Object.entries(only)
    .filter(([module, owner]) => file !== owner && new RegExp(`["'\`]${module.replaceAll("/", "\\/")}(["'\`/])`).test(source))
    .map(([module]) => `${file} uses ${module}`)
}

test("each of these modules has one importer", () => {
  const files = fs.globSync(["packages/*/src/**/*.ts", "scripts/**/*.ts"], { cwd: root }).map((f) => f.replaceAll("\\", "/"))
  assert.ok(files.length > 0)
  assert.deepEqual(files.flatMap((f) => misplaced(f, fs.readFileSync(path.join(root, f), "utf8"))), [])
})

test("a second importer is caught", () => {
  for (const [module, owner] of Object.entries(only)) {
    assert.deepEqual(misplaced(owner, `import x from "${module}"`), [])
    assert.equal(misplaced("packages/server/src/other.ts", `import x from "${module}"`).length, 1)
    assert.equal(misplaced("packages/server/src/other.ts", `await import('${module}/oauth')`).length, 1)
  }
})
