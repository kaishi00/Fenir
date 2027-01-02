// What happens outside of Fenir: where it may come from, who waits for it, and the address that it is sent to.
import { bad, id, object, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }
/** Bytes of one event, which is as much as GitHub ever sends. Anybody can send something to this address, and it is in memory until its signature is checked. */
const largest = 25 << 20

route("events", "GET", "/v1/events", (c) => { const a = account(c); return { sources: c.events.sources(a), ...c.events.list(a) } })
/** Only a person makes one: no tool leads here. */
route("event-source-add", "POST", "/v1/events/sources", (c) => {
  const a = account(c), b = object(c.body, "body"), kind = b.kind === "github" || b.kind === "other" ? b.kind : bad("kind")
  return { source: c.events.addSource(a, id(b.id), text(b.name, "name"), kind, b.signed === true, b.asks === true) }
})
/** Whether Fenir asks GitHub itself while a bot waits, for when nothing from outside gets here. */
route("event-source-change", "PATCH", "/v1/events/sources/:source", (c) => { const a = account(c), b = object(c.body, "body"); return { source: c.events.setAsks(a, c.params.source!, typeof b.asks === "boolean" ? b.asks : bad("asks")) } })
route("event-source-remove", "DELETE", "/v1/events/sources/:source", (c) => { c.events.removeSource(account(c), c.params.source!) })
route("event-wait-end", "DELETE", "/v1/events/waits/:wait", (c) => { c.events.without(account(c), c.params.wait!) })
/**
 * Where a service sends what happened. Nobody is signed in here: the address is the secret, and what is sent can be signed. It gets to know
 * nothing but that it arrived. This is one way in of several, and all of them end in `receive`.
 */
route("event-in", "POST", "/v1/events/in/:address", async (c) => { await c.events.receive({ address: c.params.address!, header: c.header, body: c.body as Buffer }) }, largest, "bytes")
