// The devices that a person wants to be told on. Each belongs to the session that set it up.
import { id, object, text } from "@fenir/protocol"
import { BadRequest, route } from "../http.ts"

/** What a browser subscribes with, so that only this server can send there. */
route("notice-key", "GET", "/v1/notices/key", (c) => { c.session(); return { key: c.push.key() } })
route("notice-device", "PUT", "/v1/notices/device", (c) => {
  const s = c.session(), b = object(c.body, "body")
  if (typeof b.preview !== "boolean") throw new BadRequest("Not a valid message: preview")
  c.notices.put(s.person, { id: id(b.id), session: s.id, transport: text(b.transport, "transport"), address: b.address, preview: b.preview })
})
route("notice-device-remove", "DELETE", "/v1/notices/device/:id", (c) => c.notices.remove(c.person(), c.params.id!))
route("notice-device-test", "POST", "/v1/notices/device/:id/test", async (c) => ({ result: await c.notices.test(c.person(), c.params.id!) }))
/** Which relay passes notifications on to iPhones, or none. A phone asks it for an address, and names that here. */
route("notice-relay", "GET", "/v1/notices/relay", (c) => { c.person(); return c.phones.state() })
route("notice-relay-change", "PUT", "/v1/notices/relay", (c) => {
  const person = c.person(), { relay } = object(c.body, "body")
  c.phones.change(person, relay === null ? null : text(relay, "relay"))
  return c.phones.state()
})
