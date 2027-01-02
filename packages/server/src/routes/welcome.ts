// What the first chat offers to whoever just set Fenir up, until it is done or they put it away. Nothing of it goes to a model.
import { object, type Welcome } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { BadRequest, route, type Context } from "../http.ts"

const isOwner = (c: Context, person: string) => c.server.db.prepare("SELECT role FROM people WHERE id = ?").get(person)?.role === "owner"

/** What is left is looked at each time, so that it also goes when someone did it in the settings. */
async function left(c: Context): Promise<Welcome> {
  const person = c.person(), none: Welcome = { chat: null, left: [] }
  if (!isOwner(c, person) || c.server.setting("welcome", () => "off") !== "on") return none
  // It was turned on as Fenir was set up. The first bot's own chat is there from the start.
  const a = c.server.access(person, c.server.personalSpace(person)), all = c.chats.bots(a), first = all.toSorted((x, y) => x.created - y.created)[0] // whatever order they are in on the screen
  if (!first) return none
  const { db } = c.server, done = {
    web: c.web.state(person).on,
    phone: db.prepare("SELECT 1 FROM sessions WHERE person = ? AND (phone IS NOT NULL OR device LIKE '%iPhone%' OR device LIKE '%Android%')").get(person) !== undefined, // in Fenir's app or the phone's browser
    away: (await c.away.state()).way !== null,
    invite: c.people.all().length > 1 || c.people.invites(person).length > 0,
    tends: all.some((b) => b.administers),
  }
  return { chat: first.chat, left: (Object.keys(done) as (keyof typeof done)[]).filter((k) => !done[k]) }
}
route("welcome", "GET", "/v1/welcome", left)
route("welcome-change", "PUT", "/v1/welcome", (c) => {
  const person = c.person(), b = object(c.body, "body")
  if (!isOwner(c, person)) throw new Refused("Only the owner has this.")
  if (b.on !== false) throw new BadRequest("on has to be false")
  c.server.changeSetting("welcome", "off")
  c.updates.tell("people", person) // so that it goes on their other devices too
  return left(c)
})
