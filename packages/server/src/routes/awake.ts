// Whether Fenir keeps the computer it is on awake, for its owner.
import { object } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { BadRequest, route, type Context } from "../http.ts"

const isOwner = (c: Context, person: string) => c.server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"
/** Null for everyone but the owner, and where Fenir can't. */
route("awake", "GET", "/v1/awake", (c) => ({ on: isOwner(c, c.person()) ? c.awake?.on() ?? null : null }))
route("awake-change", "PUT", "/v1/awake", async (c) => {
  const person = c.person(), b = object(c.body, "body")
  if (!isOwner(c, person)) throw new Refused("Only the owner can change whether this computer stays awake.")
  if (typeof b.on !== "boolean") throw new BadRequest("on has to be true or false")
  if (c.awake?.on() == null) throw new Refused("Fenir can’t keep this computer awake.")
  c.awake.set(b.on)
  return { on: b.on }
})
