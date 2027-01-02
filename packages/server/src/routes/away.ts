// How Fenir is reached from outside, which the owner decides and every app has to know.
import { awayWays, bad, object, oneOf, text, type HowReached } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** An app is known to have it once it got there. */
function tell(c: Context, now: HowReached): HowReached {
  const s = c.session()
  if (c.cookie === undefined) c.arrived(() => c.away.told(s, now))
  return now
}
route("away", "GET", "/v1/away", async (c) => tell(c, await c.away.state()))
route("away-change", "PUT", "/v1/away", async (c) => {
  const person = c.person(), b = object(c.body, "body")
  const way = oneOf(b.way, "way", awayWays), given = { ...(b.relay === undefined ? {} : { relay: text(b.relay, "relay") }), ...(b.address === undefined ? {} : { address: text(b.address, "address") }) }
  await c.tailscale.off(person, c.away.checked(person, way, given).address ?? null) // first, so that what it still does can't change the way after this
  return tell(c, await c.away.change(person, way, given))
})
route("away-tailscale", "GET", "/v1/away/tailscale", (c) => c.tailscale.state(c.person()))
route("away-tailscale-on", "PUT", "/v1/away/tailscale", (c) => c.tailscale.on(c.person()))
route("away-https", "PUT", "/v1/away/https", async (c) => {
  const person = c.person(), { only } = object(c.body, "body")
  return tell(c, await c.away.changeHttps(person, typeof only === "boolean" ? only : bad("only"), c.https))
})
