// The steps of the databases that are files, one each, so that two changes can both bring one. What a name means: steps/README.md.
import fs from "node:fs"
import path from "node:path"
import type { Step } from "./tables.ts"

export function stepFiles(of: "house" | "space", folder = path.join(import.meta.dirname, "steps")): Step[] {
  return fs.readdirSync(folder).filter((f) => f.endsWith(".sql")).sort().flatMap((f) => {
    const [, which, name] = /^\d{8}-\d{4}-(house|space)-([a-z0-9-]+)\.sql$/.exec(f) ?? []
    if (!which || !name) throw new Error(`${f} isn't named as steps/README.md says`) // left out, its tables would be missing without a word
    return which === of ? [{ name, sql: fs.readFileSync(path.join(folder, f), "utf8") }] : []
  })
}
