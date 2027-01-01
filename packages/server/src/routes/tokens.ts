// What a person's requests to models took: one chat's, and their totals.
import { bad, integer } from "@fenir/protocol"
import { parseZone } from "../days.ts"
import { route, type Context } from "../http.ts"
import { spent } from "../tokens.ts"

const own = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("chat-requests", "GET", "/v1/chats/:chat/requests", (c) => c.chats.requests(own(c), c.params.chat!, c.query.get("before") ?? undefined))
/** `since`: in milliseconds, or the last 30 days. `zone`: whose days, such as Europe/Berlin. `by`: "month" adds up whole months, for a look far back. */
route("tokens", "GET", "/v1/tokens", async (c) => {
  const a = own(c), since = c.query.get("since"), zone = parseZone(c.query.get("zone")), by = c.query.get("by") ?? "day"
  if (by !== "day" && by !== "month") return bad("by")
  return { days: await spent(c.server.space(a), since === null ? c.now() - 30 * 24 * 3600_000 : integer(since === "" ? NaN : Number(since), "since"), zone, by, c.gone) }
})
