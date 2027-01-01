// Opens an address that a model named. Nothing else on the server does. It goes
// only to the internet, never into the home, and says nothing of who asks.
import dns from "node:dns/promises"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import zlib from "node:zlib"
import { Refused } from "../commands.ts"
import type { Home } from "@fenir/home"

/** `address`: where it was in the end. `type`: as the site says, or empty. */
export type Opened = { address: string; type: string; charset?: string; bytes: Buffer<ArrayBuffer> }
type Ip = { address: string; family: number }

const mostRedirects = 5, longestMs = 10_000, mostBytes = (type: string, start: Buffer) => (/pdf$|^image\//.test(type) || (!type && start.toString("latin1", 0, 5) === "%PDF-") ? 25 : 5) * 2 ** 20
const unpacks: Record<string, () => zlib.Unzip | zlib.BrotliDecompress | zlib.ZstdDecompress> = { gzip: zlib.createUnzip, "x-gzip": zlib.createUnzip, deflate: zlib.createUnzip, br: zlib.createBrotliDecompress, zstd: zlib.createZstdDecompress }

/** An address in the one form it is compared in: without what is after `#`. Undefined if it is none, or has a name or a password in it. */
export function tidy(address: string): string | undefined {
  const url = URL.parse(address.trim())
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return undefined
  url.hash = ""
  return url.href
}

/** Something else than `signal` can wait for, given up on when that comes. */
function until<T>(signal: AbortSignal, waits: Promise<T>): Promise<T> {
  const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(signal.reason)
  if (signal.aborted) stop()
  signal.addEventListener("abort", stop, { once: true })
  return Promise.race([stopped.promise, waits]).finally(() => signal.removeEventListener("abort", stop))
}

/**
 * `names`: those that Fenir itself goes by. `also`: one address and port that may be opened all the same, which only a
 * test's code can give. `resolve`: how a name becomes addresses, and `ms`: how long all of it may take, for tests too.
 */
export function openOutside(home: Home, o: { names?: () => string[]; also?: { address: string; port: number } | undefined; resolve?: (name: string) => Promise<Ip[]>; ms?: number } = {}) {
  const resolve = o.resolve ?? ((name) => dns.lookup(name, { all: true }))

  /** Where a connection to it may go. Throws if it may go nowhere. */
  async function check(url: URL): Promise<Ip[]> {
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80)), name = url.hostname.replace(/^\[|\]$/g, "")
    if (!/^https?:$/.test(url.protocol)) throw new Refused("Only addresses that begin with http or https can be opened.")
    if (url.username || url.password) throw new Refused("An address with a name or a password in it isn't opened.")
    if (url.port === "0") throw new Refused("There is no site at this address.") // the program would take the usual one instead
    if (o.names?.().includes(name.replace(/\.$/, "").toLowerCase())) throw new Refused("That is Fenir's own address, which isn't opened.")
    const ips = net.isIP(name) ? [{ address: name, family: net.isIP(name) }] : await resolve(name).catch(() => [])
    if (!ips.length) throw new Refused("There is no site at this address.")
    const inside = await Promise.all(ips.map((ip) => (ip.address === o.also?.address && port === o.also.port ? false : home.has(ip.address, name, port)))), may = ips.filter((_, i) => !inside[i])
    if (!may.length) throw new Refused("This address is inside the home, or Fenir can't tell that it isn't. It isn't opened.")
    return may
  }

  /** One request, up to where its answer begins. It connects only to what was checked. */
  async function ask(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
    const ips = await check(url), { promise, resolve: came, reject } = Promise.withResolvers<http.IncomingMessage>()
    signal.throwIfAborted()
    const lookup: net.LookupFunction = (_name, { all }, done) => { if (all) done(null, ips); else done(null, ips[0]!.address, ips[0]!.family) }
    const req = (url.protocol === "https:" ? https : http).request(url, { agent: false, lookup, signal, headers: { "user-agent": "Fenir", accept: "text/html, application/xhtml+xml, text/*;q=0.9, */*;q=0.5", "accept-encoding": "gzip, deflate, br, zstd" } }, came)
    req.on("error", reject)
    req.end()
    return promise
  }

  async function bytesOf(res: http.IncomingMessage, type: string, signal: AbortSignal, upTo?: number): Promise<Buffer<ArrayBuffer>> {
    const packed = (res.headers["content-encoding"] ?? "").trim().toLowerCase(), unpack = Object.hasOwn(unpacks, packed) ? unpacks[packed]!() : undefined
    if (packed && packed !== "identity" && !unpack) throw new Refused("The site sent this packed in a way that can't be read.")
    const all: Buffer[] = []
    let size = 0, begins = Buffer.alloc(0)
    const from = unpack ? res.pipe(unpack) : res
    res.on("error", (e) => from.destroy(e)) // also when `signal` comes
    try {
      for await (const part of from as AsyncIterable<Buffer>) {
        signal.throwIfAborted() // all can have come, and only unpacking be left
        if (begins.length < 5) begins = Buffer.concat([begins, part.subarray(0, 5)]) // its first bytes can come one by one
        const most = upTo ?? mostBytes(type, begins)
        if ((size += part.length) > most) throw new Refused(`This is too large: more than ${most / 2 ** 20} MB.`)
        all.push(part)
      }
    } finally { res.destroy(); from.destroy() }
    return Buffer.concat(all)
  }

  return {
    /** Refuses an address that `open` would refuse for where it is. */
    async check(address: string): Promise<void> {
      const url = URL.parse(address)
      if (!url) throw new Refused("That isn't an address.")
      await check(url)
    },
    /** `takes`: whether this type of thing can be read. Without that, nothing more of it is loaded. `upTo`: how many bytes, if that isn't to go by what the site calls it. `leads`: throws if it may not go on to another site that it is led to. */
    async open(address: string, signal: AbortSignal, takes: (type: string) => boolean = () => true, ms = longestMs, upTo?: number, leads: (address: string) => void = () => {}): Promise<Opened> {
      const late = AbortSignal.timeout(o.ms ?? ms), end = new AbortController(), all = AbortSignal.any([signal, late, end.signal])
      try {
        let url = URL.parse(address)
        if (!url) throw new Refused("That isn't an address.")
        for (let n = 0; ; n++) {
          const res = await until(all, ask(url, all)), { statusCode: status = 0, headers } = res
          if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
            res.destroy()
            if (n === mostRedirects) throw new Refused("The site leads on to other addresses again and again.")
            const next = URL.parse(headers.location, url)
            if (!next) throw new Refused("The site leads on to something that isn't an address.")
            if (next.host !== url.host) leads(next.href)
            url = next
            continue
          }
          if (status < 200 || status > 299) throw new Refused(`The site answered with the error ${status}.`)
          const [type = "", ...more] = (headers["content-type"] ?? "").split(";").map((x) => x.trim()), charset = more.map((x) => /^charset\s*=\s*"?([\w:.-]+)/i.exec(x)?.[1]).find((x) => x)
          if (!takes(type.toLowerCase())) throw new Refused(`What is at this address can't be read. It is of the type ${/^[\w.+/-]{1,100}$/.test(type) ? type : "unknown"}.`)
          url.hash = ""
          return { address: url.href, type: type.toLowerCase(), ...(charset ? { charset } : {}), bytes: await bytesOf(res, type.toLowerCase(), all, upTo) }
        }
      } catch (e) {
        if (signal.aborted) throw signal.reason
        if (e instanceof Refused) throw e
        throw new Refused(late.aborted ? "The site took too long." : /CERT|SSL|TLS|SIGNATURE/.test((e as NodeJS.ErrnoException).code ?? "") ? "The site can't show that it is the one it says it is." : "The site didn't answer, or broke off.")
      } finally { end.abort() } // nothing stays open, whatever happened
    },
  }
}
export type Outside = ReturnType<typeof openOutside>
