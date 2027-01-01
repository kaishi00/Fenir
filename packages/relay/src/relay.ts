// Passes notifications on to iPhones. For a Fenir server it is a push service like those of the browsers (RFC 8030), and
// behind it is Apple, which takes an app's notifications only from its publisher. What it passes on is sealed for one
// phone (RFC 8291), so it can't read it. It keeps no list and writes down no phone, address or server.
import http from "node:http"
import type { Apple } from "./apple.ts"
import { isKey, isSigned, isToken, openPass, sealPass } from "./pass.ts"

/** The most that Apple takes, and what is left of it for the sealed text, which gets longer in base64. */
const applesMost = 4096
export const mostBytes = 2880
const longestTtl = 24 * 3600
/** Only what every phone can know already. The phone puts the real words in its place. Until then iOS looks this one up in the app, in the person's language. An app that doesn't have it shows the key, so that is English. */
const outside = { alert: { title: "Fenir", "loc-key": "There is something new." }, sound: "default", "mutable-content": 1 }

/** `own`: 32 bytes that never change, or every phone needs a new address. `origin`: where servers and phones reach it. `behindProxy`: whether something in front names who asks. */
export type Options = { own: Buffer; origin: string; apple: Pick<Apple, "send">; behindProxy?: boolean; now?: () => number; perPhone?: number; perAsker?: number; say?: (line: string) => void }

export function relay(o: Options): http.Server {
  const { own, apple, now = Date.now, perPhone = 60, perAsker = 60, say = console.log } = o, origin = new URL(o.origin).origin
  // How much each asked for within this minute, only here in memory. It keeps one phone from getting the publisher's key blocked, and one asker from having addresses made without end. How many phones a server tells is its own matter.
  let counted = new Map<string, number>(), since = now()
  const tooMany = (who: string, most: number): boolean => {
    if (now() - since >= 60_000) { counted = new Map(); since = now() }
    const n = (counted.get(who) ?? 0) + 1
    counted.set(who, n)
    return n > most
  }
  const asker = (req: http.IncomingMessage) => (o.behindProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() : "") || req.socket.remoteAddress || ""

  /** Nothing, if it is longer than that. */
  async function read(req: http.IncomingMessage, most: number): Promise<Buffer | undefined> {
    const parts: Buffer[] = []
    let n = 0
    for await (const part of req.iterator({ destroyOnReturn: false })) { // or the answer would have no connection left
      n += (part as Buffer).length
      if (n > most) return undefined
      parts.push(part as Buffer)
    }
    return Buffer.concat(parts)
  }

  type Reply = { status: number; headers?: http.OutgoingHttpHeaders; body?: object }
  async function address(req: http.IncomingMessage): Promise<Reply> {
    if (tooMany(`from ${asker(req)}`, perAsker)) return { status: 429, headers: { "retry-after": "60" } }
    const raw = await read(req, 2000)
    if (!raw) return { status: 413 }
    let b: { token?: unknown; key?: unknown } | null
    try { b = JSON.parse(raw.toString("utf8")) } catch { return { status: 400 } }
    const token = typeof b?.token === "string" ? b.token.toLowerCase() : undefined, key = b?.key
    if (!isToken(token) || !isKey(key)) return { status: 400 }
    return { status: 201, body: { endpoint: `${origin}/p/${sealPass(own, { token, key })}` } }
  }
  async function push(req: http.IncomingMessage, sealed: string): Promise<Reply> {
    const pass = openPass(own, sealed)
    if (!pass) return { status: 404 }
    if (!isSigned(req.headers.authorization, pass.key, origin, now())) return { status: 403 }
    const { ttl, topic, urgency } = req.headers as Record<string, string | undefined>
    if (req.headers["content-encoding"] !== "aes128gcm" || !/^\d{1,9}$/.test(ttl ?? "") || (topic !== undefined && !/^[\w-]{1,32}$/.test(topic))) return { status: 400 }
    if (tooMany(`to ${pass.token}`, perPhone)) return { status: 429, headers: { "retry-after": "60" } }
    const body = await read(req, mostBytes)
    if (!body) return { status: 413 }
    const silent = urgency === "very-low", payload = JSON.stringify({ aps: silent ? { "content-available": 1 } : outside, p: body.toString("base64") })
    if (payload.length > applesMost) return { status: 413 }
    const { status, why, never } = await apple.send({ token: pass.token, payload, silent, ...(topic === undefined ? {} : { collapse: topic }), until: now() + Math.min(Number(ttl), longestTtl) * 1000 })
    if (status === 200) return { status: 201 }
    if (status === 410 || (status === 400 && why === "BadDeviceToken")) return { status: 410 }
    if (status === 429) return { status: 429, headers: { "retry-after": "60" } }
    // Something between this relay and Apple is wrong, never what the server sent. So it tries again later. That holds for a wrong topic too, or every phone would lose its address over one wrong setting.
    say(`Apple: ${status || "no answer"} ${why}`.trimEnd())
    if (!status && !never) return { status: 504 } // Apple may have it
    return { status: 503, headers: { "retry-after": "60" } }
  }
  async function reply(req: http.IncomingMessage): Promise<Reply> {
    const { pathname } = new URL(req.url ?? "/", origin)
    if (req.method === "GET" && pathname === "/health") return { status: 200, body: { ok: true } }
    if (req.method === "POST" && pathname === "/v1/addresses") return address(req)
    return req.method === "POST" && pathname.startsWith("/p/") ? push(req, pathname.slice(3)) : { status: 404 }
  }

  const server = http.createServer({ requestTimeout: 10_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, (req, res) => {
    reply(req).catch((e: Error): Reply => { if (!req.destroyed) say(`Failed: ${e.name}`); return { status: 500 } }).then(({ status, headers, body }) => {
      if (res.destroyed) return
      res.writeHead(status, { ...headers, ...(body ? { "content-type": "application/json" } : {}), ...(req.complete ? {} : { connection: "close" }) })
      res.end(body && JSON.stringify(body))
    }).catch(() => {})
  })
  server.maxConnections = 2000
  return server
}
