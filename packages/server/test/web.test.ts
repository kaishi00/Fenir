import assert from "node:assert/strict"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { serve } from "../src/routes.ts"
import { openServer } from "../src/storage.ts"

type Got = { status: number; headers: http.IncomingHttpHeaders; text: string }

async function site(t: TestContext) {
  const dir = folder(t), web = path.join(dir, "web")
  fs.mkdirSync(path.join(web, "assets"), { recursive: true })
  fs.writeFileSync(path.join(web, "index.html"), "<!doctype html>the app")
  fs.writeFileSync(path.join(web, "assets", "app-1.js"), "let app")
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
  return { get: (at: string, method = "GET") => new Promise<Got>((resolve, reject) => {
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
    assert.equal(r.headers["content-security-policy"], "default-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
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

test("without a folder the server has only its API", async (t) => {
  const server = openServer(folder(t)), listening = serve(server)
  listening.listen(0, "127.0.0.1")
  await once(listening, "listening")
  t.after(() => { listening.closeAllConnections(); listening.close(); server.close() })
  assert.equal((await fetch(`http://127.0.0.1:${(listening.address() as AddressInfo).port}/`, { headers: { connection: "close" } })).status, 404)
})
