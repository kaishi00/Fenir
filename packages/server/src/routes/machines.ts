// Other machines, which only Fenir's owner has.
import { id, object, parseMachineAddress, parseMachineKey, text } from "@fenir/protocol"
import { route, type Context } from "../http.ts"

const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("machines", "GET", "/v1/machines", (c) => ({ machines: c.machines.list(account(c)) }))
/** From the SSH settings of Fenir's own computer. */
route("machine-suggestions", "GET", "/v1/machine-suggestions", async (c) => ({ suggestions: await c.machines.suggestions(account(c), c.gone) }))
/** Who answers there, before it is added. Nothing is saved. */
route("machine-look", "POST", "/v1/machine-looks", async (c) => { const a = account(c); return { look: await c.machines.look(a, parseMachineAddress(c.body), c.gone) } })
/** The app makes its ID. Asked again, there is still one. */
route("machine-add", "POST", "/v1/machines", async (c) => {
  const a = account(c), b = object(c.body, "body")
  return { machine: await c.machines.add(a, id(b.id), { ...parseMachineAddress(b), name: text(b.name, "name"), key: parseMachineKey(b.key) }) }
})
route("machine-again", "POST", "/v1/machines/:machine/look", async (c) => ({ look: await c.machines.again(account(c), c.params.machine!, c.gone) }))
route("machine-trust", "POST", "/v1/machines/:machine/key", async (c) => ({ machine: await c.machines.trust(account(c), c.params.machine!, parseMachineKey(object(c.body, "body").key), c.gone) }))
route("machine-remove", "DELETE", "/v1/machines/:machine", (c) => { c.machines.remove(account(c), c.params.machine!) })
