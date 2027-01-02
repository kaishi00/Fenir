import assert from "node:assert/strict"
import { once } from "node:events"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import os from "node:os"
import { test, type TestContext } from "node:test"
import { fenirHere, hidden, isFenirs, openReach, type Fenir, type Reach } from "../src/reach.ts"
import { openWayOut } from "../src/way-out.ts"

const tags = ["browser.box"]
const closed: Reach = { home: "closed", administer: false }, others: Reach = { home: "others", administer: false }, all: Reach = { home: "all", administer: false }
const eth = (address: string) => ({ address, family: net.isIPv6(address) ? "IPv6" : "IPv4" }) as os.NetworkInterfaceInfo
const interfaces = () => ({ lo: [eth("127.0.0.1"), eth("::1")], eth0: [eth("192.168.1.10"), eth("2a02:8109:1234::10"), eth("fe80::10%eth0")], tailscale0: [eth("100.90.1.2")] })
/** Fenir answers at 8420 on 192.168.1.10, and is also opened as fenir.home through a proxy on the NAS, and as box.ts.net. */
const fenir: Fenir = { port: 8420, doors: ["fenir.home", "box.ts.net:8443", "192.168.1.5:9000", "[fd00::5]:9000"], addresses: [] }
const publicOnly = { has: async (ip: string) => !ip.startsWith("93.") }
const way = (reach: Reach, more: Partial<Parameters<typeof openReach>[1]> = {}) => openReach(publicOnly, { reach: () => reach, fenir: () => fenir, here: true, interfaces, ...more })
const its = ["127.0.0.1", "127.9.9.9", "0.0.0.0", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "0:0:0:0:0:ffff:c0a8:010a", "192.168.1.10", "2a02:8109:1234::10", "2a02:8109:1234:0:0::0010", "fe80::10", "100.90.1.2"]

test("with the home closed only the internet opens, and with others nothing on Fenir's computer does", { tags }, async () => {
  for (const ip of [...its, "192.168.1.5"]) for (const port of [80, 8420]) assert.equal(await way(closed).has(ip, ip, port), true, ip)
  assert.equal(await way(closed).has("93.1.1.1", "site.test", 443), false)
  for (const level of [closed, others, all]) assert.equal(await way(level).has("93.1.1.1", "fenir.home", 443), true) // also by a name on the internet
  for (const ip of its) for (const port of [80, 5000, 8420]) assert.equal(await way(others).has(ip, "nas.home", port), true, ip)
  for (const ip of ["192.168.1.5", "93.1.1.1", "fd00::5", "100.90.1.3"]) assert.equal(await way(others).has(ip, "nas.home", 8420), false, ip)
})

test("with all of it open, Fenir itself stays closed however it is written, and only it", { tags }, async () => {
  for (const ip of its) {
    assert.equal(await way(all).has(ip, ip, 8420), true, ip)
    assert.equal(await way(all).has(ip, ip, 5000), false, ip)
  }
  const at = (name: string, port: number, ip = "192.168.1.5") => way(all).has(ip, name, port)
  for (const [name, port] of [["fenir.home", 443], ["FENIR.home.", 80], ["box.ts.net", 8443], ["192.168.1.5", 9000], ["::ffff:192.168.1.5", 9000], ["fd00:0::5", 9000]] as const) assert.equal(await at(name, port), true, name)
  for (const [name, port] of [["fenir.home", 8080], ["box.ts.net", 443], ["jellyfin.home", 443], ["192.168.1.5", 443]] as const) assert.equal(await at(name, port), false, name)
})

test("a bot that may administer Fenir reaches it, whatever else is closed, and never what isn't for anyone", { tags }, async () => {
  for (const level of [closed, others, all]) {
    const w = way({ ...level, administer: true }, { own: () => [9222] })
    for (const ip of its) assert.deepEqual([await w.has(ip, ip, 8420), await w.has(ip, ip, 9222)], [false, true], ip)
    assert.equal(await w.has("192.168.1.5", "fenir.home", 443), false)
    assert.equal(await w.has("127.0.0.1", "localhost", 5000), level !== all)
  }
})

test("on another computer, Fenir's is known by the addresses that the server sent", { tags }, async () => {
  const far = { here: false, fenir: () => ({ ...fenir, addresses: ["192.168.1.20", "2a02:8109:1234::20"] }) }
  for (const ip of ["192.168.1.20", "2a02:8109:1234:0::20"]) assert.deepEqual([await way(all, far).has(ip, ip, 8420), await way(all, far).has(ip, ip, 80), await way(others, far).has(ip, ip, 80)], [true, false, true], ip)
  assert.equal(await way(others, far).has("127.0.0.1", "localhost", 5000), false)
})

test("what can't be told is closed", { tags }, async () => {
  const broken = () => { throw new Error("no") }
  assert.equal(await way(all, { interfaces: broken }).has("192.168.1.5", "x", 80), true)
  assert.equal(await way(all, { fenir: broken }).has("192.168.1.5", "x", 80), true)
})

async function listen(t: TestContext, s: http.Server): Promise<number> {
  s.listen(0, "127.0.0.1")
  await once(s, "listening")
  t.after(() => { s.closeAllConnections(); s.close() })
  return (s.address() as AddressInfo).port
}
/** A service and Fenir, both on this computer, and a filter in front of them. */
async function real(t: TestContext) {
  const said = async (name: string) => listen(t, http.createServer((q, r) => { if (q.url === "/away") r.writeHead(302, { location: `http://localhost:${port}/` }).end(); else r.end(name) }))
  const port = await said("Fenir"), other = await said("Jellyfin"), names = { "name.test": ["127.0.0.1"] as string[], "both.test": ["::ffff:127.0.0.1", "127.0.0.1"] }
  let reach = all
  const out = openWayOut(openReach(publicOnly, { reach: () => reach, fenir: () => ({ port, doors: [], addresses: [] }), here: true }), { resolve: async (n) => (names[n as "name.test"] ?? (await import("node:dns/promises").then((d) => d.lookup(n, { all: true }))).map((x) => x.address)).map((address) => ({ address, family: net.isIP(address) })) })
  const at = await listen(t, out)
  const get = async (url: string) => { const q = http.get({ host: "127.0.0.1", port: at, path: url, agent: false }), [r] = await once(q, "response") as [http.IncomingMessage]; let text = ""; for await (const p of r) text += p; return { status: r.statusCode, text, to: r.headers.location } }
  const tunnel = (to: string) => { const s = net.connect(at, "127.0.0.1"); s.on("error", () => {}); s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`); return s }
  return { port, other, get, tunnel, out, set: (r: Reach) => { reach = r; return out.again() } }
}

test("through the filter, no spelling, name or redirect leads to Fenir, and what runs beside it opens", { tags }, async (t) => {
  const { port, other, get, tunnel } = await real(t)
  for (const host of ["127.0.0.1", "localhost", "LOCALHOST.", "0x7f.1", "2130706433", "0177.0.0.1", "[::ffff:127.0.0.1]", "127.1", "0", "name.test", "both.test"]) {
    const r = await get(`http://${host}:${port}/`)
    assert.equal(r.status, 403, host)
    assert.match(r.text, /leads to Fenir/)
  }
  for (const host of ["127.0.0.1", "0x7f.1", "2130706433", "localhost"]) assert.match(String((await once(tunnel(`${host}:${port}`), "data"))[0]), /^HTTP\/1\.1 403/, host)
  assert.equal((await get(`http://name.test:${other}/`)).text, "Jellyfin")
  const sent = await get(`http://127.0.0.1:${other}/away`)
  assert.equal((await get(sent.to!)).status, 403)
})

test("when it is closed again, what is open ends at once, and what is still allowed goes on", { tags }, async (t) => {
  const { port, other, get, tunnel, set } = await real(t)
  await set({ home: "all", administer: true })
  const fenirs = tunnel(`127.0.0.1:${port}`), its = tunnel(`127.0.0.1:${other}`)
  for (const s of [fenirs, its]) assert.match(String((await once(s, "data"))[0]), /^HTTP\/1\.1 200/)
  const ended = once(fenirs, "close")
  await set(all)
  await ended
  assert.equal(its.destroyed, false)
  const over = once(its, "close")
  await set(closed)
  await over
  assert.equal((await get(`http://127.0.0.1:${other}/`)).status, 403)
})

test("where Fenir is goes by every address that its computer has, and two computers with the same one for their containers are still two", { tags }, () => {
  const some = { ...interfaces(), lo: [{ ...eth("127.0.0.1"), internal: true }], docker0: [eth("172.17.0.1")], "br-0123456789ab": [eth("172.18.0.1")], "br-lan": [eth("192.168.2.1")], vmbr0: [eth("10.0.0.2")], "vEthernet (External)": [eth("192.168.3.1")], "vEthernet (Default Switch)": [eth("172.20.0.1")] }
  const at = fenirHere(8420, ["fenir.home", "192.168.1.5:9000", "[fd00::5]:9000"], some)
  assert.deepEqual(at.addresses, ["192.168.1.10", "2a02:8109:1234::10", "fe80::10%eth0", "100.90.1.2", "172.17.0.1", "172.18.0.1", "192.168.2.1", "10.0.0.2", "192.168.3.1", "172.20.0.1", "192.168.1.5", "fd00::5"])
  assert.equal(isFenirs(at, "https://fenir.home", some), true)
  assert.equal(isFenirs(at, "https://fenir.home", { lo: some.lo, docker0: some.docker0, eth0: [eth("192.168.1.11")] }), false)
  assert.deepEqual([["/.dockerenv"], ["/run/.containerenv"], []].map((files) => hidden((f) => files.includes(f), {})), [true, true, false])
  assert.deepEqual([hidden(() => false, { KUBERNETES_SERVICE_HOST: "10.0.0.1" }), hidden(() => false, { container: "lxc" })], [true, false])
  assert.equal(isFenirs(at, undefined, { wlan0: [eth("100.90.1.2")] }), true)
  // Without a network it has no address, and only a runner beside it reaches it.
  for (const door of ["http://127.0.0.1:8420", "http://localhost:8420", "http://[::1]:8420"]) assert.equal(isFenirs({ port: 8420, doors: [], addresses: [] }, door, { lo: some.lo }), true, door)
})
