// The one way out for what must not reach the home: an HTTP proxy that looks up
// each name itself and connects only to what it checked. It runs outside the
// box whose programs use it, so nothing they do can go around it. An encrypted
// connection stays encrypted: it sees only the site's name.
import dns from "node:dns/promises"
import http from "node:http"
import net from "node:net"
import type { Home } from "./home.ts"

type Ip = { address: string; family: number }
class Closed extends Error {}

/** Only between one and the next, never passed on. */
const forThisHop = ["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]
const connectMs = 15_000

/** `resolve`: how a name becomes addresses, for tests. The caller listens and closes. */
export function openWayOut(home: Home, o: { resolve?: (name: string) => Promise<Ip[]> } = {}): http.Server {
  const resolve = o.resolve ?? ((name) => dns.lookup(name, { all: true }))

  /** Where a connection to it may go. One address in the home closes the name, since what it means there isn't what it means outside. */
  async function check(host: string): Promise<Ip[]> {
    const name = host.replace(/^\[|\]$/g, ""), ips = net.isIP(name) ? [{ address: name, family: net.isIP(name) }] : await resolve(name)
    if (!ips.length || (await Promise.all(ips.map((ip) => home.has(ip.address)))).some(Boolean)) throw new Closed()
    return ips
  }
  const to = (ips: Ip[]): net.LookupFunction => (_name, { all }, done) => { if (all) done(null, ips); else done(null, ips[0]!.address, ips[0]!.family) }
  /** The same words whether there is no such name or it is at home, so nobody can look around in there. */
  const refusal = "Fenir doesn't open this address: it is inside the home, or there is none.\n"

  const server = http.createServer(async (req, res) => {
    const no = (status: number, why: string) => { if (res.headersSent) res.destroy(); else res.writeHead(status, { "content-type": "text/plain" }).end(why) }
    const url = URL.parse(req.url ?? "")
    if (url?.protocol !== "http:") return no(400, "This only passes requests on.\n")
    let ips: Ip[]
    try { ips = await check(url.hostname) } catch { return no(403, refusal) }
    if (res.destroyed) return
    const headers = { ...req.headers }, also = String(req.headers.connection ?? "").split(",").map((h) => h.trim().toLowerCase())
    for (const h of [...forThisHop, ...also]) delete headers[h]
    // The address and the name in it have to be the same, or a site could be asked for another's.
    headers.host = url.host
    const out = http.request(url, { method: req.method!, headers, agent: false, lookup: to(ips) }, (answer) => {
      const back = { ...answer.headers }
      for (const h of forThisHop) delete back[h]
      res.writeHead(answer.statusCode!, back)
      answer.pipe(res)
      answer.on("error", () => res.destroy())
    })
    out.setTimeout(connectMs, () => { if (!out.socket || out.socket.connecting) out.destroy(new Error("late")) })
    out.on("error", () => no(502, "The site didn't answer.\n"))
    res.on("close", () => out.destroy())
    req.pipe(out)
  })

  server.on("connect", async (req, near: net.Socket, first: Buffer) => {
    near.on("error", () => near.destroy())
    const no = (status: string, why: string) => near.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(why)}\r\nConnection: close\r\n\r\n${why}`)
    const [, host, port] = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? "") ?? [], n = Number(port)
    if (host === undefined || !(n > 0 && n < 65536)) return no("400 Bad Request", "This needs a name and a port.\n")
    let ips: Ip[]
    try { ips = await check(host) } catch { return no("403 Forbidden", refusal) }
    if (near.destroyed) return
    const far = net.connect({ host: host.replace(/^\[|\]$/g, ""), port: n, lookup: to(ips), autoSelectFamily: true })
    const late = setTimeout(() => far.destroy(new Error("late")), connectMs)
    let open = false
    far.on("connect", () => {
      open = true
      clearTimeout(late)
      near.write("HTTP/1.1 200 OK\r\n\r\n")
      if (first.length) far.write(first)
      near.pipe(far).pipe(near)
    })
    far.on("error", () => { clearTimeout(late); if (open) near.destroy(); else no("502 Bad Gateway", "The site didn't answer.\n") })
    far.on("close", () => { if (open) near.destroy() })
    near.on("close", () => { clearTimeout(late); far.destroy() })
  })
  server.on("upgrade", (_req, near) => near.destroy()) // programs use CONNECT for those
  server.on("clientError", (_e, near) => near.destroy())
  return server
}
