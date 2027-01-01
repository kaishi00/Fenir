// What the app remembers between two starts, in one file of its own.
import fs from "node:fs"
import path from "node:path"

/** `at`: where the person's Fenir is. `told`: they have heard that closing the window doesn't end Fenir. */
export type Kept = { at?: string; told?: boolean; window?: { x?: number; y?: number; width: number; height: number; large?: boolean } }

export function openKept(folder: string) {
  const file = path.join(folder, "fenir.json")
  let kept: Kept = {}
  try { const k: unknown = JSON.parse(fs.readFileSync(file, "utf8")); if (k && typeof k === "object") kept = k } catch { /* the first start, or it was cut off while writing: it is asked again */ }
  return {
    get: (): Kept => kept,
    set(more: Kept): void {
      const next = { ...kept, ...more }
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(`${file}.new`, JSON.stringify(next))
      fs.renameSync(`${file}.new`, file)
      kept = next // only what could be saved counts
    },
  }
}
