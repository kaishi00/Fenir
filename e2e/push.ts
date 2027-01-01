// A stand-in for the browsers' push services, and for the browsers that open what comes through them. It shares no code
// with the server: it reads what RFC 8291 and RFC 8292 say that a service and a browser read.
import { createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo, Socket } from "node:net"

const b64 = (x: Buffer) => x.toString("base64url"), from64 = (x: string) => Buffer.from(x, "base64url")
export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
export type Pushed = { to: string; headers: http.IncomingHttpHeaders; body: Buffer }

/** One browser's subscription, with what it opens pushes with. */
export function subscriber(endpoint: string) {
  const ecdh = createECDH("prime256v1"), auth = randomBytes(16)
  ecdh.generateKeys()
  return {
    subscription: { endpoint, keys: { p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) } } satisfies Subscription,
    /** Throws if it was sealed for another. */
    open(body: Buffer): string {
      const salt = body.subarray(0, 16), length = body[20]!, theirs = body.subarray(21, 21 + length), sealed = body.subarray(21 + length)
      const derive = (key: Buffer, salt: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", key, salt, info, n))
      const ikm = derive(ecdh.computeSecret(theirs), auth, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), theirs]), 32)
      const d = createDecipheriv("aes-128-gcm", derive(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12))
      d.setAuthTag(sealed.subarray(-16))
      const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()])
      return plain.subarray(0, plain.lastIndexOf(2)).toString("utf8")
    },
  }
}

type How = { status: number; headers?: http.OutgoingHttpHeaders } | "cut" | "silent"
export async function pushService() {
  const got: Pushed[] = []
  const p = {
    origin: "", got,
    /** What it answers with. "cut": it takes the request and closes. "silent": it says nothing. A function: as the request is. */
    how: { status: 201, headers: {} } as How | ((headers: http.IncomingHttpHeaders) => How),
    subscriber: () => subscriber(`${p.origin}/send/${randomBytes(24).toString("base64url")}`),
    async close(): Promise<void> { server.closeAllConnections(); const closed = once(server, "close"); server.close(); await closed },
  }
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = []
    try { for await (const part of req) parts.push(part as Buffer) } catch { return } // it was closed halfway
    got.push({ to: p.origin + req.url, headers: req.headers, body: Buffer.concat(parts) })
    const how = typeof p.how === "function" ? p.how(req.headers) : p.how
    if (how === "silent") return
    if (how === "cut") return void (req.socket as Socket).destroy()
    res.writeHead(how.status, how.headers).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  p.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return p
}

/** What the server says about itself, if its signature is right. `key`: the one that the browser subscribed with. */
export function signed(headers: http.IncomingHttpHeaders, key: string): { aud: string; exp: number; sub: string } {
  const [, token, k] = /^vapid t=([^,\s]+), ?k=(\S+)$/.exec(headers.authorization ?? "") ?? []
  if (!token || k !== key) throw new Error("It isn't signed with this key")
  const [head, claims, signature] = token.split(".") as [string, string, string], point = from64(key)
  const pub = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } })
  if (JSON.parse(from64(head).toString()).alg !== "ES256" || !verify("sha256", Buffer.from(`${head}.${claims}`), { key: pub, dsaEncoding: "ieee-p1363" }, from64(signature))) throw new Error("The signature is wrong")
  return JSON.parse(from64(claims).toString())
}
export const topicOf = (chat: string) => createHash("sha256").update(chat).digest("base64url").slice(0, 32)
