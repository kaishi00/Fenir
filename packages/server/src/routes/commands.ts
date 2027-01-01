// Commands on a computer.
import { id, object, parseCommand } from "@fenir/protocol"
import { route } from "../http.ts"

route("command-queue", "POST", "/v1/spaces/:space/commands", (c) => {
  const a = c.server.access(c.person(), c.params.space!)
  const b = object(c.body, "body")
  const { id: _, space: __, home: ___, key: ____, ...command } = parseCommand({ ...b, id: "new", space: a.space })
  return { id: c.commands.queue(a, b.runner === undefined ? undefined : id(b.runner, "runner"), command) }
})
route("command", "GET", "/v1/spaces/:space/commands/:id", (c) =>
  c.commands.view(c.server.access(c.person(), c.params.space!), c.params.id!))
route("command-stop", "POST", "/v1/spaces/:space/commands/:id/stop", (c) =>
  c.commands.requestStop(c.server.access(c.person(), c.params.space!), c.params.id!))
