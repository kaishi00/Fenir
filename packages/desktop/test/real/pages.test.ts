// The tests of the bots' browser again, on the app's own pages, inside Electron (pages.ts). In parts, which run at the same time.
import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { promisify } from "node:util"
import electron from "electron"

/** By their names. */
const parts = ["the app's pages|a bot uses a page", "a person takes over|watching|one browser for both|a bot's browser moves", "starting and stopping", "files|pictures for the bot"]

describe("the bots' browser in the app", { concurrency: 2, timeout: 600_000, tags: ["browser.app", "browser.shared"] }, () => {
  test("none is left out", () => {
    const files = ["own.ts", ...["browsers", "sharing", "moving"].map((f) => `../../../browser/test/${f}.test.ts`)].map((f) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8"))
    assert.deepEqual(files.flatMap((f) => [...f.matchAll(/^describe\("([^"]+)"/gm)].map((m) => m[1]!)).sort(), parts.flatMap((p) => p.split("|")).sort())
  })
  /** `begun`: told of it, as the leader of a group of its own. */
  async function inElectron(names: string, begun?: (group: number) => Promise<void>): Promise<void> {
    // Electron writes to its profiles until it ends, also to those whose test removed them. So all it leaves is in one folder, which goes after that.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-e-"))
    const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir, NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1" }
    delete env.NODE_TEST_CONTEXT
    let said = ""
    const p = spawn(electron as unknown as string, [path.join(import.meta.dirname, "pages.ts"), names], { env, detached: !!begun, stdio: ["ignore", "pipe", "pipe"] })
    for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (x: string) => { said += x })
    const ended = new Promise((done) => { p.on("exit", (code, signal) => done(code ?? signal)); p.on("error", done) })
    try {
      await begun?.(p.pid!)
      assert.equal(await ended, 0, said)
    } finally {
      p.kill()
      await ended
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
    }
    assert.match(said, /✔/, "it ran some")
  }
  for (const names of parts) test(names, () => inElectron(names))
  // On a busy computer that takes seconds by itself. Nothing may be lost until then.
  test("what draws the pages starts late", { skip: process.platform !== "linux" && "Only Linux finds it by its name" }, () => inElectron("hasn.t drawn|goes on as it is", async (group) => {
    const find = () => promisify(execFile)("pgrep", ["-g", String(group), "-f", "--", "--type=gpu-process"]).then((r) => Number(r.stdout.split("\n")[0]), () => 0)
    let pid = 0
    for (let i = 0; i < 500 && !pid; i++) { pid = await find(); if (!pid) await pause(10) }
    assert.ok(pid, "it started")
    process.kill(pid, "SIGSTOP")
    await pause(6000)
    process.kill(pid, "SIGCONT")
  }))
})
