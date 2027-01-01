// Whether and how bots search the web, which the owner decides, and how often each person did.
import { integer, list, object, oneOf, text, webServices } from "@fenir/protocol"
import { BadRequest, route } from "../http.ts"
import type { GivenWeb } from "../web/settings.ts"

const maybe = <T>(x: unknown, read: (x: unknown) => T): T | null => (x === null ? null : read(x))
function given(x: unknown): GivenWeb {
  const b = object(x, "body"), yes = (what: "on" | "outside") => { const v = b[what]; if (v !== undefined && typeof v !== "boolean") throw new BadRequest(`${what} has to be true or false`); return v === undefined ? {} : { [what]: v } }
  return {
    ...yes("on"), ...yes("outside"), ...(b.service === undefined ? {} : { service: oneOf(b.service, "service", webServices) }),
    ...Object.fromEntries((["key", "searxng", "firecrawl"] as const).flatMap((k) => (b[k] === undefined ? [] : [[k, maybe(b[k], (v) => text(v, k))]]))),
    ...(b.limit === undefined ? {} : { limit: maybe(b.limit, (v) => integer(v, "limit")) }), ...(b.browsers === undefined ? {} : { browsers: b.browsers === "auto" ? "auto" : maybe(b.browsers, (v) => integer(v, "browsers")) }), ...(b.home === undefined ? {} : { home: list(b.home, "home", (n) => text(n, "network")) }),
    ...(b.was === undefined ? {} : { were: list(b.was, "was", (n) => text(n, "network")) }),
  }
}

route("web", "GET", "/v1/web", (c) => c.web.state(c.person()))
/** It is tried before it is saved, so this can take a while. */
route("web-change", "PUT", "/v1/web", async (c) => {
  const person = c.person()
  await c.web.change(person, given(c.body), c.gone)
  return c.web.state(person)
})
