// Which model reads a person's chats beside them, for summaries and for what is worth remembering.
import { object, parseModel } from "@fenir/protocol"
import { Refused } from "../commands.ts"
import { BadRequest, route, type Context } from "../http.ts"

/** The asking person's own. */
const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("reader", "GET", "/v1/reader", (c) => ({ model: c.reader.model(account(c)) }))
/** `model`: null for that of each chat. */
route("reader-change", "PUT", "/v1/reader", (c) => {
  const a = account(c), { model: given } = object(c.body, "body")
  if (given === undefined) throw new BadRequest("model is missing")
  const model = given === null ? null : parseModel(given)
  if (model && !c.models.find(a, model)) throw new Refused("This model isn't there any more. Choose another one.")
  c.reader.choose(a, model)
  c.updates.tell("models", a.person)
  return { model: c.reader.model(a) }
})
