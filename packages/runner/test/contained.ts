// Runs commands the way the runner does, contained, for the tests.
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { Command } from "@fenir/protocol"
import { startHolder } from "../src/holder.ts"
import { openRecords } from "../src/records.ts"
import { homeFolder, until, windows } from "./helpers.ts"

/** Where Node and its global tools live. On a Mac that is often inside a home folder. */
export const tools = windows ? [path.dirname(process.execPath), path.join(process.env.APPDATA!, "npm")] : [path.dirname(path.dirname(process.execPath))]

let count = 0

export function computer(t: TestContext, dir = homeFolder(t)) {
  const runner = path.join(dir, "r")
  fs.mkdirSync(runner)
  fs.writeFileSync(path.join(runner, "settings.json"), JSON.stringify({ readable: tools }))
  const records = openRecords(path.join(runner, "records"))
  return {
    dir, runner, records,
    work(job: string, space = "s-ana"): string {
      const at = path.join(runner, "jobs", space, job, "work")
      fs.mkdirSync(at, { recursive: true })
      return at
    },
    start(command: string, change: Partial<Command> = {}): string {
      const id = `c${++count}`
      records.receive({ id, space: "s-ana", job: "j1", command, shell: windows ? "powershell" : "bash", level: "contained", hosts: [], timeoutMs: 600_000, ...change })
      startHolder(records.folder(id))
      return id
    },
    async end(id: string, ms = 120_000) {
      await until(`${id} to end`, () => records.stage(id) === "ended", ms)
      return { ...records.outcome(id)!, printed: fs.existsSync(path.join(records.folder(id), "output.log")) ? fs.readFileSync(path.join(records.folder(id), "output.log"), "utf8") : "" }
    },
  }
}
