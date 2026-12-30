// What someone was writing, for each chat. It outlives a reload and a lost connection.
import { kept } from "../store.ts"

/** Only where the browser keeps nothing. Otherwise another tab may have written since. */
let here: Record<string, string> | undefined
const read = (): Record<string, string> => { if (here) return here; try { return { ...JSON.parse(kept.get("fenir.drafts")!) } } catch { return {} } }
export const draft = (where: string): string => { const x = read()[where]; return typeof x === "string" ? x : "" }
export function keep(where: string, text: string): void {
  const { [where]: _, ...rest } = read(), all = text ? { ...rest, [where]: text } : rest
  here = kept.set("fenir.drafts", JSON.stringify(all)) ? undefined : all
}
/** A message that is taken back goes before what was written since. Gives both. */
export function giveBack(where: string, text: string): string {
  const now = draft(where), both = now.trim() ? `${text}\n\n${now}` : text
  keep(where, both)
  return both
}
export const drop = (): void => { here = undefined }
