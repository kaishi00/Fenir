// What a person lets one of their bots do for another one, which may not do that itself.
import { bad, handedRights, id, object } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("handing", "GET", "/v1/handing", (c) => ({ handing: c.handing.list(account(c)) }))
/** `giver` hands the work over, and `doer` does it. Only a person can make one: no tool leads here. */
route("handing-allow", "POST", "/v1/handing", (c) => {
  const a = account(c), b = object(c.body, "body"), of = handedRights.find((r) => r === b.of) ?? bad("of")
  const handing = c.handing.allow(a, id(b.giver, "giver"), id(b.doer, "doer"), of)
  c.approvals.allowedNow(a)
  return { handing }
})
route("handing-remove", "DELETE", "/v1/handing/:handing", (c) => { c.handing.takeBack(account(c), c.params.handing!) })
