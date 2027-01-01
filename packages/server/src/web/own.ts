// The home's own public IPv4 address. A router can lead from there back inside,
// past every check of private addresses. The router itself says which one it is,
// so nobody outside is asked. Behind Fenir's own public names it is mostly the same.
import { execFile } from "node:child_process"
import dgram from "node:dgram"
import dns from "node:dns/promises"
import fs from "node:fs"
import net from "node:net"
import { promisify } from "node:util"
import { hasPublicName, isPublic } from "@fenir/home"

const everyMs = 600_000, againMs = 30_000, triesMs = [250, 500, 1000], run = promisify(execFile)
/** What everyone outside can open there too, such as the family's own website. */
const websites = [80, 443]

/** The router's address in what the system says of its routes. Undefined if there is none. */
export function routerIn(said: string, system: NodeJS.Platform): string | undefined {
  if (system === "darwin") { const ip = /^\s*gateway:\s*(\S+)/m.exec(said)?.[1]; return ip && net.isIPv4(ip) ? ip : undefined }
  const rows = said.split("\n").map((line) => line.trim().split(/\s+/))
  const ways = system === "win32"
    ? rows.filter((r) => r[0] === "0.0.0.0" && r[1] === "0.0.0.0").map((r) => ({ ip: r[2]!, far: Number(r[4]) }))
    // Linux writes an address as one number, its last byte first.
    : rows.filter((r) => r[1] === "00000000" && r[7] === "00000000" && /^[0-9A-F]{8}$/.test(r[2]!) && r[2] !== "00000000").map((r) => ({ ip: [...Buffer.from(r[2]!, "hex")].reverse().join("."), far: Number(r[6]) }))
  return ways.filter((w) => net.isIPv4(w.ip)).sort((a, b) => a.far - b.far)[0]?.ip
}
async function router(): Promise<string | undefined> {
  const system = process.platform, ask = async (program: string, args: string[]) => (await run(program, args, { timeout: 5000, windowsHide: true })).stdout
  return routerIn(system === "linux" ? fs.readFileSync("/proc/net/route", "utf8") : system === "darwin" ? await ask("/sbin/route", ["-n", "get", "default"]) : await ask("route", ["print", "-4", "0.0.0.0"]), system)
}

/** Asks a router which address it has outside, as NAT-PMP says (RFC 6886). Undefined if it doesn't answer. */
export async function addressOutside(router: string, port = 5351): Promise<string | undefined> {
  const { promise, resolve } = Promise.withResolvers<string | undefined>(), socket = dgram.createSocket("udp4"), timers: NodeJS.Timeout[] = []
  socket.on("error", () => resolve(undefined))
  socket.on("message", (m) => { if (m.length >= 12 && m[0] === 0 && m[1] === 128) resolve(m.readUInt16BE(2) === 0 ? [...m.subarray(8, 12)].join(".") : undefined) })
  // Only an answer of its own arrives at a socket that is connected to it.
  socket.connect(port, router, () => {
    let at = 0
    for (const ms of triesMs) { timers.push(setTimeout(() => socket.send(Buffer.from([0, 0])), at)); at += ms }
    timers.push(setTimeout(() => resolve(undefined), at))
  })
  return promise.finally(() => { for (const t of timers) clearTimeout(t); socket.close() })
}

/** Addresses, by the name of Fenir's that leads there. What the router said is under "". */
export type Found = Record<string, string[]>

/** `names`: what Fenir itself goes by, with a port where it isn't a website's. `saved`: where what it found is kept, so that a start doesn't have to wait for it. The rest is for tests. */
export function openOwn(o: { names: () => string[]; saved?: { get(): Found; set(all: Found): void }; router?: () => Promise<string | undefined>; outside?: typeof addressOutside; resolve?: (name: string) => Promise<{ address: string }[]>; now?: () => number }) {
  const now = o.now ?? Date.now, resolve = o.resolve ?? ((name) => dns.lookup(name, { all: true }))
  let found = o.saved?.get() ?? {}, next = -Infinity, waitMs = againMs, by = "", looking: Promise<void> = Promise.resolve()

  async function look(): Promise<void> {
    const at = await (o.router ?? router)().catch(() => undefined)
    // One with a public address is a provider's, as where Fenir runs on a rented computer.
    const its = at === undefined || isPublic(at) ? undefined : await (o.outside ?? addressOutside)(at)
    // Who doesn't answer now hasn't taken back what it said before.
    let silent = at !== undefined && !isPublic(at) && !its
    const behind = await Promise.all(o.names().filter(hasPublicName).map(async (door) => { const name = door.replace(/:\d+$/, ""); return [name, await resolve(name).then((all) => all.map((x) => x.address), () => { silent = true; return found[name] ?? [] })] as const }))
    found = { "": its ? [its] : found[""] ?? [], ...Object.fromEntries(behind) }
    o.saved?.set(found)
    // Asked again soon, and later each time, until that is as rare as for the others.
    if (silent) { next = Math.min(next, now() + waitMs); waitMs = Math.min(waitMs * 2, everyMs) } else waitMs = againMs
  }
  /** Networks that are home, and Fenir's own names, as for `openHome`. It looks again now and then, since a provider can change it, and when Fenir has a new name. */
  function own(): string[] {
    const names = o.names().filter(hasPublicName)
    if (now() >= next || names.join() !== by) { next = now() + everyMs; by = names.join(); looking = look().catch((e) => console.error(`The home's own address can't be found: ${(e as Error).message}`)) }
    // Its owner signed in at an address itself, so that leads to Fenir too. One of IPv6 is the computer's own, which the home check knows.
    const signedIn = o.names().map((door) => door.replace(/:\d+$/, "")).filter(net.isIPv4)
    return [...[...new Set([...Object.values(found).flat(), ...signedIn])].filter(isPublic).map((ip) => `${ip} except ${websites.join(",")}`), ...names]
  }
  own()
  return Object.assign(own, { /** Until what it looks for now is known. */ known: () => looking })
}
