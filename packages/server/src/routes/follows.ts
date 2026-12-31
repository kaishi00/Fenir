// What a bot follows up on by itself, and whether it does.
import { bad, integer, object, oneOf } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

/** `all`: also those that are closed. */
route("follows", "GET", "/v1/bots/:bot/follows", (c) => c.follows.list(account(c), c.params.bot!, c.query.get("all") === "true"))
route("follows-turn", "PUT", "/v1/bots/:bot/follows", (c) => { const { on } = object(c.body, "body"); return c.follows.turn(account(c), c.params.bot!, typeof on === "boolean" ? on : bad("on")) })
/** `version`: what it was when the person looked at it. If it is another by now, nothing changes. */
route("follow-answer", "POST", "/v1/follows/:follow/answer", (c) => {
  const b = object(c.body, "body")
  return { follow: c.follows.answer(account(c), c.params.follow!, oneOf(b.what, "what", ["dismiss", "reopen"]), b.version === undefined ? undefined : integer(b.version, "version")) }
})
