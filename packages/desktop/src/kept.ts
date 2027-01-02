// What the app remembers between two starts, each in one file of its own.
import fs from "node:fs"
import path from "node:path"

/** `at`: where the person's Fenir is. `told`: they have heard that closing the window doesn't end Fenir.
 * `plain`: their Fenir is from before the system's buttons could lie over its pages, so the window has a title bar. */
export type Kept = { at?: string; told?: boolean; plain?: boolean; window?: { x?: number; y?: number; width: number; height: number; large?: boolean } }

export function openKept<K extends object = Kept>(folder: string, name = "fenir.json") {
  const file = path.join(folder, name)
  let kept = {} as K
  try { const k: unknown = JSON.parse(fs.readFileSync(file, "utf8")); if (k && typeof k === "object") kept = k as K } catch { /* the first start, or it was cut off while writing: it is asked again */ }
  return {
    get: (): K => kept,
    set(more: Partial<K>): void {
      const next = { ...kept, ...more }
      fs.mkdirSync(folder, { recursive: true })
      fs.writeFileSync(`${file}.new`, JSON.stringify(next))
      fs.renameSync(`${file}.new`, file)
      kept = next // only what could be saved counts
    },
  }
}
