// What a command may do, by whose it is and where it runs. Everything that starts one comes through here,
// when it is asked for and again when it is sent. No request, model or bot can bring rights of its own.
import { hasPublicName } from "@fenir/home"
import { tooLong, type Command } from "@fenir/protocol"
import { portionOf } from "./portion.ts"
import type { Server } from "./storage.ts"

/** As long as it needs, unless someone said otherwise: whoever asks for it, in `minutes`, or the owner for what everyone else runs on Fenir's own computer, which `shared` is. */
export function timeOf(server: Server, person: string, minutes?: number | null, shared = true): { timeoutMs?: number } {
  const { hours } = !shared || server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner" ? { hours: null } : portionOf(server), ms = minutes ? minutes * 60_000 : hours === null ? undefined : hours * 3600_000
  return ms === undefined ? {} : { timeoutMs: ms }
}

/** Why this command may not run there, if it may not. `shared`: there is Fenir's own computer, which the owner shares out. */
export function refusal(server: Server, person: string, c: Pick<Command, "level" | "hosts" | "timeoutMs" | "machine">, shared: boolean): string | undefined {
  const owner = server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"
  // Anything less than contained can reach all that its computer's account can. On the server's own, its runner sees to it that this isn't the server's data.
  if (c.level !== "contained" && !owner) return "Only Fenir's owner can run commands without containment"
  // Another machine is reached with the owner's own keys, and there is no box there.
  if (c.machine && (!owner || c.level === "contained")) return "Only Fenir's owner can use other machines"
  if (owner) return undefined
  const closed = c.hosts.find((h) => !hasPublicName(h))
  if (closed !== undefined) return `Only Fenir's owner can let a command reach ${closed}. For everyone else, sites need a public name`
  const { hours } = shared ? portionOf(server) : { hours: null }
  if (hours !== null && (c.timeoutMs ?? Infinity) > hours * 3600_000) return tooLong(hours)
}
