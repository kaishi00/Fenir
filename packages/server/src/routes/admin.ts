// Administration, for a command that a bot runs which may do that (admin.ts). It brings a key of its own, and nobody's session opens this.
import { object } from "@fenir/protocol"
import { NotSignedIn, route, type Context } from "../http.ts"

const who = (c: Context) => c.admin.holder(c.bearer ?? "") ?? (() => { throw new NotSignedIn("This needs the key of a command that runs now, of a bot that may administer Fenir") })()

route("admin-help", "GET", "/v1/admin", (c) => { who(c); return { does: c.admin.help() } })
route("admin", "POST", "/v1/admin", async (c) => ({ answer: await c.admin.run(who(c), object(c.body, "body"), c.gone, { still: () => c.admin.holder(c.bearer ?? "") !== undefined }) }))
