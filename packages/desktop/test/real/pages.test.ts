// The tests of the bots' browser again, on the app's own pages, inside Electron (pages.ts). In parts, which run at the same time.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import electron from "electron"

/** By their names. */
const parts = ["the app's pages|a bot uses a page", "a person takes over|watching|one browser for both|a bot's browser moves", "starting and stopping", "files|pictures for the bot"]

describe("the bots' browser in the app", { concurrency: 2, timeout: 300_000, tags: ["browser.app", "browser.shared"] }, () => {
  test("none is left out", () => {
    const files = ["own.ts", ...["browsers", "sharing", "moving"].map((f) => `../../../browser/test/${f}.test.ts`)].map((f) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8"))
    assert.deepEqual(files.flatMap((f) => [...f.matchAll(/^describe\("([^"]+)"/gm)].map((m) => m[1]!)).sort(), parts.flatMap((p) => p.split("|")).sort())
  })
  for (const names of parts) test(names, async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1" }
    delete env.NODE_TEST_CONTEXT
    let said = ""
    const p = spawn(electron as unknown as string, [path.join(import.meta.dirname, "pages.ts"), names], { env, stdio: ["ignore", "pipe", "pipe"] })
    for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (x: string) => { said += x })
    const code = await new Promise((done) => { p.on("exit", done); p.on("error", done) })
    assert.equal(code, 0, said)
    assert.match(said, /✔/, "it ran some")
  })
})
