// checks.json: what was seen on real computers. A new check replaces the one before it.
import fs from "node:fs"
import type { System } from "./behaviors.ts"

export type Check = {
  system: System
  check: string
  date: string
  /** What the computers ran. */
  commit: string
  saw: string
  shows: Record<string, "passed" | "failed">
}

export const read = (file: string): Check[] => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [])

export function record(file: string, check: Check): void {
  const key = (c: Check) => `${c.system}: ${c.check}`
  const all = [...read(file).filter((c) => key(c) !== key(check)), check].sort((a, b) => (key(a) < key(b) ? -1 : 1))
  fs.writeFileSync(file, `${JSON.stringify(all, undefined, 2)}\n`)
}
