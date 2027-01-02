// Pairing computers and what they ask.
import { integer, object, parseAskAnswer, parseSyncRequest, text } from "@fenir/protocol"
import { route, Stream, type Context } from "../http.ts"

const account = (c: Context) => { const person = c.person(); return c.server.access(person, c.server.personalSpace(person)) }

route("pair", "POST", "/v1/pair", (c) => {
  const b = object(c.body, "body"), paired = c.pairing.pair(text(b.code, "code"), text(b.name, "name"), text(b.platform, "platform"))
  c.updates.tell("machines", c.server.runnerPerson(paired.runner))
  return paired
})
route("runner-sync", "POST", "/v1/runner/sync", (c) => {
  const runner = c.runner()
  const allowed = () => { try { return c.runner() === runner } catch { return false } }
  return c.commands.syncHeld(runner, parseSyncRequest(c.body), { gone: c.gone, allowed })
}, 32 << 20) // it can bring the output of many commands
route("runner-output", "PUT", "/v1/runner/spaces/:space/commands/:id/output", (c) => {
  const runner = c.runner(), n = (name: string) => integer(Number(c.query.get(name)), name), has = (name: string) => c.query.has(name)
  const gap = has("bytes") ? { bytes: n("bytes"), ...(has("from") && has("to") ? { from: n("from"), to: n("to") } : {}) } : undefined
  return c.commands.keep(runner, c.params.space!, c.params.id!, (c.body as Buffer).toString("utf8"), gap)
}, 32 << 20, "bytes", (c) => c.commands.arrives(c.runner(), c.params.space!, c.params.id!))
route("runners", "GET", "/v1/runners", (c) => ({
  runners: c.server.db.prepare("SELECT id, name, platform, kind FROM runners WHERE person = ? AND fingerprint IS NOT NULL").all(c.person())
    .map((r) => ({ ...r, connection: c.commands.connection(r.id as string) })),
}))
/** `name`: how they call it, and how their bots do. */
route("runner-code", "POST", "/v1/runners/code", (c) => { const name = c.body === undefined ? undefined : object(c.body, "body").name; return { code: c.computers.code(account(c), name === undefined ? undefined : text(name, "name")) } })
route("runner-remove", "DELETE", "/v1/runners/:runner", (c) => c.computers.remove(account(c), c.params.runner!))
route("runner-asks", "GET", "/v1/runner/asks", (c) => {
  const runner = c.runner()
  return new Stream((res) => {
    c.runnerAsks.connect(res, runner, () => { try { return c.runner() === runner && c.commands.connection(runner) === "connected" } catch { return false } })
    c.jobs.came(runner)
  })
})
route("runner-answers", "POST", "/v1/runner/answers", (c) => c.runnerAsks.answered(c.runner(), parseAskAnswer(c.body), Buffer.byteLength(JSON.stringify(c.body))), 8 << 20) // it can bring a picture
