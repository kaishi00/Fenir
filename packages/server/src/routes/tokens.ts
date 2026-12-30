// What a person's requests to models took: one chat's, and their totals.
import { bad, integer } from "@fenir/protocol"
import { route, type Context } from "../http.ts"
import { spent } from "../tokens.ts"

const own = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("chat-requests", "GET", "/v1/chats/:chat/requests", (c) => c.chats.requests(own(c), c.params.chat!, c.query.get("before") ?? undefined))
/** `since`: in milliseconds, or the last 30 days. `zone`: whose days, such as Europe/Berlin. */
route("tokens", "GET", "/v1/tokens", (c) => {
  const a = own(c), since = c.query.get("since"), zone = c.query.get("zone") ?? "UTC"
  try { new Intl.DateTimeFormat("en", { timeZone: zone }) } catch { bad("zone") }
  return { days: spent(c.server.space(a), since === null ? Date.now() - 30 * 24 * 3600_000 : integer(since === "" ? NaN : Number(since), "since"), zone) }
})
