// How far a browser of the owner's bot may go into the home. The server says
// so for each bot, and the filter outside the browser keeps to it. Fenir itself
// stays closed unless the owner lets that bot administer it.
import net from "node:net"
import os from "node:os"
import type { Home } from "./home.ts"
import type { Way } from "./way-out.ts"

/** `others`: the home without the computer that Fenir runs on. `all`: that one too. Neither opens Fenir itself. */
export const homeLevels = ["closed", "others", "all"] as const
export type Reach = { home: (typeof homeLevels)[number]; administer: boolean }
/** Where Fenir is. `doors`: how its owner opens it, such as fenir.example.com or nas:8420. `addresses`: those of its computer, for a browser that is on another one. */
export type Fenir = { port: number; doors: string[]; addresses: string[] }

type Interfaces = ReturnType<typeof os.networkInterfaces>
const self = new net.BlockList()
self.addSubnet("127.0.0.0", 8)
self.addSubnet("0.0.0.0", 8)
self.addAddress("::1", "ipv6")
self.addAddress("::", "ipv6")

/** An address in the one form it is compared in. An IPv4 address inside an IPv6 one is that IPv4 address. */
function plain(ip: string): string {
  const bare = ip.replace(/%.*$/, "")
  if (!net.isIPv6(bare)) return bare
  const short = new URL(`http://[${bare}]`).hostname.slice(1, -1), [, a, b] = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(short) ?? []
  return a === undefined || b === undefined ? short : [a, b].flatMap((x) => { const n = parseInt(x, 16); return [n >> 8, n & 255] }).join(".")
}
const nameOf = (name: string) => { const host = name.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, ""); return net.isIP(host) ? plain(host) : host }

/** `here`: whether this runs on Fenir's own computer. `own`: ports of this computer that nothing may open, whatever the level. It looks anew for each connection. */
export function openReach(home: Home, o: { reach: () => Reach; fenir: () => Fenir; here: boolean; own?: () => number[]; interfaces?: () => Interfaces }): Way {
  const mine = (ip: string) => self.check(ip, net.isIPv6(ip) ? "ipv6" : "ipv4") || Object.values((o.interfaces ?? os.networkInterfaces)()).some((some) => some!.some((i) => plain(i.address) === ip))
  return {
    async has(address, name, port) {
      try {
        const { home: level, administer } = o.reach(), fenir = o.fenir(), ip = plain(address), here = mine(ip)
        if (here && o.own?.().includes(port)) return true
        const its = (o.here && here) || fenir.addresses.some((a) => plain(a) === ip)
        const itself = (its && port === fenir.port) || fenir.doors.some((door) => {
          const [, host, at] = /^(.*?)(?::(\d+))?$/.exec(door.includes("]") || !net.isIPv6(door) ? door : `[${door}]`)!
          return nameOf(host!) === nameOf(name) && (at === undefined ? port === 80 || port === 443 : port === Number(at))
        })
        if (itself && administer) return false
        if (level === "closed") return itself || await home.has(address, name, port) // Fenir can have a name on the internet
        return itself || (level === "others" && its)
      } catch { return true }
    },
    why: () => o.reach().home === "closed" ? undefined : "Fenir doesn't open this address for this bot: it leads to Fenir or to its computer, or there is none.\n",
  }
}
