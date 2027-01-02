import assert from "node:assert/strict"
import net from "node:net"
import os from "node:os"
import { test } from "node:test"
import { hasPublicName, isNear, networkOf, openHome } from "../src/home.ts"

type Interfaces = ReturnType<typeof os.networkInterfaces>
const at = (address: string, bits: number, cidr: string | null = `${address}/${bits}`) => ({ address, cidr, netmask: "", mac: "", internal: false, family: net.isIPv6(address) ? "IPv6" : "IPv4", ...(net.isIPv6(address) ? { scopeid: 0 } : {}) }) as os.NetworkInterfaceInfo
/** A computer with these interfaces. `routes`: what leaves from which of its addresses, the closest first. */
function computer(interfaces: Interfaces, routes: [string, string][]) {
  return {
    interfaces: () => interfaces,
    ownAddressFor: async (ip: string) => {
      for (const [network, own] of routes) {
        const list = new net.BlockList(), [start, bits] = network.split("/") as [string, string], kind = net.isIPv6(start) ? "ipv6" as const : "ipv4" as const
        list.addSubnet(start, Number(bits), kind)
        if (net.isIPv6(ip) === net.isIPv6(start) && list.check(ip, kind)) return own
      }
      throw new Error("ENETUNREACH")
    },
  }
}
const own6 = "2a02:8109:1234:5600::10", usual = (): Interfaces => ({ lo: [at("127.0.0.1", 8), at("::1", 128)], eth0: [at("192.168.1.10", 24), at(own6, 128), at("fe80::10", 64)] })
const everywhere: [string, string][] = [["0.0.0.0/0", "192.168.1.10"], ["::/0", own6]]
const has = (home: ReturnType<typeof openHome>, ips: string[]) => Promise.all(ips.map((ip) => home.has(ip)))
const all = (x: boolean[], what: boolean) => x.every((y) => y === what)

test("what is never on the internet is home, up to the ends of each range", { tags: ["web.read"] }, async () => {
  const home = openHome(computer(usual(), everywhere))
  const inside = ["0.0.0.0", "0.255.255.255", "10.0.0.1", "10.255.255.255", "100.64.0.0", "100.127.255.255", "127.0.0.1", "127.255.255.255", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.1", "192.0.2.1", "192.88.99.1", "192.168.0.1", "192.168.255.255", "198.18.0.1", "198.19.255.255", "198.51.100.1", "203.0.113.1", "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.255",
    "::", "::1", "::8.8.8.8", "::ffff:8.8.8.8", "::ffff:192.168.1.1", "::ffff:c0a8:101", "64:ff9b::808:808", "64:ff9b:1::1", "100::1", "2001::1", "2001:0:4136:e378::1", "2001:db8::1", "2002:c0a8:101::1", "2002:808:808::1", "3fff::1", "5f00::1", "fc00::1", "fd12:3456::1", "fe80::1", "fe80::1%eth0", "fec0::1", "ff02::1", "home", "", "1.2.3"]
  for (const ip of inside) assert.equal(await home.has(ip), true, ip)
  for (const ip of ["1.0.0.1", "9.255.255.255", "11.0.0.0", "100.63.255.255", "100.128.0.0", "126.0.0.1", "128.0.0.1", "169.253.0.1", "172.15.255.255", "172.32.0.0", "192.167.255.255", "192.169.0.0", "198.17.255.255", "198.20.0.0", "223.255.255.255", "2001:200::1", "2001:4860:4860::8888", "2606:4700:4700::1111", "2a00:1450::1"]) assert.equal(await home.has(ip), false, ip)
})

test("a public address in a network that the server is attached to is home, and so is all of its /48", { tags: ["web.read"] }, async () => {
  const interfaces = usual(), home = openHome(computer(interfaces, everywhere))
  assert.ok(all(await has(home, ["2a02:8109:1234:5600::99", "2a02:8109:1234:56ff::1", "2a02:8109:1234:ffff:1:2:3:4", "2a02:8109:1234::"]), true))
  assert.ok(all(await has(home, ["2a02:8109:1235::1", "2a02:8109:1233:ffff::1", "81.2.3.99"]), false))
  // It comes up while the server runs.
  interfaces.eth1 = [at("81.2.3.4", 24)]
  assert.deepEqual(await has(home, ["81.2.3.99", "81.2.4.1"]), [true, false])
  interfaces.eth1.push(at("2a01:4f8:1:2::1", 64))
  assert.deepEqual(await has(home, ["2a01:4f8:1:2::9", "2a01:4f8:1:3::9", "2a01:4f8:2::9"]), [true, true, false])
})

test("what leaves another way than the rest of the internet is home", { tags: ["web.read"] }, async () => {
  const interfaces = usual(), routes = [...everywhere], home = openHome(computer(interfaces, routes))
  assert.deepEqual(await has(home, ["81.2.3.4", "2a01:4f8::1"]), [false, false])
  interfaces.tailscale0 = [at("100.90.1.2", 32), at("fd7a:115c:a1e0::2", 128)]
  routes.unshift(["81.2.3.0/24", "100.90.1.2"], ["2a01:4f8::/32", "fd7a:115c:a1e0::2"])
  assert.deepEqual(await has(home, ["81.2.3.4", "2a01:4f8::1", "81.2.4.4", "2a01:4f9::1"]), [true, true, false, false])
  // All of the internet leaves through the VPN, and only what is near doesn't.
  routes.splice(0, routes.length, ["81.2.3.0/24", "192.168.1.10"], ["0.0.0.0/0", "100.90.1.2"], ["::/0", "fd7a:115c:a1e0::2"])
  assert.deepEqual(await has(home, ["81.2.3.4", "81.2.4.4", "2a01:4f8::1"]), [true, false, false])
  // One of the name servers that show the way has a way of its own. With two of them nobody can tell.
  routes.splice(0, routes.length, ["198.41.0.4/32", "100.90.1.2"], ...everywhere)
  assert.equal(await home.has("81.2.4.4"), false)
  routes.unshift(["192.5.5.241/32", "127.0.0.1"])
  assert.equal(await home.has("81.2.4.4"), true)
  // A second address of the same network card is the same way.
  interfaces["eth0:1"] = [at("192.168.1.11", 24)]
  routes.splice(0, routes.length, ["81.2.4.0/24", "192.168.1.11"], ...everywhere)
  assert.equal(await home.has("81.2.4.4"), false)
})

test("the owner's own list counts at once, and what can't be told is home", { tags: ["web.read"] }, async () => {
  let networks: string[] = []
  const computer4 = { lo: [at("127.0.0.1", 8)], eth0: [at("192.168.1.10", 24)] }, home = openHome({ ...computer(computer4, [["0.0.0.0/0", "192.168.1.10"]]), networks: () => networks })
  assert.deepEqual(await has(home, ["81.2.3.4", "2a01:4f8::1"]), [false, true]) // there is no way to the second
  networks = ["81.2.3.0/24"]
  assert.deepEqual(await has(home, ["81.2.3.4", "81.2.4.4"]), [true, false])
  networks = ["nonsense"]
  assert.equal(await home.has("81.2.4.4"), true)
  for (const broken of [
    { interfaces: () => { throw new Error("no") } }, { interfaces: () => ({ eth0: [at("192.168.1.10", 24, null)] }) }, { interfaces: () => ({}) }, { ownAddressFor: async () => "192.168.1.77" },
  ]) assert.equal(await openHome({ ...computer(computer4, everywhere), ...broken }).has("81.2.4.4"), true)
})

test("a network that leaves some ports open is home at all others, and where the port isn't known", { tags: ["web.read"] }, async () => {
  const home = openHome({ ...computer(usual(), everywhere), networks: () => ["93.184.216.34 except 80,443"] }), to = (port?: number, ip = "93.184.216.34") => home.has(ip, "site.test", port)
  assert.deepEqual(await Promise.all([to(80), to(443), to(8080), to(8), to(), to(8080, "93.184.216.35")]), [false, false, true, true, true, false])
})

test("a name of the list is home wherever it leads, and another for the same address isn't", { tags: ["web.read"] }, async () => {
  const home = openHome({ ...computer(usual(), everywhere), networks: () => ["93.184.216.34 except 80,443", "fenir.example.com", "nas.example.com:8420"] }), to = (name: string, port = 443) => home.has("93.184.216.35", name, port)
  assert.deepEqual(await Promise.all(["fenir.example.com", "Fenir.Example.com.", "blog.example.com", "nas.example.com"].map((name) => to(name))), [true, true, false, false])
  assert.deepEqual(await Promise.all([to("nas.example.com", 8420), to("fenir.example.com", 8420)]), [true, false])
})

test("a name that only a home knows is no public one", () => {
  const names = ["example.com", "nas.example.com", "local.example.com", "home.net", "nas", "nas.lan", "nas.local.", "nas.home.arpa", "nas.internal:8080", "x.localhost", "192.168.1.5"]
  assert.deepEqual(names.filter(hasPublicName), names.slice(0, 4))
})

test("networks are taken in one form, or not at all", () => {
  assert.deepEqual([" 81.2.3.0/24 ", "81.2.3.4", "2A01:4F8::/32", "::1"].map(networkOf), ["81.2.3.0/24", "81.2.3.4/32", "2a01:4f8::/32", "::1/128"])
  assert.deepEqual(["", "home", "81.2.3.0/33", "2a01::/129", "81.2.3.0/", "81.2.3/24", "fe80::1%eth0/64", "1.1.1.1/-1"].map(networkOf), Array(8).fill(undefined))
})

test("this computer's own addresses are home, as its system says them", { tags: ["web.read"] }, async () => {
  const own = Object.values(os.networkInterfaces()).flatMap((x) => x!.map((i) => i.address))
  assert.ok(own.length)
  assert.ok(all(await has(openHome(), own), true))
})

test("who is near is on a network of the home", () => {
  const nets = { eth0: [{ cidr: "192.168.1.20/24" }, { cidr: "2a01:4f8:1:2::5/64" }] } as never
  for (const ip of ["127.0.0.1", "192.168.1.9", "::ffff:192.168.1.9", "10.3.0.4", "fe80::1%eth0", "fd00::1", "2a01:4f8:1:2::9"]) assert.ok(isNear(ip, nets), ip)
  for (const ip of ["8.8.8.8", "100.101.102.103", "::ffff:100.64.0.1", "2a01:4f8:1:3::9", "no"]) assert.ok(!isNear(ip, nets), ip)
  assert.ok(isNear("100.64.0.9", { wan: [{ cidr: "100.64.0.1/24" }] } as never))
})
