// How Fenir is reached from outside, which the owner decides and every app has to know.
import { awayWays, object, oneOf, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** The session that asks, if it is an app's. */
const app = (c: Context) => { const s = c.session(); return c.cookie === undefined ? s : undefined }
route("away", "GET", "/v1/away", (c) => c.away.state(app(c)))
route("away-change", "PUT", "/v1/away", (c) => {
  const person = c.person(), b = object(c.body, "body")
  return c.away.change(person, oneOf(b.way, "way", awayWays), { ...(b.relay === undefined ? {} : { relay: text(b.relay, "relay") }), ...(b.address === undefined ? {} : { address: text(b.address, "address") }) }, app(c))
})
