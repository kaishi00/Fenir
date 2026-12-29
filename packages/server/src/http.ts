// Answers requests: the API under /v1/, and the web app's files everywhere else.
// The addresses are in routes/, one file per area.
import http from "node:http"
import { EngineError } from "@fenir/engine"
import { openChatGPT, type ChatGPT } from "./chatgpt.ts"
import { openCommands, Refused, type Commands } from "./commands.ts"
import { files } from "./files.ts"
import { openPeople, TooSoon, Unsuitable, WrongPassword, type People, type Session } from "./people.ts"
import { openPairing, WrongCode, type Pairing } from "./pairing.ts"
import { NotFound, type Server } from "./storage.ts"

const sessionSeconds = 90 * 24 * 3600

export class BadRequest extends Error {}
export class NotSignedIn extends Error {}
/** The browser says that this didn't come from Fenir's own pages. */
class OtherSite extends Error {}

export type Context = {
  server: Server; people: People; commands: Commands; pairing: Pairing; chatgpt: ChatGPT
  params: Record<string, string>; body: unknown; gone: AbortSignal
  /** The signed-in person. Throws if there is none. */
  person(): string
  session(): Session
  /** The runner that asks. Throws if there is none. */
  runner(): string
  /** Gives the browser its cookie, or takes it away. */
  setCookie(secret: string | undefined): void
  /** The secret, if a cookie brought it. */
  cookie: string | undefined
  /** Throws unless the browser says that one of Fenir's own pages sent this. */
  ownSite(): void
}
export type Route = { name: string; method: string; path: string; handler: (c: Context) => unknown; largest: number }
export const routes: Route[] = []

/** `largest`: how many bytes a request may bring. */
export function route(name: string, method: string, path: string, handler: Route["handler"], largest = 1 << 20): void {
  routes.push({ name, method, path, handler, largest })
}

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

function none(): never {
  throw new NotSignedIn("not signed in")
}

async function read(req: http.IncomingMessage, largest: number): Promise<unknown> {
  const all = await new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    // What is too large is read to its end but not kept. Answered sooner, the connection could close with the rest still coming, and the answer be lost.
    req.on("data", (part: Buffer) => {
      if ((size += part.length) <= largest) parts.push(part)
      else parts.length = 0
    })
    req.on("end", () => (size <= largest ? resolve(Buffer.concat(parts)) : reject(new BadRequest("too large"))))
    req.on("error", reject)
  })
  if (all.length === 0) return undefined
  try { return JSON.parse(all.toString("utf8")) } catch { throw new BadRequest("not JSON") }
}

/** `web`: a folder of built files, the web app. */
export function serve(server: Server, o: { goneAfterMs?: number; web?: string; people?: People } = {}): http.Server {
  const people = o.people ?? openPeople(server)
  const pairing = openPairing(server), commands = openCommands(server, o), chatgpt = openChatGPT(server)
  const app = o.web === undefined ? undefined : files(o.web)

  async function answer(req: http.IncomingMessage, gone: AbortSignal): Promise<[number, unknown, http.OutgoingHttpHeaders?]> {
    try {
      const path = new URL(req.url ?? "/", "http://fenir").pathname
      for (const r of routes) {
        const params = r.method === req.method ? match(r.path, path) : undefined
        if (!params) continue
        const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1], headers: http.OutgoingHttpHeaders = {}
        const cookie = bearer ? undefined : /(?:^|;)\s*fenir=([^;\s]+)/.exec(req.headers.cookie ?? "")?.[1]
        const ownSite = () => {
          const from = URL.parse(req.headers.origin ?? "")?.host
          if (req.headers["sec-fetch-site"] !== "same-origin" && !(from && from === req.headers.host)) throw new OtherSite("This has to come from Fenir's own page")
        }
        const session = () => {
          // A browser sends the cookie along whoever asks, so a change needs more than that.
          if (cookie && req.method !== "GET") ownSite()
          return people.check(bearer ?? cookie ?? "") ?? none()
        }
        const c: Omit<Context, "body"> = {
          server, people, commands, pairing, chatgpt, params, gone, cookie, ownSite, session,
          person: () => session().person,
          runner: () => pairing.checkSecret(bearer ?? "") ?? none(),
          setCookie(secret) {
            const https = req.headers["x-forwarded-proto"] === "https"
            headers["set-cookie"] = `fenir=${secret ?? ""}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${secret ? sessionSeconds : 0}${https ? "; Secure" : ""}`
          },
        }
        return [200, (await r.handler({ ...c, body: await read(req, r.largest) })) ?? {}, headers]
      }
      return [404, { error: "not found" }]
    } catch (e) {
      const status = e instanceof NotFound ? 404 : e instanceof NotSignedIn ? 401 : e instanceof WrongCode || e instanceof WrongPassword || e instanceof OtherSite ? 403 : e instanceof TooSoon ? 429
        : e instanceof Refused || e instanceof EngineError ? 409 : e instanceof BadRequest || e instanceof Unsuitable || (e as Error).message.startsWith("Not a valid message") ? 400 : 500
      // The log names what went wrong, never what was sent.
      if (status === 500) console.error(`${req.method} failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
      return [status, { error: status === 500 ? "Something went wrong on the server" : (e as Error).message }, e instanceof TooSoon ? { "retry-after": String(e.seconds) } : {}]
    }
  }

  const web = http.createServer(async (req, res) => {
    if (app && await app(req, res)) return
    const gone = new AbortController()
    res.on("close", () => gone.abort())
    const [status, body, headers] = await answer(req, gone.signal)
    if (res.destroyed) return
    res.writeHead(status, { ...headers, "content-type": "application/json", "cache-control": "no-store" })
    res.end(JSON.stringify(body))
  })
  web.on("close", () => chatgpt.close())
  return web
}
