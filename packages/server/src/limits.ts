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

/** Where a command would run: on Fenir's own computer, as its owner (`local`) or as everyone else, or on one that its person paired. */
export type Where = "local" | "household" | "remote"

/** One name or address in its usual form, with a port or not, and no pattern. */
function isOne(host: string): boolean {
  const [, name] = /^([a-z0-9.-]+?)(?::\d{1,5})?$/.exec(host) ?? []
  return name !== undefined && URL.parse(`http://${name}`)?.hostname === name
}

/** Why this command may not run there, if it may not. */
export function refusal(server: Server, person: string, c: Pick<Command, "level" | "hosts" | "timeoutMs" | "machine">, where: Where, hidden: boolean): string | undefined {
  const owner = server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"
  // Anything less than contained can reach all that its computer's account can. On the server's own, its runner sees to it that this isn't the server's data.
  if (c.level !== "contained" && !owner) return "Only Fenir's owner can run commands without containment"
  // Another machine is reached with the owner's own keys, and there is no box there.
  if (c.machine && (!owner || c.level === "contained")) return "Only Fenir's owner can use other machines"
  if (owner) return undefined
  // A computer of their own is theirs to open to what is around it. Its runner keeps Fenir's computer closed all the same (runner/src/containment.ts).
  // For that it has to be told where this is, which Fenir doesn't know of a computer that it only has a container on.
  const near = where === "remote" && !hidden, closed = c.hosts.find((h) => !hasPublicName(h) && !(near && isOne(h)))
  if (closed !== undefined && where === "remote" && hidden && isOne(closed)) return `A command can't reach ${closed} here, because Fenir runs in a container and can't tell which address is its own computer's, which has to stay closed`
  if (closed !== undefined) return `Only Fenir's owner can let a command reach ${closed}${where === "remote" ? "" : " from Fenir's computer"}. For everyone else, sites need a public name${where === "remote" ? "" : ", unless the command runs on a computer of their own"}`
  const { hours } = where === "household" ? portionOf(server) : { hours: null }
  if (hours !== null && (c.timeoutMs ?? Infinity) > hours * 3600_000) return tooLong(hours)
}
