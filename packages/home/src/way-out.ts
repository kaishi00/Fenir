// The one way out for what must not reach the home: an HTTP proxy that looks up
// each name itself and connects only to what it checked. It runs outside the
// box whose programs use it, so nothing they do can go around it. An encrypted
// connection stays encrypted: it sees only the site's name.
import dns from "node:dns/promises"
import http from "node:http"
import net from "node:net"
import type { Duplex } from "node:stream"
import { setTimeout as wait } from "node:timers/promises"

/** What is closed. `has`: whether a connection to this address may not be made, by the name and the port that were asked for. `why`: what is said then, if not the usual. `named`: whether the person allowed this very name in the home. */
export type Way = { has(ip: string, name: string, port: number): Promise<boolean>; why?(): string | undefined; named?(name: string, port: number): boolean }
/** `again`: looks again at what is open, and ends what may not be any more. */
export type WayOut = http.Server & { again(): Promise<void> }
type Ip = { address: string; family: number }
class Closed extends Error {}

/** Only between one and the next, never passed on. */
const forThisHop = ["connection", "keep-alive", "proxy-connection", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]
const connectMs = 15_000

/** `resolve`: how a name becomes addresses, and `ms`: how long finding and reaching a site may take, for tests. The caller listens and closes. */
export function openWayOut(way: Way, o: { resolve?: (name: string) => Promise<Ip[]>; ms?: number } = {}): WayOut {
  const ms = o.ms ?? connectMs
  const resolve = o.resolve ?? ((name) => dns.lookup(name, { all: true }))

  /** What is on its way or open, by who asked for it. */
  const open = new Map<Duplex | http.ServerResponse, { name: string; port: number; ips: Ip[] }>()
  const closed = async (ips: Ip[], name: string, port: number) => Promise.all(ips.map((ip) => way.has(ip.address, name, port)))
  let round = 0

  /** Nobody waits for it any more: they left, or were told that it took too long. */
  const gone = (near: Duplex | http.ServerResponse) => near.destroyed || near.writableEnded
  /** A lookup that got no answer is tried again until the time is up. That there is no such name counts as an answer, but not at once for one that the person allowed: devices at home answer for themselves, and one can miss the question. */
  async function find(name: string, port: number, near: Duplex | http.ServerResponse): Promise<Ip[]> {
    for (let n = 1; ; n++) {
      try { return await resolve(name) } catch (e) {
        if (gone(near) || !((e as NodeJS.ErrnoException).code === "EAI_AGAIN" || (n < 4 && way.named?.(name, port)))) throw e
      }
      await wait(250 * n)
      if (gone(near)) throw new Closed()
    }
  }

  /** Where a connection to it may go: those of its addresses that are outside. Without a way to IPv6, only the others are. `near`: who asked. What was opened for them ends with them. */
  async function check(host: string, port: number, near: Duplex | http.ServerResponse): Promise<Ip[]> {
    const name = host.replace(/^\[|\]$/g, ""), ips = net.isIP(name) ? [{ address: name, family: net.isIP(name) }] : await find(name, port, near)
    for (;;) {
      const now = round, inside = await closed(ips, name, port), may = ips.filter((_, i) => !inside[i])
      if (now !== round) continue // what may be opened changed meanwhile
      if (!may.length || gone(near)) throw new Closed()
      open.set(near, { name, port, ips: may })
      near.on("close", () => open.delete(near))
      return may
    }
  }
  /** Calls `late` when it took too long, unless what this gives back was called before. */
  const within = (late: () => void) => { const timer = setTimeout(late, ms); return () => clearTimeout(timer) }
  const to = (ips: Ip[]): net.LookupFunction => (_name, { all }, done) => { if (all) done(null, ips); else done(null, ips[0]!.address, ips[0]!.family) }
  /** The same words whether there is no such name or it is at home, so nobody can look around in there. */
  const refusal = () => way.why?.() ?? "Fenir doesn't open this address: it is inside the home, or there is none.\n"

  const silent = "The site didn't answer.\n"

  const server = http.createServer(async (req, res) => {
    const no = (status: number, why: string) => { if (res.headersSent) res.destroy(); else res.writeHead(status, { "content-type": "text/plain" }).end(why) }
    const url = URL.parse(req.url ?? "")
    if (url?.protocol !== "http:" || url.port === "0") return no(400, "This only passes requests on.\n")
    url.username = url.password = "" // whoever sends one has it in a header of its own
    let ips: Ip[], out: http.ClientRequest | undefined
    const reached = within(() => { out?.destroy(); no(502, silent) })
    res.on("close", () => { reached(); out?.destroy() })
    try { ips = await check(url.hostname, Number(url.port || 80), res) } catch { reached(); return no(403, refusal()) }
    if (res.destroyed || res.headersSent) return
    const headers = { ...req.headers }, also = String(req.headers.connection ?? "").split(",").map((h) => h.trim().toLowerCase())
    for (const h of [...forThisHop, ...also]) delete headers[h]
    // The address and the name in it have to be the same, or a site could be asked for another's.
    headers.host = url.host
    if (req.headers["transfer-encoding"] !== undefined) headers["transfer-encoding"] = "chunked" // Node adds it by itself only for some methods
    out = http.request(url, { method: req.method!, headers, agent: false, lookup: to(ips) }, (answer) => {
      const back = { ...answer.headers }
      for (const h of forThisHop) delete back[h]
      res.writeHead(answer.statusCode!, back)
      answer.pipe(res)
      answer.on("error", () => res.destroy())
    })
    out.on("socket", (s) => s.on("connect", reached))
    out.on("error", () => { reached(); no(502, silent) })
    req.pipe(out)
  })

  server.on("connect", async (req, near: Duplex & { destroySoon?(): void }, first: Buffer) => {
    near.on("error", () => near.destroy())
    const no = (status: string, why: string) => near.end(`HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(why)}\r\nConnection: close\r\n\r\n${why}`)
    const [, host, port] = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? "") ?? [], n = Number(port)
    if (host === undefined || !(n > 0 && n < 65536)) return no("400 Bad Request", "This needs a name and a port.\n")
    let ips: Ip[], far: net.Socket | undefined, open = false, over = false
    const reached = within(() => { over = true; far?.destroy(); no("502 Bad Gateway", silent) })
    near.on("close", () => { reached(); far?.destroy() })
    try { ips = await check(host, n, near) } catch { reached(); return over ? undefined : no("403 Forbidden", refusal()) }
    if (near.destroyed || over) return
    const site = far = net.connect({ host: host.replace(/^\[|\]$/g, ""), port: n, lookup: to(ips), autoSelectFamily: true })
    site.on("connect", () => {
      open = true
      reached()
      near.write("HTTP/1.1 200 OK\r\n\r\n")
      if (first.length) site.write(first)
      near.pipe(site).pipe(near)
    })
    site.on("error", () => { reached(); if (open) near.destroy(); else if (!over) no("502 Bad Gateway", silent) })
    site.on("close", () => { if (open) near.destroySoon ? near.destroySoon() : near.end() }) // once a slow reader has all of it
  })
  server.on("upgrade", (_req, near) => near.destroy()) // programs use CONNECT for those
  server.on("clientError", (_e, near) => near.destroy())
  return Object.assign(server, {
    async again() {
      round++
      await Promise.all([...open].map(async ([near, { ips, name, port }]) => { if ((await closed(ips, name, port)).some(Boolean)) near.destroy() }))
    },
  })
}
