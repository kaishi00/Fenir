// A stand-in for Apple's push service, which takes what the relay hands over.
import { generateKeyPairSync, verify } from "node:crypto"
import { once } from "node:events"
import http2, { type ServerHttp2Session, type ServerHttp2Stream } from "node:http2"
import type { AddressInfo } from "node:net"

export type Handed = { token: string; headers: http2.IncomingHttpHeaders; payload: { aps: Record<string, unknown>; p: string } }
export async function appleService() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" }), got: Handed[] = [], links = new Set<ServerHttp2Session>()
  const a = {
    at: "", got, links,
    publisher: { key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, keyId: "KEY1234567", team: "TEAM123456", topic: "com.example.fenir" },
    /** What it answers with. "cut": it takes the request and closes. "silent": it says nothing. */
    how: { status: 200 } as { status: number; reason?: string; afterMs?: number } | "cut" | "silent",
    /** Whether the relay signed with the publisher's key. */
    signed(h: Handed): boolean {
      const [head, claims, signature] = String(h.headers.authorization).replace(/^bearer /, "").split(".") as [string, string, string]
      return JSON.parse(Buffer.from(head, "base64url").toString()).kid === a.publisher.keyId && JSON.parse(Buffer.from(claims, "base64url").toString()).iss === a.publisher.team
        && verify("sha256", Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))
    },
    async close(): Promise<void> { for (const l of links) l.destroy(); const closed = once(server, "close"); server.close(); await closed },
  }
  const server = http2.createServer()
  server.on("session", (l) => { links.add(l); l.on("close", () => links.delete(l)).on("error", () => {}) })
  server.on("stream", async (s: ServerHttp2Stream, headers) => {
    s.on("error", () => {})
    let body = ""
    for await (const part of s.setEncoding("utf8")) body += part
    got.push({ token: String(headers[":path"]).replace("/3/device/", ""), headers, payload: JSON.parse(body) })
    if (a.how === "silent") return
    if (a.how === "cut") return void s.session?.destroy()
    const { status, reason, afterMs } = a.how
    if (afterMs) await new Promise((go) => setTimeout(go, afterMs))
    if (s.destroyed) return
    s.respond({ ":status": status })
    s.end(reason ? JSON.stringify({ reason }) : undefined)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  a.at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return a
}
