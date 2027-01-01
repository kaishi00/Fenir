// What a command may do, by whose it is and where it runs. Everything that starts one comes through here,
// when it is asked for and again when it is sent. No request, model or bot can bring rights of its own.
import { hasPublicName } from "@fenir/home"
import type { Command } from "@fenir/protocol"
import { portionOf } from "./portion.ts"
import type { Server } from "./storage.ts"

/** Why this command may not run there, if it may not. */
export function refusal(server: Server, person: string, c: Pick<Command, "level" | "hosts" | "timeoutMs">): string | undefined {
  const owner = server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"
  // Anything less than contained can reach all that its computer's account can. On the server's own, its runner sees to it that this isn't the server's data.
  if (c.level !== "contained" && !owner) return "Only Fenir's owner can run commands without containment"
  if (owner) return undefined
  const closed = c.hosts.find((h) => !hasPublicName(h))
  if (closed !== undefined) return `Only Fenir's owner can let a command reach ${closed}. For everyone else, sites need a public name`
  const { hours } = portionOf(server)
  if (hours !== null && c.timeoutMs > hours * 3600_000) return `Fenir's owner lets a command run for ${hours} ${hours === 1 ? "hour" : "hours"} at most`
}
