// Whether an address is inside the home, where nothing goes that a model named.
// The home is where the network says it is, and not only the usual private
// ranges: devices there can have public IPv6 addresses. So this looks anew each
// time, since a VPN can come up at any moment. If it can't tell, it says yes.
//
// It can't see the home's own public IPv4 address, which the server finds and
// passes on with `networks`, public networks that aren't near its own and are
// behind the same router, and, in a container, the network around that. It
// knows nothing of web pages.
import dgram from "node:dgram"
import net from "node:net"
import os from "node:os"

/** What is never on the internet. */
const never4 = ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"]
/** For IPv6 it is the other way round: only this is, without what is set aside in it or holds an IPv4 address. */
const internet6 = "2000::/3", never6 = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"]
/** What a provider gives one home at most. Its router splits that, and the server sees only its own part. */
const homeBits = 48
/** Three of the internet's name servers for each kind. They show the way out, and nothing is sent to them. */
const outside = { ipv4: ["198.41.0.4", "192.5.5.241", "193.0.14.129"], ipv6: ["2001:503:ba3e::2:30", "2001:500:2f::f", "2001:7fd::1"] }

type Interfaces = ReturnType<typeof os.networkInterfaces>
const kindOf = (ip: string) => (net.isIPv6(ip) ? "ipv6" : "ipv4")

/** What names end in that only a home or an office knows (RFC 6762 and 8375, and what ICANN gives nobody), and what some routers use. */
const homeNames = /\.(localhost|local|internal|home\.arpa|home|lan|localdomain)$/
/** A site by its name. The rest is a way to this computer or into the home: an address, however it is written, a name without a dot, or one that only the home knows. */
export function hasPublicName(host: string): boolean {
  const name = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "")
  return /^(\*\.)?([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+([a-z]{2,63}|xn--[a-z0-9-]+)$/.test(name) && !homeNames.test(name)
}

/** A network as `192.0.2.0/24` or a single address, in one form. Undefined if it is neither. */
export function networkOf(text: string): string | undefined {
  const [, ip, bits] = /^([^/%]+)(?:\/(\d{1,3}))?$/.exec(text.trim()) ?? [], most = net.isIPv4(ip ?? "") ? 32 : net.isIPv6(ip ?? "") ? 128 : -1, n = bits === undefined ? most : Number(bits)
  return ip === undefined || most < 0 || n > most ? undefined : `${ip.toLowerCase()}/${n}`
}
function listOf(networks: string[]): net.BlockList {
  const list = new net.BlockList()
  for (const text of networks) {
    const network = networkOf(text)
    if (!network) throw new Error("Not a network")
    const [ip, bits] = network.split("/") as [string, string]
    list.addSubnet(ip, Number(bits), kindOf(ip))
  }
  return list
}
const never = listOf([...never4, ...never6]), internet = listOf([internet6])
/** Whether this is an address on the internet at all. It can still be one of the home's. */
export const isPublic = (ip: string): boolean => net.isIP(ip) > 0 && !never.check(ip, kindOf(ip)) && (net.isIPv4(ip) || internet.check(ip, "ipv6"))

const shared = listOf(["100.64.0.0/10"])

/** Whether whoever has this address is certainly on a network of the home. Of the ones that are on the internet too, or shared by a provider's customers and by Tailscale, only those of this computer's own networks. */
export function isNear(ip: string, interfaces = os.networkInterfaces()): boolean {
  const plain = ip.replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, "")
  return net.isIP(plain) !== 0 && (!isPublic(plain) && !shared.check(plain, kindOf(plain)) || listOf(Object.values(interfaces).flatMap((some) => some!.flatMap(({ cidr }) => cidr ?? []))).check(plain, kindOf(plain)))
}

/** Which of this computer's addresses a connection to `ip` would come from. Connecting such a socket sends nothing. */
export function ownAddressFor(ip: string): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>(), socket = dgram.createSocket(net.isIPv6(ip) ? "udp6" : "udp4")
  socket.on("error", reject)
  socket.connect(443, ip, () => { try { resolve(socket.address().address) } catch (e) { reject(e) } })
  return promise.finally(() => socket.close())
}

/** `networks`: what else is home, as its owner says. One such as `198.41.0.9 except 80,443` leaves those ports open, and a name such as fenir.example.com or nas.example.com:8420 is home wherever it leads, at that port, or as a website without one. The others are for tests. */
export function openHome(o: { networks?: () => string[]; interfaces?: () => Interfaces; ownAddressFor?: (ip: string) => Promise<string> } = {}) {
  const from = o.ownAddressFor ?? ownAddressFor

  /** The interface that a connection to `ip` would leave through. */
  async function wayTo(ip: string, all: Interfaces): Promise<string | undefined> {
    const own = await from(ip).catch(() => undefined)
    // On Linux a second address can go by a name of its own, such as "eth0:1".
    return own === undefined ? undefined : Object.keys(all).find((name) => all[name]!.some((i) => i.address === own))?.replace(/:\d+$/, "")
  }
  /** The one that most of the internet is behind. One of the three may have a route of its own. */
  async function wayOut(kind: "ipv4" | "ipv6", all: Interfaces, home: net.BlockList): Promise<string | undefined> {
    const ways = await Promise.all(outside[kind].filter((ip) => !home.check(ip, kind)).map((ip) => wayTo(ip, all)))
    return ways.find((way, i) => way !== undefined && ways.indexOf(way) !== i)
  }

  return {
    /** Whether a connection to this address could end inside the home. `name`: what was asked for. */
    async has(ip: string, name?: string, port?: number): Promise<boolean> {
      if (!net.isIP(ip) || ip.includes("%") || !isPublic(ip)) return true
      try {
        const given = o.networks?.() ?? []
        const asked = name?.toLowerCase().replace(/\.$/, "")
        if (given.some((n) => { const [host, at] = n.split(":"); return host === asked && hasPublicName(n) && (port === undefined || (at === undefined ? port === 80 || port === 443 : port === Number(at))) })) return true
        const all = (o.interfaces ?? os.networkInterfaces)(), kind = kindOf(ip)
        const attached = Object.values(all).flatMap((some) => some!).flatMap(({ address, cidr }) => {
          if (cidr === null) throw new Error("Not known how far this network goes")
          return [cidr, ...(net.isIPv6(address) && isPublic(address) ? [`${address}/${homeBits}`] : [])]
        })
        const also = given.filter((n) => !hasPublicName(n)).map((n) => { const [network, ports] = n.split(" except "); return { network: network!, open: port !== undefined && (ports?.split(",").includes(String(port)) ?? false) } })
        const home = listOf([...attached, ...also.filter((n) => !n.open).map((n) => n.network)])
        if (home.check(ip, kind)) return true
        const [way, out] = await Promise.all([wayTo(ip, all), wayOut(kind, all, home)])
        return way === undefined || way !== out
      } catch { return true }
    },
  }
}
export type Home = ReturnType<typeof openHome>
