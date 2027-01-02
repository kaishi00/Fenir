// Commands on a computer.
import { id, object, parseCommand, parsePortion } from "@fenir/protocol"
import { BadRequest, route } from "../http.ts"
import { portionOf, setPortion } from "../portion.ts"

route("command-queue", "POST", "/v1/spaces/:space/commands", (c) => {
  const a = c.server.access(c.person(), c.params.space!)
  const b = object(c.body, "body")
  if (b.machine !== undefined) throw new BadRequest("A command on another machine only comes from a bot, by the name that the owner gave it")
  const { id: _, space: __, home: ___, near: _______, portion: ____, web: _____, key: ______, ...command } = parseCommand({ ...b, id: "new", space: a.space })
  return { id: c.commands.queue(a, b.runner === undefined ? undefined : id(b.runner, "runner"), command) }
})
route("command", "GET", "/v1/spaces/:space/commands/:id", (c) =>
  c.commands.view(c.server.access(c.person(), c.params.space!), c.params.id!))
route("command-stop", "POST", "/v1/spaces/:space/commands/:id/stop", (c) =>
  c.commands.requestStop(c.server.access(c.person(), c.params.space!), c.params.id!))
/** What each person but the owner may take of Fenir's own computer. */
route("portion", "GET", "/v1/portion", (c) => { c.person(); return portionOf(c.server) })
route("portion-change", "PUT", "/v1/portion", (c) => {
  setPortion(c.server, c.person(), parsePortion(c.body))
  c.updates.tell("people")
  return portionOf(c.server)
})
