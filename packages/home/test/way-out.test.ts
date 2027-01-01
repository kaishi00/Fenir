import assert from "node:assert/strict"
import { once } from "node:events"
import http from "node:http"
import net from "node:net"
import type { AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import { openWayOut } from "../src/way-out.ts"

const tags = ["work.home-closed"]
async function listen(t: TestContext, s: http.Server): Promise<number> {
  s.listen(0, "127.0.0.1")
  await once(s, "listening")
  t.after(() => { s.closeAllConnections(); s.close() })
  return (s.address() as AddressInfo).port
}
/** A site at 127.0.0.1, which counts as outside here, while everything else is home. */
async function setup(t: TestContext, ms?: number) {
  const asked: http.IncomingMessage[] = []
  const site = await listen(t, http.createServer((req, res) => { asked.push(req); req.pipe(res) }))
  const looked: string[] = []
  const names: Record<string, string[]> = { "site.example": ["127.0.0.1"], "nas.example": ["192.168.1.5"], "both.example": ["127.0.0.1", "192.168.1.5"], "none.example": [], "slow.example": [] }
  const out = openWayOut({ has: async (ip) => ip !== "127.0.0.1" }, { resolve: async (name) => { looked.push(name); if (!names[name]) throw new Error("ENOTFOUND"); if (name === "slow.example") await new Promise(() => {}); return names[name].map((address) => ({ address, family: 4 })) }, ...(ms ? { ms } : {}) })
  const port = await listen(t, out)
  return {
    asked, looked, site,
    async plain(url: string, more: http.RequestOptions = {}, body = "") {
      const req = http.request({ host: "127.0.0.1", port, path: url, agent: false, ...more })
      req.end(body)
      const [res] = await once(req, "response") as [http.IncomingMessage]
      let text = ""
      for await (const part of res) text += part
      return { status: res.statusCode, text }
    },
    /** What comes back for these lines, up to the end of the connection. */
    async tunnel(to: string, then = "") {
      const s = net.connect(port, "127.0.0.1")
      let text = ""
      s.on("data", (d) => { if (!text && then) s.write(then); text += d })
      s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`)
      await once(s, "close")
      return text
    },
  }
}
const inside = ["nas.example", "none.example", "unknown.example", "192.168.1.5", "[::1]", "10.0.0.1"]

test("a site outside is reached, plain and through a tunnel", { tags }, async (t) => {
  const { plain, tunnel, site, asked } = await setup(t)
  assert.deepEqual(await plain(`http://site.example:${site}/a?b`, { method: "POST", headers: { host: "other.example", "proxy-authorization": "x", connection: "x-mine", "x-mine": "1" } }, "hello"), { status: 200, text: "hello" })
  assert.deepEqual([asked[0]!.url, asked[0]!.headers.host, asked[0]!.headers["proxy-authorization"], asked[0]!.headers["x-mine"]], ["/a?b", `site.example:${site}`, undefined, undefined])
  assert.match(await tunnel(`site.example:${site}`, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"), /^HTTP\/1\.1 200 OK\r\n\r\nHTTP\/1\.1 200/)
})

test("nothing in the home is, by a name or an address, and the answer is the same as for a name that doesn't exist", { tags }, async (t) => {
  const { plain, tunnel, site, asked } = await setup(t), said = new Set<string>()
  for (const host of inside) {
    const a = await plain(`http://${host}:${site}/`), b = await tunnel(`${host}:${site}`)
    assert.equal(a.status, 403, host)
    assert.match(b, /^HTTP\/1\.1 403 /, host)
    said.add(a.text).add(b)
  }
  assert.equal(said.size, 2)
  assert.equal(asked.length, 0)
})

test("it connects to what it checked, without looking the name up again", { tags }, async (t) => {
  const { plain, tunnel, site, looked } = await setup(t)
  await plain(`http://site.example:${site}/`)
  await tunnel(`site.example:${site}`, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
  assert.deepEqual(looked, ["site.example", "site.example"])
})

test("what isn't a request to pass on is refused, and a site that doesn't answer is said", async (t) => {
  const { plain, tunnel } = await setup(t)
  assert.equal((await plain("/")).status, 400)
  assert.equal((await plain("https://site.example/")).status, 400)
  assert.equal((await plain("http://site.example:0/")).status, 400) // it would be asked at 80
  for (const to of ["site.example", "site.example:0", "site.example:99999", ":80"]) assert.match(await tunnel(to), /^HTTP\/1\.1 400 /, to)
  assert.equal((await plain("http://site.example:1/")).status, 502)
  assert.match(await tunnel("site.example:1"), /^HTTP\/1\.1 502 /)
})

test("of a site with several addresses, only those outside are used", { tags }, async (t) => {
  const { plain, tunnel, site } = await setup(t)
  assert.equal((await plain(`http://both.example:${site}/`)).status, 200)
  assert.match(await tunnel(`both.example:${site}`, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"), /^HTTP\/1\.1 200 OK/)
})

test("a body sent in pieces arrives whole, whatever the method, and a name in the address that can't be read ends nothing", async (t) => {
  const { plain, site } = await setup(t)
  for (const method of ["DELETE", "OPTIONS", "POST"]) assert.deepEqual(await plain(`http://site.example:${site}/`, { method, headers: { "transfer-encoding": "chunked" } }, "hello"), { status: 200, text: "hello" }, method)
  assert.equal((await plain(`http://%zz@site.example:${site}/`)).status, 200)
})

test("a name that nobody answers for is given up on", async (t) => {
  const { plain, tunnel } = await setup(t, 200)
  assert.equal((await plain("http://slow.example/")).status, 502)
  assert.match(await tunnel("slow.example:443"), /^HTTP\/1\.1 502 /)
})

test("who reads slowly still gets all of it", async (t) => {
  const whole = 20 * 2 ** 20, site = await listen(t, http.createServer((_req, res) => res.end(Buffer.alloc(whole))))
  const port = await listen(t, openWayOut({ has: async () => false }))
  const s = net.connect(port, "127.0.0.1")
  s.write(`CONNECT 127.0.0.1:${site} HTTP/1.1\r\n\r\n`)
  await once(s, "data")
  s.pause()
  s.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
  await new Promise((r) => setTimeout(r, 300))
  let bytes = 0
  s.on("data", (d) => { bytes += d.length })
  s.resume()
  await once(s, "close")
  assert.ok(bytes > whole, `${bytes} of ${whole}`)
})

test("a lookup that got no answer is tried again, and one that says there is no such name only for a name that the person allowed", { tags }, async (t) => {
  const site = await listen(t, http.createServer((_req, res) => res.end("reached"))), looked: string[] = []
  const fails: Record<string, string> = { "busy.example": "EAI_AGAIN", "nas": "ENOTFOUND", "unknown.example": "ENOTFOUND", "gone": "ENOTFOUND", "never.example": "EAI_AGAIN" }
  const out = await listen(t, openWayOut({ has: async () => false, named: (name) => name === "nas" || name === "gone" }, { ms: 2500, resolve: async (name) => {
    looked.push(name)
    if (name === "gone" || name === "never.example" || looked.filter((n) => n === name).length === 1) throw Object.assign(new Error(name), { code: fails[name] })
    return [{ address: "127.0.0.1", family: 4 }]
  } }))
  const ask = async (name: string) => {
    const [res] = await once(http.get({ host: "127.0.0.1", port: out, path: `http://${name}:${site}/`, agent: false }), "response") as [http.IncomingMessage]
    res.resume()
    return res.statusCode
  }
  assert.deepEqual(await Promise.all(Object.keys(fails).map(ask)), [200, 200, 403, 403, 502])
  const times = (name: string) => looked.filter((n) => n === name).length
  assert.deepEqual(["busy.example", "nas", "unknown.example", "gone"].map(times), [2, 2, 1, 4])
  // The same through a tunnel, where who asked can leave the connection open after that.
  const s = net.connect({ port: out, host: "127.0.0.1", allowHalfOpen: true })
  t.after(() => s.destroy())
  s.write(`CONNECT never.example:${site} HTTP/1.1\r\n\r\n`)
  const [said] = await once(s, "data") as [Buffer]
  assert.match(String(said), /^HTTP\/1\.1 502 /)
  const until = times("never.example")
  await new Promise((r) => setTimeout(r, 2500))
  assert.equal(times("never.example"), until, "nobody waits for it any more")
})
