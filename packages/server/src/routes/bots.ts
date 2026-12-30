// A person's bots.
import { object, parseChoice } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

/** All of it is the asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("bots", "GET", "/v1/bots", (c) => ({ bots: c.chats.bots(account(c)) }))
route("bot-change", "PATCH", "/v1/bots/:bot", (c) => {
  const a = account(c), model = parseChoice(object(c.body, "body").model)
  c.models.check(a, model)
  const bot = c.chats.changeBot(a, c.params.bot!, { model })
  c.pins.used(a, model)
  return { bot }
})
