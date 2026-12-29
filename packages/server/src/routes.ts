// Every address the server answers. The cross-person gate goes through this list.
import http from "node:http"
import { id, object, parseCommand, parseSyncRequest, text } from "@fenir/protocol"
import { EngineError } from "@fenir/engine"
import { openChatGPT, termsNote, type ChatGPT } from "./chatgpt.ts"
import { openCommands, Refused, type Commands } from "./commands.ts"
import { openPairing, WrongCode, type Pairing } from "./pairing.ts"
import { NotFound, type Access, type Server } from "./storage.ts"

const largestBody = 32 << 20

class BadRequest extends Error {}
class NotSignedIn extends Error {}

export type Context = {
  server: Server; commands: Commands; pairing: Pairing; chatgpt: ChatGPT
  params: Record<string, string>; body: unknown; gone: AbortSignal
  /** The signed-in person. Throws if there is none. */
  person(): string
  /** The runner that asks. Throws if there is none. */
  runner(): string
}
export type Route = { name: string; method: string; path: string; handler: (c: Context) => unknown }
export const routes: Route[] = []

export function route(name: string, method: string, path: string, handler: Route["handler"]): void {
  routes.push({ name, method, path, handler })
}

route("pair", "POST", "/v1/pair", ({ body, pairing }) => {
  const b = object(body, "body")
  return pairing.pair(text(b.code, "code"), text(b.name, "name"), text(b.platform, "platform"))
})
route("runner-sync", "POST", "/v1/runner/sync", (c) => {
  const runner = c.runner()
  const allowed = () => { try { return c.runner() === runner } catch { return false } }
  return c.commands.syncHeld(runner, parseSyncRequest(c.body), { gone: c.gone, allowed })
})
route("runners", "GET", "/v1/runners", (c) => ({
  runners: c.server.db.prepare("SELECT id, name, platform FROM runners WHERE person = ? AND fingerprint IS NOT NULL").all(c.person())
    .map((r) => ({ ...r, connection: c.commands.connection(r.id as string) })),
}))
route("space-runners", "GET", "/v1/spaces/:space/runners", (c) => {
  const a = c.server.access(c.person(), c.params.space!)
  return {
    runners: c.server.db.prepare("SELECT id, name, platform FROM runners WHERE fingerprint IS NOT NULL ORDER BY name, id").all()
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
route("me", "GET", "/v1/me", (c) => ({ person: c.person(), space: c.server.personalSpace(c.person()) }))
route("command-queue", "POST", "/v1/spaces/:space/commands", (c) => {
  const a = c.server.access(c.person(), c.params.space!)
  const b = object(c.body, "body")
  const { id: _, space: __, ...command } = parseCommand({ ...b, id: "new", space: a.space })
  return { id: c.commands.queue(a, id(b.runner, "runner"), command) }
})
route("command", "GET", "/v1/spaces/:space/commands/:id", (c) =>
  c.commands.view(c.server.access(c.person(), c.params.space!), c.params.id!))
route("command-stop", "POST", "/v1/spaces/:space/commands/:id/stop", (c) =>
  c.commands.requestStop(c.server.access(c.person(), c.params.space!), c.params.id!))

// A sign-in belongs to one person, so these work on whoever asks and name nobody.
const own = (c: Context): Access => c.server.access(c.person(), c.server.personalSpace(c.person()))
route("chatgpt", "GET", "/v1/chatgpt", (c) => {
  const a = own(c), allowed = c.chatgpt.allowed(a)
  return { allowed, signedIn: c.chatgpt.signedIn(a), others: c.chatgpt.others(), note: termsNote }
})
route("chatgpt-others", "PUT", "/v1/chatgpt/others", (c) => {
  const a = own(c), { on } = object(c.body, "body")
  if (typeof on !== "boolean") throw new BadRequest("on has to be true or false")
  c.chatgpt.allowOthers(a, on)
  return { others: c.chatgpt.others(), note: termsNote }
})
route("chatgpt-models", "GET", "/v1/chatgpt/models", async (c) => ({ models: await c.chatgpt.models(own(c), c.gone) }))
route("chatgpt-check", "POST", "/v1/chatgpt/check", (c) => c.chatgpt.check(own(c), text(object(c.body, "body").model, "model"), c.gone))
route("chatgpt-sign-in", "POST", "/v1/chatgpt/sign-in", async (c) => ({ url: (await c.chatgpt.startSignIn(own(c))).url }))
route("chatgpt-finish", "POST", "/v1/chatgpt/sign-in/finish", (c) => c.chatgpt.finishSignIn(own(c), text(object(c.body, "body").address, "address")))
route("chatgpt-sign-out", "DELETE", "/v1/chatgpt", async (c) => {
  const { revoked } = await c.chatgpt.signOut(own(c))
  return { revoked, ...(revoked ? {} : { note: "Fenir forgot the sign-in but couldn't tell ChatGPT. Remove Fenir in ChatGPT's settings too." }) }
})

function match(pattern: string, path: string): Record<string, string> | undefined {
  const want = pattern.split("/"), have = path.split("/")
  if (want.length !== have.length) return undefined
  const params: Record<string, string> = {}
  for (const [i, part] of want.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = have[i]!
    else if (part !== have[i]) return undefined
  }
  return params
}

async function read(req: http.IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > largestBody) throw new BadRequest("too large")
    parts.push(part)
  }
  if (size === 0) return undefined
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")) } catch { throw new BadRequest("not JSON") }
}

export function serve(server: Server, o: { goneAfterMs?: number } = {}): http.Server {
  const pairing = openPairing(server), commands = openCommands(server, o), chatgpt = openChatGPT(server)

  async function answer(req: http.IncomingMessage, gone: AbortSignal): Promise<[number, unknown]> {
    try {
      const path = new URL(req.url ?? "/", "http://fenir").pathname
      for (const r of routes) {
        const params = r.method === req.method ? match(r.path, path) : undefined
        if (!params) continue
        const secret = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1]
        const signedIn = (check: (s: string) => string | undefined) => () => {
          const found = secret && check(secret)
          if (!found) throw new NotSignedIn("not signed in")
          return found
        }
        const c = { server, commands, pairing, chatgpt, params, gone, person: signedIn(pairing.checkKey), runner: signedIn(pairing.checkSecret) }
        return [200, (await r.handler({ ...c, body: await read(req) })) ?? {}]
      }
      return [404, { error: "not found" }]
    } catch (e) {
      const status = e instanceof NotFound ? 404 : e instanceof NotSignedIn ? 401 : e instanceof WrongCode ? 403
        : e instanceof Refused || e instanceof EngineError ? 409 : e instanceof BadRequest || (e as Error).message.startsWith("Not a valid message") ? 400 : 500
      // The log names what went wrong, never what was sent.
      if (status === 500) console.error(`${req.method} failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
      return [status, { error: status === 500 ? "Something went wrong on the server" : (e as Error).message }]
    }
  }

  const web = http.createServer(async (req, res) => {
    const gone = new AbortController()
    res.on("close", () => gone.abort())
    const [status, body] = await answer(req, gone.signal)
    if (res.destroyed) return
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" })
    res.end(JSON.stringify(body))
  })
  web.on("close", () => chatgpt.close())
  return web
}
