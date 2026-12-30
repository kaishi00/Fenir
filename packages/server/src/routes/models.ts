// The models a person can choose from, and where they come from.
import { providerIds } from "@fenir/engine"
import { id, list, object, oneOf, parseLimits, text } from "@fenir/protocol"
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
  c.models.changed(a, account.id)
  return { account }
})
route("account-change", "PUT", "/v1/accounts/:account", async (c) => {
  const a = own(c), account = await c.accounts.change(a, c.params.account!, given(c.body), c.gone)
  c.models.changed(a, account.id)
  return { account }
})
route("account-remove", "DELETE", "/v1/accounts/:account", (c) => {
  const a = own(c), account = c.params.account!, shared = c.shares.of(a, account) !== null
  c.accounts.remove(a, account)
  c.shares.forget(a, account)
  c.models.changed(a, account, shared)
})
route("account-share", "PUT", "/v1/accounts/:account/share", (c) => {
  const a = own(c), account = c.accounts.get(a, c.params.account!).id, { on, limits } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  c.shares.set(a, account, on, limits === undefined ? undefined : parseLimits(limits))
  c.models.changed(a, account, true)
  return { account: c.accounts.get(a, account) }
})
// Days are those of `zone`, such as Europe/Berlin, or else of the server.
route("account-uses", "GET", "/v1/accounts/:account/uses", (c) => {
  const a = own(c), account = c.accounts.get(a, c.params.account!).id, zone = c.query.get("zone") ?? undefined, since = Number(c.query.get("since") ?? 0)
  if (!Number.isSafeInteger(since) || since < 0) throw new BadRequest("since has to be a time in milliseconds")
  try { new Intl.DateTimeFormat("en", zone === undefined ? {} : { timeZone: zone }) } catch { throw new BadRequest("There is no such time zone") }
  return { uses: c.shares.uses(a, account, since, zone) }
})
