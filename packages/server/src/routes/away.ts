// How Fenir is reached from outside, which the owner decides and every app has to know.
import { awayWays, object, oneOf, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

const state = (c: Context) => c.away.state(c.cookie === undefined ? c.session() : (c.session(), undefined))
route("away", "GET", "/v1/away", state)
route("away-change", "PUT", "/v1/away", async (c) => {
  const person = c.person(), b = object(c.body, "body")
  await c.away.change(person, oneOf(b.way, "way", awayWays), { ...(b.relay === undefined ? {} : { relay: text(b.relay, "relay") }), ...(b.address === undefined ? {} : { address: text(b.address, "address") }) })
  return state(c)
})
