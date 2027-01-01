// The home's own public address: what the router and Fenir's names say of it, and that it leads nowhere inside.
import assert from "node:assert/strict"
import dgram from "node:dgram"
import { once } from "node:events"
import { test, type TestContext } from "node:test"
import { openHome, openReach } from "@fenir/home"
import { addressOutside, type Found, openOwn, routerIn } from "../src/web/own.ts"
import { openOutside } from "../src/web/open.ts"

const tags = ["web.read"], ours = "93.184.216.34", except = "except 80,443"

/** A router that says this, from the second time it is asked. */
async function router(t: TestContext, answer: Buffer): Promise<number> {
  const s = dgram.createSocket("udp4")
  let asked = 0
  s.on("message", (m, from) => { assert.deepEqual([...m], [0, 0]); if (++asked > 1) s.send(answer, from.port, from.address) })
  s.bind(0, "127.0.0.1")
  await once(s, "listening")
  t.after(() => s.close())
  return s.address().port
}

test("the router is found in what each system says of its routes", { tags }, () => {
  const linux = "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\nwlan0\t00000000\t0102A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\neth0\t00000000\t0101A8C0\t0003\t0\t0\t100\t00000000\t0\t0\t0\neth0\t0001A8C0\t00000000\t0001\t0\t0\t100\t00FFFFFF\t0\t0\t0\n"
  const mac = "   route to: default\ndestination: default\n       mask: default\n    gateway: 192.168.1.1\n  interface: en0\n"
  const windows = "IPv4-Routentabelle\r\nAktive Routen:\r\n     Netzwerkziel    Netzwerkmaske          Gateway    Schnittstelle Metrik\r\n          0.0.0.0          0.0.0.0      192.168.2.1     192.168.2.20     50\r\n          0.0.0.0          0.0.0.0      192.168.1.1     192.168.1.20     25\r\n"
  assert.deepEqual([routerIn(linux, "linux"), routerIn(mac, "darwin"), routerIn(windows, "win32")], Array(3).fill("192.168.1.1"))
  // A VPN that is the way out has no router.
  assert.deepEqual([routerIn("Iface\n", "linux"), routerIn("    gateway: link#12\n", "darwin"), routerIn("          0.0.0.0          0.0.0.0         On-link         10.8.0.2     25\r\n", "win32")], [undefined, undefined, undefined])
})

test("a router says its address outside, also if a question is lost, and one that can't or doesn't says nothing", { tags }, async (t) => {
  const said = (result: number) => Buffer.from([0, 128, 0, result, 0, 0, 0, 9, 93, 184, 216, 34])
  assert.equal(await addressOutside("127.0.0.1", await router(t, said(0))), ours)
  assert.equal(await addressOutside("127.0.0.1", await router(t, said(3))), undefined)
  assert.equal(await addressOutside("127.0.0.1", await router(t, Buffer.from([0]))), undefined)
})

test("what the router and Fenir's names say is home, without the websites there, and it is asked again when it may have changed", { tags }, async () => {
  let now = 0, down = false, outside: string | undefined = ours
  const names = ["fenir.example.com", "gone.example.com"], asked: string[] = [], own = openOwn({ now: () => now, router: async () => "192.168.1.1", outside: async (ip) => { asked.push(ip); return outside }, names: () => names, resolve: async (name) => name.startsWith("gone") || down ? Promise.reject(new Error("ENOTFOUND")) : [{ address: "93.184.216.40" }, { address: "192.168.1.5" }] })
  assert.deepEqual(own(), names)
  await own.known()
  assert.deepEqual(own(), [`${ours} ${except}`, `93.184.216.40 ${except}`, ...names])
  // Neither answers now. That takes nothing back.
  outside = undefined
  down = true
  now = 600_000
  own()
  await own.known()
  // Soon again, and then later.
  for (now of [629_999, 630_000, 689_999]) { own(); await own.known() }
  assert.deepEqual([own(), asked], [[`${ours} ${except}`, `93.184.216.40 ${except}`, ...names], Array(3).fill("192.168.1.1")])
})

test("what was found is there from the next start on, and a new name of Fenir's is looked up at once", { tags }, async () => {
  let kept: Found = {}, names: string[] = []
  const open = (outside: string | undefined) => openOwn({ now: () => 0, saved: { get: () => kept, set: (all) => { kept = all } }, router: async () => "192.168.1.1", outside: async () => outside, names: () => names, resolve: async () => [{ address: "93.184.216.40" }] })
  await open(ours).known()
  const own = open(ours)
  assert.deepEqual(own(), [`${ours} ${except}`])
  await own.known()
  names = ["fenir.example.com"]
  own()
  await own.known()
  assert.deepEqual([own(), kept], [[`${ours} ${except}`, `93.184.216.40 ${except}`, ...names], { "": [ours], "fenir.example.com": ["93.184.216.40"] }])
})

test("a public address that Fenir's owner signed in at is home too, at once and without the router", { tags }, async () => {
  const own = openOwn({ router: async () => undefined, names: () => ["93.184.216.40:8420", "192.168.1.5:8420", "[2001:db8::1]:8420", "nas:8420"] }), from = "192.168.1.10"
  assert.deepEqual(own(), [`93.184.216.40 ${except}`])
  const pages = openOutside(openHome({ networks: own, interfaces: () => ({ eth0: [{ address: from, cidr: `${from}/24`, netmask: "", mac: "", internal: false, family: "IPv4" }] }), ownAddressFor: async () => from }))
  await assert.rejects(pages.check("http://93.184.216.40:8420/"), /inside the home/)
})

test("a router with a public address isn't the home's, and is never asked", { tags }, async () => {
  const own = openOwn({ router: async () => "93.184.216.1", outside: async () => assert.fail("asked"), names: () => [] })
  await own.known()
  assert.deepEqual(own(), [])
})

test("a page or a browser that goes by the home's own address gets the websites there, and nothing else", { tags }, async () => {
  const from = "192.168.1.10", home = openHome({ networks: () => [`${ours} ${except}`], interfaces: () => ({ eth0: [{ address: from, cidr: `${from}/24`, netmask: "", mac: "", internal: false, family: "IPv4" }] }), ownAddressFor: async () => from })
  const pages = openOutside(home, { resolve: async () => [{ address: ours, family: 4 }] }), reach = openReach(home, { reach: () => ({ home: "closed", administer: false }), fenir: () => ({ port: 8420, doors: [], addresses: [] }), here: true, interfaces: () => ({}) })
  await pages.check("https://blog.example.com/")
  await assert.rejects(pages.check("http://blog.example.com:8123/"), /inside the home/)
  assert.deepEqual([await reach.has(ours, "blog.example.com", 443), await reach.has(ours, "blog.example.com", 8123)], [false, true])
})
