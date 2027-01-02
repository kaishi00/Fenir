// The models a person can choose from, and where they come from.
import { providerIds } from "@fenir/engine"
import { id, integer, list, object, oneOf, parseChoice, parseLimits, text } from "@fenir/protocol"
import type { Given } from "../accounts.ts"
import { parseZone } from "../days.ts"
import { BadRequest, route, type Context } from "../http.ts"
import { Refused } from "../commands.ts"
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

route("models", "GET", "/v1/models", async (c) => { const a = own(c); return { ...await c.models.list(a), pins: c.pins.list(a) } })
route("model-pin", "PUT", "/v1/models/pins", (c) => {
  const a = own(c), b = object(c.body, "body"), model = parseChoice(b.model)
  if (typeof b.on !== "boolean") throw new BadRequest("on has to be true or false")
  if (b.on) {
    if (!c.models.find(a, model)) throw new Refused("This model isn't there any more. Choose another one.")
    c.models.check(a, model)
  }
  return { pins: c.pins.set(a, model, b.on) }
})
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
  c.pins.forget(a, account)
  c.reader.forget(a, account)
  c.models.changed(a, account, shared)
})
route("account-share", "PUT", "/v1/accounts/:account/share", (c) => {
  const a = own(c), account = c.accounts.get(a, c.params.account!).id, { on, limits, fast, kept } = object(c.body, "body")
  if (typeof on !== "boolean" && (on !== undefined || (limits === undefined && fast === undefined && kept === undefined))) throw new BadRequest("on has to be true or false")
  if (fast !== undefined && typeof fast !== "boolean") throw new BadRequest("fast has to be true or false")
  c.shares.set(a, account, on, { ...(limits === undefined ? {} : { limits: parseLimits(limits) }), ...(fast === undefined ? {} : { fast }), ...(kept === undefined ? {} : { kept: integer(kept, "kept") }) })
  c.updates.tell("models")
  return { account: c.accounts.get(a, account) }
})
route("account-uses", "GET", "/v1/accounts/:account/uses", (c) => {
  const a = own(c), account = c.accounts.get(a, c.params.account!).id, zone = parseZone(c.query.get("zone")), since = c.query.get("since")
  return { uses: c.shares.uses(a, account, since === null ? undefined : integer(since === "" ? NaN : Number(since), "since"), zone) }
})
