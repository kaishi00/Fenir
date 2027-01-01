// Which Fenir is installed, for everyone, and for its owner whether there is a newer one and when that is installed.
import { object, oneOf, saying, text } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { route, type Context } from "../http.ts"
import { installed } from "../newer/release.ts"
import { parseHours } from "../newer/when.ts"

const isOwner = (c: Context, person: string) => c.server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"
function state(c: Context, person: string) {
  const s = c.newer?.status()
  return { version: s?.installed ?? installed()?.version ?? null, owner: s && isOwner(c, person) ? s : null }
}
route("newer", "GET", "/v1/newer", (c) => state(c, c.person()))
/** `hours`: what the owner chose. `update`: "idle" waits for all that is at work, "now" interrupts it, "not" takes that back. `version`: the one that they saw. */
route("newer-change", "PUT", "/v1/newer", async (c) => {
  const person = c.person(), b = object(c.body, "body")
  if (!isOwner(c, person)) throw new Refused("Only the owner can change how Fenir is updated.")
  const hours = b.hours === undefined ? undefined : parseHours(b.hours), update = b.update === undefined ? undefined : oneOf(b.update, "update", ["idle", "now", "not"] as const)
  if (!c.newer) throw new Refused("This Fenir runs from its source, so it is updated there.")
  if (update !== undefined && update !== "not" && text(b.version, "version") !== c.newer.status().newest) throw new Refused(saying("Fenir {version} isn’t the newest one anymore. Look at what is there now, and choose again.", { version: b.version as string }))
  if (hours) c.newer.setHours(hours)
  // The download can take long, and the page shows how it goes.
  if (update) c.newer.ask(update)
  return state(c, person)
})
