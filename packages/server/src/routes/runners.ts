// Pairing computers and what they ask.
import { object, parseSyncRequest, text } from "@fenir/protocol"
import { route } from "../http.ts"

route("pair", "POST", "/v1/pair", ({ body, pairing }) => {
  const b = object(body, "body")
  return pairing.pair(text(b.code, "code"), text(b.name, "name"), text(b.platform, "platform"))
})
route("runner-sync", "POST", "/v1/runner/sync", (c) => {
  const runner = c.runner()
  const allowed = () => { try { return c.runner() === runner } catch { return false } }
  return c.commands.syncHeld(runner, parseSyncRequest(c.body), { gone: c.gone, allowed })
}, 32 << 20) // it can bring the output of many commands
route("runners", "GET", "/v1/runners", (c) => ({
  runners: c.server.db.prepare("SELECT id, name, platform, kind FROM runners WHERE person = ? AND fingerprint IS NOT NULL").all(c.person())
    .map((r) => ({ ...r, connection: c.commands.connection(r.id as string) })),
}))
route("runner-code", "POST", "/v1/runners/code", (c) => ({ code: c.pairing.newCode(c.person()) }))
route("runner-remove", "DELETE", "/v1/runners/:runner", (c) => {
  c.pairing.own(c.person(), c.params.runner!)
  c.commands.removeRunner(c.params.runner!)
})
