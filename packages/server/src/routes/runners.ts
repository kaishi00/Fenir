// Pairing computers, what they ask, and which spaces they work for.
import { object, parseAskAnswer, parseSyncRequest, text } from "@fenir/protocol"
import { route, Stream } from "../http.ts"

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
route("space-runners", "GET", "/v1/spaces/:space/runners", (c) => {
  const a = c.server.access(c.person(), c.params.space!)
  return {
    runners: c.server.db.prepare("SELECT id, name, platform, kind FROM runners WHERE fingerprint IS NOT NULL ORDER BY name, id").all()
      .filter((r) => c.server.runnerSpaces(r.id as string).includes(a.space))
      .map((r) => ({ ...r, connection: c.commands.connection(r.id as string), unusable: c.commands.unusable(r.id as string, a.space) })),
  }
})
route("runner-code", "POST", "/v1/runners/code", (c) => ({ code: c.pairing.newCode(c.person()) }))
route("runner-remove", "DELETE", "/v1/runners/:runner", (c) => {
  c.pairing.own(c.person(), c.params.runner!)
  c.commands.removeRunner(c.params.runner!)
})
route("runner-offer", "PUT", "/v1/runners/:runner/spaces/:space", (c) => {
  c.pairing.own(c.person(), c.params.runner!)
  c.commands.offer(c.server.access(c.person(), c.params.space!), c.params.runner!)
})
route("runner-withdraw", "DELETE", "/v1/runners/:runner/spaces/:space", (c) => {
  c.pairing.own(c.person(), c.params.runner!)
  c.commands.withdraw(c.params.runner!, c.params.space!)
})
route("runner-asks", "GET", "/v1/runner/asks", (c) => {
  const runner = c.runner()
  return new Stream((res) => c.runnerAsks.connect(res, runner, () => { try { return c.runner() === runner && c.commands.connection(runner) === "connected" } catch { return false } }))
})
route("runner-answers", "POST", "/v1/runner/answers", (c) => c.runnerAsks.answered(c.runner(), parseAskAnswer(c.body), Buffer.byteLength(JSON.stringify(c.body))), 8 << 20) // it can bring a picture
