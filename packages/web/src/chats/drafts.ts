// What someone was writing, for each chat. It outlives a reload and a lost connection.
import { me } from "../me.ts"
import { kept } from "../store.ts"

/** Only where the browser keeps nothing. Otherwise another tab may have written since. */
let here: Record<string, string> | undefined
/** They carry whose they are, because a tab that is on its way out can still write some. */
const read = (): Record<string, string> => {
  if (here) return here
  try { const x = JSON.parse(kept.get("fenir.drafts")!); return x.person === me()?.person ? { ...x.drafts } : {} } catch { return {} }
}
export const draft = (where: string): string => { const x = read()[where]; return typeof x === "string" ? x : "" }
export function keep(where: string, text: string): void {
  const { [where]: _, ...rest } = read(), all = text ? { ...rest, [where]: text } : rest
  here = kept.set("fenir.drafts", JSON.stringify({ person: me()?.person, drafts: all })) ? undefined : all
}
/** A message that is taken back goes before what was written since. Gives both. */
export function giveBack(where: string, text: string): string {
  const now = draft(where), both = now.trim() ? `${text}\n\n${now}` : text
  keep(where, both)
  return both
}
/** Leaves only what the one who is signed in wrote. */
export const tidy = (): void => { if (!Object.keys(read()).length) kept.drop("fenir.drafts") }
export const drop = (): void => { here = undefined }
