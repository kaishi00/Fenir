// Fenir at an address of the home, for a browser without HTTPS.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import http from "node:http"
import type { AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { parseStartLink, startLink } from "@fenir/protocol"
import { folder, until } from "../../runner/test/helpers.ts"
import { fromHome, homeAddresses, listenAtHome } from "../src/at-home.ts"
import { app } from "./app.ts"

const main = path.join(import.meta.dirname, "..", "src", "main.ts")
type Interfaces = ReturnType<typeof os.networkInterfaces>
const v4 = (address: string, bits = 24) => ({ address, cidr: `${address}/${bits}`, family: "IPv4" as const, internal: address.startsWith("127."), netmask: "", mac: "" })
const v6 = (address: string, bits = 64) => ({ address, cidr: `${address}/${bits}`, family: "IPv6" as const, internal: address === "::1", netmask: "", mac: "", scopeid: 0 })
/** An address of this computer that isn't only its own, if it has one. */
const mine = Object.values(os.networkInterfaces()).flatMap((x) => x!).find((x) => !x.internal && x.family === "IPv4" && fromHome(x.address))?.address

async function started(t: TestContext, ...more: string[]): Promise<{ port: number; out: () => string }> {
  let out = ""
  const p = spawn(process.execPath, [main, "serve", "--dir", folder(t), "--port", "0", "--no-downloads", "--no-runner", ...more], { stdio: ["ignore", "pipe", "pipe"] })
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d })
  t.after(async () => { if (p.exitCode === null) { p.kill(); await once(p, "exit") } })
  await until("the server", () => { assert.equal(p.exitCode, null, out); return /Listening on \S+\s/.test(out) })
  return { port: Number(/Listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(out)![1]), out: () => out }
}

describe("at home", { tags: ["home.open"] }, () => {
  test("it answers at this computer's address in the home without being told to", { skip: !mine && "this computer has no network" }, async (t) => {
    const { port } = await started(t)
    for (const host of ["127.0.0.1", mine]) assert.equal((await (await fetch(`http://${host}:${port}/v1/house`)).json()).setUp, false, host)
  })

  test("with an address of its own it answers only there", { skip: !mine && "this computer has no network" }, async (t) => {
    const { port } = await started(t, "--host", "127.0.0.1")
    await assert.rejects(fetch(`http://${mine}:${port}/v1/house`))
  })

  test("whoever comes from outside the home gets no answer", async (t) => {
    const web = http.createServer((_, res) => res.end("hello")), asked: string[] = []
    let home = false
    listenAtHome(web, 0, (ip) => { asked.push(ip); return home })
    t.after(() => { web.close(); web.closeAllConnections() })
    await once(web, "listening")
    const at = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
    await assert.rejects(fetch(at))
    home = true
    assert.equal(await (await fetch(at)).text(), "hello")
    assert.ok(asked.every((ip) => fromHome(ip)), asked.join())
  })

  test("who counts as in the home", () => {
    // A rented server: its neighbours are strangers.
    const rented: Interfaces = { lo: [v4("127.0.0.1", 8)], eth0: [v4("8.8.8.20"), v6("2a01:4f8:1:2::1")] }
    for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "192.168.1.5", "::ffff:192.168.1.5", "10.0.0.9", "172.20.1.1", "fe80::1", "fd00::5"]) assert.equal(fromHome(ip, rented), true, ip)
    for (const ip of ["8.8.8.8", "8.8.8.21", "::ffff:8.8.8.21", "100.64.0.7", "2a01:4f8:1:2::9", "2a01:4f8:1:3::9", "", "fenir"]) assert.equal(fromHome(ip, rented), false, ip)
    const home = { eth0: [v4("192.168.1.20"), v6("2a01:4f8:1:2::1")] }
    for (const [ip, is] of [["2a01:4f8:1:2::9", true], ["2a01:4f8:1:3::9", false]] as const) assert.equal(fromHome(ip, home), is, ip)
    // Rented with IPv6 alone, whatever networks it has inside itself. What only a home's network has still counts.
    const alone = { lo: [v4("127.0.0.1", 8)], eth0: [v6("2a01:4f8:1:2::1")], docker0: [v4("172.17.0.1", 16)] }
    for (const [ip, is] of [["2a01:4f8:1:2::9", false], ["fd00::5", true]] as const) assert.equal(fromHome(ip, alone), is, ip)
    // A provider's shared network isn't the home either.
    assert.equal(fromHome("100.64.0.7", { wwan0: [v4("100.64.0.9")] }), false)
  })

  test("the addresses it names are ones that the home's devices can open, the likeliest first", async () => {
    const all: Interfaces = { lo: [v4("127.0.0.1", 8)], docker0: [v4("172.17.0.1", 16)], eth1: [v4("10.0.0.4")], wlan0: [v4("192.168.1.20"), v6("fe80::1")], tailscale0: [v4("100.101.102.103", 32)], tun0: [v4("10.8.0.2")], "vEthernet (WSL)": [v4("172.28.0.1", 20)] }
    const from = (ip: string) => homeAddresses(8420, { interfaces: () => all, wayOut: async () => ip })
    assert.deepEqual(await from("192.168.1.20"), ["http://192.168.1.20:8420", "http://10.0.0.4:8420"])
    assert.deepEqual(await from("10.8.0.2"), ["http://10.0.0.4:8420", "http://192.168.1.20:8420"]) // a VPN that everything goes through
    assert.deepEqual(await homeAddresses(8420, { interfaces: () => ({ eth0: [v4("8.8.8.20")], docker0: [v4("172.17.0.1", 16)] }), wayOut: async () => "8.8.8.20" }), [])
    assert.deepEqual(await homeAddresses(8420, { interfaces: () => ({ eth0: [v4("192.168.1.20")] }), wayOut: () => Promise.reject(new Error("no network")) }), ["http://192.168.1.20:8420"])
  })
})

describe("only over HTTPS", { tags: ["home.https"] }, () => {
  const far = { "x-forwarded-proto": "https" }
  /** As it comes from another device, with `forwarded` if something adds HTTPS on the way. */
  async function setting(t: TestContext) {
    let near = false
    const s = await app(t, { itself: () => near }), ana = s.person("Ana", "owner"), ben = s.person("Ben", "member")
    const ask = (d: typeof ana | undefined, method: string, at: string, headers: Record<string, string> = {}, body?: unknown) => fetch(s.base + at, { method, redirect: "manual", headers: { connection: "close", ...(d ? { authorization: `Bearer ${d.secret}` } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { s, ana, ben, ask, here: (is: boolean) => { near = is }, only: (d: typeof ana, on: boolean, headers = {}) => ask(d, "PUT", "/v1/away/https", headers, { only: on }) }
  }

  test("it opens without HTTPS until the owner says otherwise, and the computer itself always gets in", async (t) => {
    const { s, ana, ask, here, only } = await setting(t)
    assert.equal((await ask(ana, "GET", "/v1/me")).status, 200)
    assert.equal((await only(ana, true, far)).status, 200)
    for (const at of ["/v1/me", "/v1/house/more", "/"]) assert.equal((await ask(ana, "GET", at)).status, 403, at)
    assert.equal((await ask(undefined, "GET", "/v1/house")).status, 200) // where an app that someone typed the address in finds its own way
    assert.equal((await ask(ana, "GET", "/v1/me", { "x-forwarded-proto": "http" })).status, 403)
    assert.equal((await ask(ana, "GET", "/v1/me", far)).status, 200)
    here(true)
    assert.equal((await ask(ana, "GET", "/v1/me")).status, 200)
    assert.equal((await ask(ana, "GET", "/v1/me", { "x-forwarded-proto": "http" })).status, 403) // something here that passes on what came without it
    assert.equal((await only(ana, false)).status, 200)
    here(false)
    assert.equal((await ask(ana, "GET", "/v1/me")).status, 200)
    assert.equal((await s.ok(ana, "GET", "/v1/away")).onlyHttps, false)
  })

  test("what was open without HTTPS ends when it is turned on, and the rest goes on", async (t) => {
    const { ana, ask, only } = await setting(t)
    const plain = await ask(ana, "GET", "/v1/updates"), safe = await ask(ana, "GET", "/v1/updates", far)
    assert.deepEqual([plain.status, safe.status], [200, 200])
    const ended = (async () => { for await (const _ of plain.body!); })().then(() => true, () => true)
    await only(ana, true, far)
    assert.equal(await ended, true)
    const heard = safe.body!.getReader()
    let said = ""
    while (!said.includes('"away"')) { const { value, done } = await heard.read(); assert.equal(done, false); said += Buffer.from(value!).toString() }
    await heard.cancel()
  })

  test("a page without HTTPS leads to the owner's address that has it", async (t) => {
    const { s, ana, ask, only } = await setting(t)
    await s.ok(ana, "PUT", "/v1/away", { way: "address", address: "https://fenir.example.com" })
    await only(ana, true, far)
    const r = await ask(undefined, "GET", "/chat/5?x=1")
    assert.deepEqual([r.status, r.headers.get("location"), r.headers.get("cache-control")], [307, "https://fenir.example.com/chat/5?x=1", "no-store"])
    assert.equal((await ask(undefined, "GET", "//evil.example/x")).headers.get("location"), "https://fenir.example.com//evil.example/x")
    assert.equal((await ask(ana, "GET", "/v1/me")).status, 403) // no secret is sent on
  })

  test("only the owner changes it, and turns it on only where HTTPS works", async (t) => {
    const { s, ana, ben, ask, only } = await setting(t)
    assert.equal((await only(ben, true, far)).status, 409)
    const r = await only(ana, true)
    assert.equal(r.status, 409)
    assert.match((await r.json()).error, /HTTPS/)
    assert.equal((await ask(ben, "GET", "/v1/me")).status, 200)
    assert.equal((await s.ok(ana, "GET", "/v1/away")).onlyHttps, false)
  })

  test("the computer's own command takes it back while Fenir runs", async (t) => {
    const { s, ana, ask, only } = await setting(t)
    await only(ana, true, far)
    const p = spawn(process.execPath, [main, "allow-http", "--dir", s.dir], { stdio: "ignore" })
    assert.deepEqual(await once(p, "exit"), [0, null])
    assert.equal((await ask(ana, "GET", "/v1/me")).status, 200)
  })
})

describe("getting in at home", { tags: ["away.scan"] }, () => {
  const key = "a1".repeat(32)
  test("one link for a camera and for the app, and a short one to type", () => {
    const at = "http://192.168.1.20:8420", code = "ABCD-EFGH-JKLM"
    assert.equal(startLink({ at, code }), `${at}/start#${code}`)
    const long = startLink({ at, code, key, port: 8421 })
    assert.equal(long, `${at}/start#${code}.${key}.8421`)
    assert.deepEqual(parseStartLink(long), { at, code, key, port: 8421 })
    assert.deepEqual(parseStartLink(`${at}/start#${code}`), { at, code, key: null, port: null })
    for (const no of ["", at, `${at}/start`, `${at}/start#`, `${at}/other#${code}`, `${at}/start#${code}.short.8421`, `${at}/start#${code}.${key}`, `${at}/start#${code}.${key}.0`, `${at}/start#${code}.${key}.70000`, `ftp://192.168.1.20/start#${code}`, `http://a:b@192.168.1.20/start#${code}`]) assert.equal(parseStartLink(no), undefined, no)
  })

  test("a typed address says who the server is, and where its encrypted way is", async (t) => {
    const s = await app(t), ana = s.person("Ana", "owner")
    let house: any
    await until("its key", async () => (house = (await s.call(undefined, "GET", "/v1/house")).body).key !== null)
    const away = await s.ok(ana, "GET", "/v1/away")
    assert.deepEqual([house.key, house.port], [away.key, Number(away.at.find((x: string) => !x.startsWith("[")).split(":").at(-1))])
  })

  test("the encrypted way has the web's own port, or the next one that is free", async (t) => {
    const s = await app(t)
    const near = async () => {
      let p: number | null = null
      await until("a port", async () => (p = (await s.call(undefined, "GET", "/v1/house")).body.port) !== null)
      const web = Number(new URL(s.base).port)
      assert.ok(p! >= web && p! < web + 10, `${p} beside ${web}`)
    }
    await near()
    await s.stop()
    await s.start()
    await near()
  })
})
