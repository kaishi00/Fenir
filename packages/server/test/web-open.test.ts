// Opening addresses, with a server that listens on every address of this computer, so that whatever gets through is seen.
import assert from "node:assert/strict"
import http from "node:http"
import type { AddressInfo, Socket } from "node:net"
import { test, type TestContext } from "node:test"
import zlib from "node:zlib"
import { Refused } from "../src/commands.ts"
import { openHome } from "@fenir/home"
import { openOutside } from "../src/web/open.ts"

type Answers = Record<string, http.RequestListener>
/** `names`: what each leads to, the next one each time it is asked. */
async function site(t: TestContext, answers: Answers = {}, names: Record<string, string[]> = {}, ms?: number) {
  const seen: http.IncomingMessage[] = [], reached: (string | undefined)[] = [], sockets = new Set<Socket>()
  let connections = 0
  const server = http.createServer((req, res) => { seen.push(req); (answers[req.url!] ?? ((_, r) => r.setHeader("content-type", "text/html; charset=UTF-8").end("<p>Hello")))(req, res) })
  server.on("connection", (s) => { connections++; reached.push(s.localAddress); sockets.add(s); s.on("close", () => sockets.delete(s)) })
  await new Promise<void>((r) => server.listen(0, "0.0.0.0", r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address() as AddressInfo, asked: string[] = []
  const outside = openOutside(openHome(), {
    names: () => ["fenir.example.com"], also: { address: "127.0.0.1", port }, ...(ms ? { ms } : {}),
    resolve: async (name) => { asked.push(name); const all = names[name] ?? [], ip = all.length > 1 ? all.shift()! : all[0]; return ip ? [{ address: ip, family: ip.includes(":") ? 6 : 4 }] : [] },
  })
  const open = (address: string, signal = new AbortController().signal, takes?: (type: string) => boolean) => outside.open(address.replace("PORT", String(port)), signal, takes)
  const why = (address: string) => open(address).then((o) => `opened ${o.address}`, (e) => { assert.ok(e instanceof Refused, String(e)); return e.message })
  return { port, seen, reached, sockets, asked, open, why, outside, get connections() { return connections } }
}
const home = "This address is inside the home, or Fenir can't tell that it isn't. It isn't opened."
const inside = ["127.0.0.2", "10.0.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::1", "fe80::1", "fd00::1", "ff02::1"], shown = (ip: string) => (ip.includes(":") ? `[${ip}]` : ip)

test("an address inside the home is never connected to, however it is given", { tags: ["web.read"] }, async (t) => {
  const s = await site(t, Object.fromEntries(inside.map((ip, i) => [`/to/${i}`, (_, r) => r.writeHead(302, { location: `http://${shown(ip)}:${s.port}/` }).end()])),
    Object.fromEntries(inside.flatMap((ip, i) => [[`bad${i}.test`, [ip]], [`turns${i}.test`, ["127.0.0.1", ip]]])))
  for (const [i, ip] of inside.entries()) {
    assert.equal(await s.why(`http://${shown(ip)}:PORT/`), home, ip)
    assert.equal(await s.why(`http://bad${i}.test:PORT/`), home, ip)
  }
  assert.equal(s.connections, 0)
  for (const n of ["127.2", "0x7f.0.0.2", "2130706434", "017700000002"]) assert.equal(await s.why(`http://${n}:PORT/`), home, n)
  assert.equal(s.connections, 0)
  for (const [i, ip] of inside.entries()) {
    assert.equal(await s.why(`http://127.0.0.1:PORT/to/${i}`), home, ip)
    assert.equal(s.connections, i + 1)
  }
  const before = s.connections
  for (const [i, ip] of inside.entries()) {
    assert.match(await s.why(`http://turns${i}.test:PORT/`), /^opened/)
    assert.equal(await s.why(`http://turns${i}.test:PORT/`), home, ip)
  }
  assert.equal(s.connections, before + inside.length)
})

test("a name is looked up once for each connection, and only what was checked is connected to", { tags: ["web.read"] }, async (t) => {
  const s = await site(t, {}, { "turns.test": ["127.0.0.1", "127.0.0.2"] })
  assert.match(await s.why("http://turns.test:PORT/"), /^opened/)
  assert.deepEqual(s.asked, ["turns.test"])
  assert.deepEqual(s.reached, ["127.0.0.1"])
})

test("nothing but a usual address of a website is opened", { tags: ["web.read"] }, async (t) => {
  const s = await site(t, {}, { "good.test": ["127.0.0.1"] })
  assert.deepEqual(await Promise.all(["ftp://good.test/", "file:///etc/passwd", "http://ana@good.test:PORT/", "http://ana:x@good.test:PORT/", "http://good.test:8080/", "https://good.test:22/", "http://fenir.example.com/", "https://FENIR.example.com./", "http://nowhere.test:PORT/", "nonsense"].map(s.why)), [
    "Only addresses that begin with http or https can be opened.", "Only addresses that begin with http or https can be opened.", "An address with a name or a password in it isn't opened.", "An address with a name or a password in it isn't opened.",
    "Only the usual ports of websites, 80 and 443, can be opened.", "Only the usual ports of websites, 80 and 443, can be opened.", "That is Fenir's own address, which isn't opened.", "That is Fenir's own address, which isn't opened.", "There is no site at this address.", "That isn't an address.",
  ])
  assert.equal(s.connections, 0)
  await assert.rejects(s.outside.check("http://10.0.0.1/"), { message: home })
  await s.outside.check(`http://good.test:${s.port}/`)
  assert.equal(s.connections, 0)
})

test("a page comes with its type and where it was in the end, and the site hears nothing about who asks", { tags: ["web.read"] }, async (t) => {
  const s = await site(t, { "/a": (_, r) => r.writeHead(301, { location: "/b?x=1#there", "set-cookie": "who=1" }).end(), "/b?x=1": (_, r) => r.writeHead(200, { "content-type": 'Text/HTML; charset="iso-8859-1"' }).end("Hi"), "/none": (_, r) => r.end("x") })
  assert.deepEqual(await s.open("http://127.0.0.1:PORT/a#part"), { address: `http://127.0.0.1:${s.port}/b?x=1`, type: "text/html", charset: "iso-8859-1", bytes: Buffer.from("Hi") })
  for (const { headers } of s.seen) assert.deepEqual(headers, { host: `127.0.0.1:${s.port}`, "user-agent": "Fenir", accept: headers.accept, "accept-encoding": "gzip, deflate, br, zstd", connection: "close" })
  assert.equal((await s.open("http://127.0.0.1:PORT/none")).type, "")
})

test("a site that leads on for ever, fails, or has something else is refused with the reason", { tags: ["web.read"] }, async (t) => {
  let sent = 0
  const s = await site(t, {
    "/round": (_, r) => r.writeHead(302, { location: "/round" }).end(), "/away": (_, r) => r.writeHead(302, { location: "mailto:x@y.z" }).end(), "/gone": (_, r) => r.writeHead(404).end("no"),
    "/film": (_, r) => { r.writeHead(200, { "content-type": "video/mp4" }); const more = setInterval(() => { sent++; r.write(Buffer.alloc(1000)) }, 5); r.on("close", () => clearInterval(more)) },
    "/odder": (_, r) => r.writeHead(200, { "content-encoding": "constructor" }).end("x"), "/odd": (_, r) => r.writeHead(200, { "content-encoding": "rot13" }).end("x"), "/broken": (_, r) => r.writeHead(200, { "content-encoding": "gzip" }).end("not packed"),
    "/breaks": (_, r) => { r.writeHead(200, { "content-length": "100" }); r.write("x", () => r.destroy()) }, "/drops": (q) => q.socket.destroy(),
  })
  assert.deepEqual(await Promise.all(["round", "away", "gone", "odd", "odder", "broken", "breaks", "drops"].map((x) => s.why(`http://127.0.0.1:PORT/${x}`))), [
    "The site leads on to other addresses again and again.", "Only addresses that begin with http or https can be opened.", "The site answered with the error 404.", "The site sent this packed in a way that can't be read.",
    "The site sent this packed in a way that can't be read.", "The site didn't answer, or broke off.", "The site didn't answer, or broke off.", "The site didn't answer, or broke off.",
  ])
  assert.equal(s.seen.filter((r) => r.url === "/round").length, 6)
  await assert.rejects(s.open("http://127.0.0.1:PORT/film", undefined, (type) => type === "text/html"), { message: "What is at this address can't be read. It is of the type video/mp4." })
  const { promise, resolve } = Promise.withResolvers<void>()
  setTimeout(resolve, 100)
  await promise
  assert.ok(sent < 10, `${sent} parts were sent after nobody wanted it`)
  assert.equal(s.sockets.size, 0)
})

test("what is packed small and large, never ends, or comes a byte at a time is given up on", { tags: ["web.read"] }, async (t) => {
  const big = Buffer.alloc(200 * 2 ** 20), packed = { gzip: zlib.gzipSync(big), br: zlib.brotliCompressSync(big, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }), zstd: zlib.zstdCompressSync(big) }
  const s = await site(t, {
    ...Object.fromEntries(Object.entries(packed).map(([how, bytes]): [string, http.RequestListener] => [`/${how}`, (_, r) => { r.writeHead(200, { "content-encoding": how }).end(bytes) }])),
    ...Object.fromEntries((["gzip", "br", "zstd", "deflate"] as const).map((how): [string, http.RequestListener] => [`/small-${how}`, (_, r) => { r.writeHead(200, { "content-encoding": how }).end({ gzip: zlib.gzipSync, br: zlib.brotliCompressSync, zstd: zlib.zstdCompressSync, deflate: zlib.deflateSync }[how]("Hello")) }])),
    "/endless": (_, r) => { const more = setInterval(() => { for (let i = 0; i < 16; i++) r.write(Buffer.alloc(65536, "x")) }, 5); r.on("close", () => clearInterval(more)) },
    "/slow": (_, r) => { const more = setInterval(() => r.write("x"), 100); r.on("close", () => clearInterval(more)) }, "/silent": () => {},
    "/photo": (_, r) => { r.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.alloc(6 * 2 ** 20)) },
  }, {}, 1500)
  assert.equal((await s.open("http://127.0.0.1:PORT/photo")).bytes.length, 6 * 2 ** 20) // a photo is often larger than any page
  for (const how of ["gzip", "br", "zstd", "deflate"]) assert.equal((await s.open(`http://127.0.0.1:PORT/small-${how}`)).bytes.toString(), "Hello")
  assert.deepEqual(await Promise.all(["gzip", "br", "zstd", "endless", "slow", "silent"].map((x) => s.why(`http://127.0.0.1:PORT/${x}`))), [...Array(4).fill("This is too large: more than 5 MB."), "The site took too long.", "The site took too long."])
})

test("Stop ends it at once, also while its name is looked up", { tags: ["web.read"] }, async (t) => {
  const s = await site(t, { "/silent": () => {}, "/slow": (_, r) => { r.write("x") } }), never = openOutside(openHome(), { resolve: () => new Promise(() => {}) }), why = new Error("stopped")
  for (const run of [(x: AbortSignal) => s.open("http://127.0.0.1:PORT/silent", x), (x: AbortSignal) => s.open("http://127.0.0.1:PORT/slow", x), (x: AbortSignal) => never.open("http://good.test/", x)]) {
    const stop = new AbortController(), began = performance.now(), end = assert.rejects(run(stop.signal), why)
    setTimeout(() => stop.abort(why), 100)
    await end
    assert.ok(performance.now() - began < 2000)
  }
})
