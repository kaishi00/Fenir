import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { gunzipSync } from "node:zlib"
import { folder } from "../../runner/test/helpers.ts"
import { serve } from "../src/routes.ts"
import { openServer } from "../src/storage.ts"

type Got = { status: number; headers: http.IncomingHttpHeaders; text: string }

async function site(t: TestContext) {
  const dir = folder(t), web = path.join(dir, "web")
  fs.mkdirSync(path.join(web, "assets"), { recursive: true })
  fs.writeFileSync(path.join(web, "index.html"), "<!doctype html>the app")
  fs.writeFileSync(path.join(web, "assets", "app-1.js"), "let app")
  const long = "let app = 1;\n".repeat(1000)
  fs.writeFileSync(path.join(web, "assets", "long-1.js"), long)
  fs.writeFileSync(path.join(web, "a b.svg"), "<svg/>")
  fs.writeFileSync(path.join(dir, "secret.txt"), "outside")
  fs.mkdirSync(path.join(dir, "web-2"))
  fs.writeFileSync(path.join(dir, "web-2", "secret.txt"), "outside")
  // A junction, because Windows lets everyone make those.
  fs.symlinkSync(path.join(dir, "web-2"), path.join(web, "link"), "junction")
  const server = openServer(path.join(dir, "server")), listening = serve(server, { web })
  listening.listen(0, "127.0.0.1")
  await once(listening, "listening")
  t.after(() => { listening.closeAllConnections(); listening.close(); server.close() })
  const { port } = listening.address() as AddressInfo
  /** Not fetch, which would tidy the path up first. */
  return { base: `http://127.0.0.1:${port}`, long, get: (at: string, method = "GET") => new Promise<Got>((resolve, reject) => {
    http.request({ port, host: "127.0.0.1", path: at, method, agent: false }, async (res) => {
      let text = ""
      for await (const part of res) text += part
      resolve({ status: res.statusCode!, headers: res.headers, text })
    }).on("error", reject).end()
  }) }
}

test("the app's files are served with the headers that keep other code out", async (t) => {
  const { get } = await site(t)
  for (const [at, type, text] of [
    ["/", "text/html; charset=utf-8", "<!doctype html>the app"], ["/assets/app-1.js?x=1", "text/javascript; charset=utf-8", "let app"], ["/a%20b.svg", "image/svg+xml", "<svg/>"],
    // The app works these out itself.
    ["/chats/7", "text/html; charset=utf-8", "<!doctype html>the app"], ["/assets", "text/html; charset=utf-8", "<!doctype html>the app"], ["/v1x", "text/html; charset=utf-8", "<!doctype html>the app"],
  ] as const) {
    const r = await get(at)
    assert.deepEqual([r.status, r.headers["content-type"], r.text], [200, type, text], at)
    assert.equal(r.headers["content-security-policy"], "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
    assert.equal(r.headers["x-content-type-options"], "nosniff")
    assert.equal(r.headers["referrer-policy"], "no-referrer")
  }
  assert.deepEqual((await get("/", "HEAD")).text, "")
  // A new version of the app is seen at the next load.
  assert.equal((await get("/")).headers["cache-control"], "no-cache")
  assert.equal((await get("/assets/gone-2.js")).headers["cache-control"], "no-cache")
  assert.match((await get("/assets/app-1.js")).headers["cache-control"]!, /immutable/)
})

test("the API's addresses never answer with a file", async (t) => {
  const { get } = await site(t)
  for (const [at, method, status] of [["/v1/nothing", "GET", 404], ["/v1", "GET", 404], ["/v1/me", "GET", 401], ["/", "POST", 404]] as const) {
    const r = await get(at, method)
    assert.deepEqual([r.status, r.headers["content-type"]], [status, "application/json"], at)
  }
})

test("no path leaves the folder", async (t) => {
  const { get } = await site(t)
  const tries = ["/../secret.txt", "/assets/../../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt", "/..%5csecret.txt", "/..\\secret.txt", "/%252e%252e/secret.txt",
    "/../web-2/secret.txt", "/..%2fweb-2%2fsecret.txt", "/link/secret.txt", "/link%2fsecret.txt", "//secret.txt", "/%00", "/%", "/x%00/../secret.txt"]
  for (const at of tries) {
    const r = await get(at)
    assert.ok(!r.text.includes("outside"), at)
    assert.equal(r.status, 200, at)
  }
})

test("what is long comes packed to those who can read that, and stays the same", async (t) => {
  const { base, long } = await site(t)
  const get = async (at: string, accept?: string, method = "GET") => {
    const res = await new Promise<http.IncomingMessage>((resolve, reject) => { http.request(base + at, { method, agent: false, headers: accept === undefined ? {} : { "accept-encoding": accept } }, resolve).on("error", reject).end() })
    const data = Buffer.concat(await res.toArray())
    if (method !== "HEAD") assert.equal(Number(res.headers["content-length"]), data.length)
    return { how: res.headers["content-encoding"], data, headers: res.headers }
  }
  for (const accept of ["gzip", "br, gzip;q=0.5", "GZIP"]) {
    const r = await get("/assets/long-1.js", accept)
    assert.deepEqual([r.how, r.headers.vary, gunzipSync(r.data).toString()], ["gzip", "accept-encoding", long], accept)
    assert.ok(r.data.length < long.length / 10)
  }
  for (const accept of [undefined, "br", "gzip;q=0", "gzip; q=0.0, br"]) assert.deepEqual([(await get("/assets/long-1.js", accept)).how, (await get("/assets/long-1.js", accept)).data.toString()], [undefined, long], accept)
  assert.equal((await get("/", "gzip")).how, undefined) // too short to be worth it
  const [whole, head] = [await get("/assets/long-1.js", "gzip"), await get("/assets/long-1.js", "gzip", "HEAD")]
  assert.deepEqual([head.how, head.data.length, head.headers["content-length"]], ["gzip", 0, whole.headers["content-length"]])
})

test("without a folder the server has only its API", async (t) => {
  const server = openServer(folder(t)), listening = serve(server)
  listening.listen(0, "127.0.0.1")
  await once(listening, "listening")
  t.after(() => { listening.closeAllConnections(); listening.close(); server.close() })
  assert.equal((await fetch(`http://127.0.0.1:${(listening.address() as AddressInfo).port}/`, { headers: { connection: "close" } })).status, 404)
})
