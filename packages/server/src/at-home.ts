// Fenir at an address of the home's own network, so that a browser there opens
// it without anything set up first. Whoever comes from elsewhere is not
// answered: reaching Fenir from outside is the owner's choice (away/open.ts).
import type http from "node:http"
import net from "node:net"
import os from "node:os"
import { isNear, isPublic, ownAddressFor } from "@fenir/home"

type Interfaces = ReturnType<typeof os.networkInterfaces>

/** A device in the home. Stricter than for an app, whose way in is encrypted: the ones beside a rented server are strangers, over IPv6 too, where some providers give several customers one network. One is rented if it has an IPv4 address of the internet, or none that a home's router gave it. */
export function fromHome(ip: string, interfaces: Interfaces = os.networkInterfaces()): boolean {
  const plain = ip.replace(/^::ffff:(?=\d+\.)/i, "")
  const own = Object.entries(interfaces).filter(([name]) => !notTheHome.test(name)).flatMap(([, some]) => some!).filter((i) => i.family === "IPv4" && !i.internal)
  const rented = !own.length || own.some((i) => isPublic(i.address))
  return isNear(plain, net.isIPv4(plain) || rented ? {} : interfaces)
}
export const isLoopback = (ip: string): boolean => /^(::ffff:)?127\.|^::1$/i.test(ip)

/** Networks that only exist inside this computer, and VPNs, which the home's other devices aren't on. */
const notTheHome = /^(lo\b|docker|br-|veth|virbr|vmnet|vboxnet|podman|cni|flannel|cali|lxc|lxd|utun|tun|tap|wg|ppp|ipsec|tailscale|zt|nordlynx|proton|bridge1)|vethernet|virtual|vmware|hyper-v|wsl|vpn|loopback/i

/** Where the home's devices open Fenir, the likeliest first. None on a computer that isn't in a home, such as a rented server. */
export async function homeAddresses(port: number, o: { interfaces?: () => Interfaces; wayOut?: () => Promise<string> } = {}): Promise<string[]> {
  const out = await (o.wayOut ?? (() => ownAddressFor("198.41.0.4")))().catch(() => undefined)
  const all = Object.entries((o.interfaces ?? os.networkInterfaces)()).filter(([name]) => !notTheHome.test(name)).flatMap(([, some]) => some!).filter((i) => i.family === "IPv4" && !i.internal).map((i) => i.address)
  if (out !== undefined && all.includes(out) && !fromHome(out, {})) return [] // it is on the internet itself
  return [...new Set(all)].filter((ip) => !isPublic(ip) && fromHome(ip, {}) && !ip.startsWith("169.254.")).sort((a, b) => Number(b === out) - Number(a === out)).map((ip) => `http://${ip}:${port}`)
}

/** Listens at every address of this computer, and hangs up on whoever isn't in the home before anything is read. */
export function listenAtHome(web: http.Server, port: number, near: (ip: string) => boolean = fromHome): void {
  web.on("connection", (s) => { if (!near(s.remoteAddress ?? "")) s.destroy() })
  web.listen(port) // without IPv6 that is every IPv4 address
}
