// The last connections and slow requests, so that nobody has to guess what is slow. No word of a chat, and no id.
import { kept } from "../store.ts"

export type Entry =
  | { what: "connection"; at: number; /** Milliseconds until the server answered. */ answered: number | null; lasted: number; bytes: number; end: string }
  | { what: "slow"; at: number; asked: string; took: number; status: number | null }
  | { what: "saved copy" | "current" | "first word"; at: number; took: number }
const most = 20
export function read(): Entry[] { try { const x = JSON.parse(kept.get("fenir.log")!); return Array.isArray(x) ? x : [] } catch { return [] } }
export function note(e: Entry): void {
  const all = [...read(), e], of = all.filter((x) => x.what === e.what)
  if (of.length > most) all.splice(all.indexOf(of[0]!), 1)
  kept.set("fenir.log", JSON.stringify(all))
}
/** The kind of address, without whose it is. */
export const kindOf = (method: string, path: string) => `${method} ${path.split("?")[0]!.replace(/^(\/v1\/(?:chats|bots|accounts|invites|people|devices|runners)\/)[^/]+/, "$1…")}`
export const asText = (): string => JSON.stringify({ from: navigator.userAgent, now: Date.now(), log: read() }, null, 1)
