// The models a person can choose from, and where they come from.
import { providerIds } from "@fenir/engine"
import { id, list, object, oneOf, text } from "@fenir/protocol"
import type { Given } from "../accounts.ts"
import { BadRequest, route, type Context } from "../http.ts"
import type { Access } from "../storage.ts"

const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
function given(x: unknown): Given {
  const { name, provider, address, key, models, pending } = object(x, "body")
  if (pending !== undefined && pending !== null) throw new BadRequest("pending can only be taken away")
  return {
    ...(name === undefined ? {} : { name: text(name, "name") }), ...(provider === undefined ? {} : { provider: oneOf(provider, "provider", providerIds) }),
    ...(address === undefined ? {} : { address: text(address, "address") }), ...(key === undefined ? {} : { key: key === null ? null : text(key, "key") }),
    ...(models === undefined ? {} : { models: models === null ? null : list(models, "models", (m) => text(m, "model")) }),
    ...(pending === undefined ? {} : { pending }),
  }
}

route("models", "GET", "/v1/models", (c) => c.models.list(own(c)))
route("accounts", "GET", "/v1/accounts", (c) => ({ accounts: c.accounts.list(own(c)) }))
route("account-add", "POST", "/v1/accounts", async (c) => {
  const a = own(c), b = object(c.body, "body")
  const account = await c.accounts.add(a, id(b.id), oneOf(b.kind, "kind", ["key", "address"]), given(b), c.gone)
  c.updates.tell("models", a.person)
  return { account }
})
route("account-change", "PUT", "/v1/accounts/:account", async (c) => {
  const a = own(c), account = await c.accounts.change(a, c.params.account!, given(c.body), c.gone)
  c.models.again(a, account.id)
  c.updates.tell("models", a.person)
  return { account }
})
route("account-remove", "DELETE", "/v1/accounts/:account", (c) => {
  const a = own(c)
  c.accounts.remove(a, c.params.account!)
  c.models.again(a, c.params.account!)
  c.updates.tell("models", a.person)
})
