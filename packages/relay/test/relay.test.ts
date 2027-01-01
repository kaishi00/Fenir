// The relay between a Fenir server's own way of sending and a stand-in for Apple.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import os from "node:os"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { appleService } from "../../../e2e/apple.ts"
import { subscriber } from "../../../e2e/push.ts"
import { until } from "../../runner/test/helpers.ts"
import { app } from "../../server/test/app.ts"
import type { Told } from "../../server/src/notices/send.ts"
import { openWebPush } from "../../server/src/notices/webpush.ts"
import { openApple } from "../src/apple.ts"
import { mostBytes, relay, type Options } from "../src/relay.ts"

const own = randomBytes(32), token = randomBytes(32).toString("hex")
const told: Told = { id: "n", slot: null, chat: "c", at: 1, bot: "Fenir", why: "answered", preview: "Tea is ready" }

async function rig(t: TestContext, o: Partial<Options> = {}) {
  const apple = await appleService(), link = openApple(apple.publisher, { at: apple.at, longestMs: 400 }), said: string[] = []
  // Its own address is known only once it listens, and it signs passes for that one.
  let real!: http.Server
  const front = relay({ own, origin: "http://127.0.0.1", apple: link })
  front.listen(0, "127.0.0.1")
  await once(front, "listening")
  const { port } = front.address() as AddressInfo, origin = `http://127.0.0.1:${port}`
  front.close()
  await once(front, "close")
  const start = async (more: Partial<Options> = {}) => { real = relay({ own, origin, apple: link, say: (x) => said.push(x), ...o, ...more }); real.listen(port, "127.0.0.1"); await once(real, "listening") }
  const stop = async () => { const closed = once(real, "close"); real.close(); real.closeAllConnections(); await closed }
  await start()
  t.after(async () => { await stop(); link.close(); await apple.close() })
  const { server } = await app(t), push = openWebPush(server, { pushAt: [origin] })
  const ask = async (body: unknown) => fetch(`${origin}/v1/addresses`, { method: "POST", body: JSON.stringify(body) })
  const endpoint = async (key = push.key()): Promise<string> => { const res = await ask({ token, key }); assert.equal(res.status, 201); return ((await res.json()) as { endpoint: string }).endpoint }
  return { apple, said, origin, push, start, stop, ask, endpoint }
}

test("what a server sealed reaches the phone, and only the phone can open it", async (t) => {
  const { apple, push, endpoint } = await rig(t), phone = subscriber(await endpoint()), address = push.check(phone.subscription), until = Date.now() + 3600_000
  assert.equal(await push.send({ id: "d", address }, told, until, AbortSignal.timeout(5000)), "handed-over")
  const h = apple.got[0]!, sealed = Buffer.from(h.payload.p, "base64")
  assert.equal(h.token, token)
  assert.ok(apple.signed(h))
  assert.equal(JSON.parse(phone.open(sealed)).preview, "Tea is ready")
  assert.throws(() => subscriber("https://x").open(sealed))
  assert.ok(!JSON.stringify(h).includes("Tea is ready"))
  assert.deepEqual(h.payload.aps, { alert: { title: "Fenir", "loc-key": "There is something new." }, sound: "default", "mutable-content": 1 })
  assert.deepEqual([h.headers["apns-topic"], h.headers["apns-push-type"], h.headers["apns-priority"]], ["com.example.fenir", "alert", "10"])
  assert.match(String(h.headers["apns-collapse-id"]), /^[\w-]{32}$/)
  assert.ok(Math.abs(Number(h.headers["apns-expiration"]) * 1000 - until) < 3000)
})

test("what each answer of Apple's means for the server", async (t) => {
  const { apple, said, push, endpoint } = await rig(t), address = push.check(subscriber(await endpoint()).subscription)
  const send = (how: typeof apple.how) => { apple.how = how; return push.send({ id: "d", address }, told, Date.now() + 1e6, AbortSignal.timeout(5000)) }
  const later = { again: 60_000 }
  assert.equal(await send({ status: 200 }), "handed-over")
  assert.equal(await send({ status: 410, reason: "Unregistered" }), "gone")
  assert.equal(await send({ status: 400, reason: "BadDeviceToken" }), "gone")
  assert.deepEqual(await send({ status: 429, reason: "TooManyRequests" }), later)
  // The publisher's own trouble. No phone may lose its address, or a notice, over that.
  assert.deepEqual(await send({ status: 403, reason: "InvalidProviderToken" }), later)
  assert.deepEqual(await send({ status: 500, reason: "InternalServerError" }), later)
  assert.deepEqual(await send({ status: 400, reason: "DeviceTokenNotForTopic" }), later)
  // Apple may have it.
  assert.equal(await send("cut"), "unknown")
  assert.equal(await send("silent"), "unknown")
  assert.equal(await send({ status: 200 }), "handed-over") // on a new connection
  assert.deepEqual(said, ["Apple: 403 InvalidProviderToken", "Apple: 500 InternalServerError", "Apple: 400 DeviceTokenNotForTopic", "Apple: no answer", "Apple: no answer"])
})

test("one that Apple doesn't answer cuts off no other", async (t) => {
  const { apple, push, endpoint } = await rig(t), address = push.check(subscriber(await endpoint()).subscription)
  const send = () => push.send({ id: "d", address }, told, Date.now() + 1e6, AbortSignal.timeout(5000))
  apple.how = { status: 200 }
  await send() // so both share a connection
  apple.how = "silent"
  const first = send()
  await until("the first", () => apple.got.length === 2)
  await new Promise((go) => setTimeout(go, 200))
  apple.how = { status: 200, afterMs: 300 } // it ends after the first one's time is over, and within its own
  const second = send()
  assert.equal(await first, "unknown")
  assert.equal(await second, "handed-over")
  assert.equal(apple.got.length, 3)
})

test("when Apple can't be reached at all, the server knows that nobody got it", async () => {
  const apple = await appleService(), link = openApple(apple.publisher, { at: apple.at })
  await apple.close()
  assert.equal((await link.send({ token, payload: "{}", silent: true, until: Date.now() + 1e6 })).never, true)
  link.close()
})

test("nothing gets through without the signature of the server that the phone named", async (t) => {
  const { apple, origin, push, endpoint, start, stop } = await rig(t), other = await app(t), theirs = openWebPush(other.server, { pushAt: [origin] })
  const at = await endpoint(), body = new Uint8Array(200)
  const raw = async (to: string, headers: Record<string, string> = {}) => (await fetch(to, { method: "POST", body, headers: { ttl: "60", "content-encoding": "aes128gcm", ...headers } })).status
  assert.equal(await raw(at), 403)
  assert.equal(await raw(at, { authorization: "vapid t=a.b.c, k=d" }), 403)
  const { subscription } = subscriber(at)
  assert.equal(await theirs.send({ id: "d", address: theirs.check(subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "refused")
  // Taken from a request to another service, or too old.
  const late = openWebPush(other.server, { pushAt: [origin], now: () => Date.now() - 13 * 3600_000 }), for2 = subscriber(await endpoint(theirs.key())).subscription
  assert.equal(await late.send({ id: "d", address: late.check(for2) }, told, Date.now(), AbortSignal.timeout(5000)), "refused")
  assert.equal(await theirs.send({ id: "d", address: theirs.check(for2) }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "handed-over")
  await stop()
  await start({ origin: "https://elsewhere.example" })
  assert.equal(await push.send({ id: "d", address: push.check(subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "refused")
  await stop()
  await start({ own: randomBytes(32) })
  assert.equal(await push.send({ id: "d", address: push.check(subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "gone") // the phone gets a new one
  await stop()
  await start() // the same key again, so the address still holds
  assert.equal(await push.send({ id: "d", address: push.check(subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "handed-over")
  const changed = at.slice(0, -5) + (at.at(-5) === "A" ? "B" : "A") + at.slice(-4)
  assert.equal(await raw(changed), 404)
  assert.equal(apple.got.length, 2)
})

test("only a phone's token and a server's key make an address, and it says neither", async (t) => {
  const { push, ask, endpoint } = await rig(t), key = push.key()
  for (const bad of [null, "x", {}, { token }, { key }, { token: "zz", key }, { token: `${token}/../x`, key }, { token, key: "AAAA" }, { token, key: Buffer.alloc(65, 4).toString("base64url") }, { token: "ab".repeat(1000), key }]) assert.ok([400, 413].includes((await ask(bad)).status), JSON.stringify(bad))
  const at = await endpoint(), inside = Buffer.from(at.split("/p/")[1]!, "base64url").toString("hex")
  assert.ok(!inside.includes(token) && !inside.includes(Buffer.from(key, "base64url").toString("hex")))
  assert.notEqual(at, await endpoint()) // so two addresses don't show that they are the same phone's
})

test("everything that it takes fits into what Apple takes, and a silent one wakes nobody", async (t) => {
  const { apple, origin, push, endpoint } = await rig(t), at = await endpoint(), phone = subscriber(at)
  await push.send({ id: "d", address: push.check(phone.subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000))
  // The server's own signature, on a body that it wouldn't make.
  let authorization = ""
  const real = globalThis.fetch
  t.mock.method(globalThis, "fetch", (async (to: string, init: RequestInit) => { authorization = (init.headers as Record<string, string>).authorization ?? authorization; return real(to, init) }) as typeof fetch)
  await push.send({ id: "d", address: push.check(phone.subscription) }, told, Date.now() + 1e6, AbortSignal.timeout(5000))
  const raw = async (bytes: number, more: Record<string, string> = {}) => (await real(at, { method: "POST", body: new Uint8Array(bytes), headers: { authorization, ttl: "60", "content-encoding": "aes128gcm", topic: "a".repeat(32), ...more } })).status
  assert.equal(await raw(mostBytes), 201)
  assert.ok(JSON.stringify(apple.got.at(-1)!.payload).length <= 4096)
  assert.equal(await raw(mostBytes + 1), 413)
  // Also when it comes in parts, and more would follow.
  const long = http.request(at, { method: "POST", headers: { authorization, ttl: "60", "content-encoding": "aes128gcm" } })
  long.on("error", () => {}).write(Buffer.alloc(mostBytes + 1))
  const [refused] = (await once(long, "response")) as [http.IncomingMessage]
  assert.equal(refused.statusCode, 413)
  long.destroy()
  assert.equal(await raw(10, { ttl: "soon" }), 400)
  assert.equal(await raw(10, { topic: "a/b" }), 400)
  assert.equal(await raw(10, { "content-encoding": "gzip" }), 400)
  assert.equal(await raw(10, { urgency: "very-low" }), 201)
  const { headers, payload } = apple.got.at(-1)!
  assert.deepEqual([payload.aps, headers["apns-push-type"], headers["apns-priority"]], [{ "content-available": 1 }, "background", "5"])
  assert.equal((await real(`${origin}/health`)).status, 200)
  assert.equal((await real(`${origin}/p/`)).status, 404)
})

test("one phone or one asker can't use up what all have, and a minute later it goes on", async (t) => {
  let now = Date.now()
  const { apple, push, ask, endpoint } = await rig(t, { perPhone: 3, perAsker: 4, now: () => now }), address = push.check(subscriber(await endpoint()).subscription)
  const send = () => push.send({ id: "d", address }, told, now + 1e6, AbortSignal.timeout(5000))
  for (let i = 0; i < 3; i++) assert.equal(await send(), "handed-over")
  assert.deepEqual(await send(), { again: 60_000 }) // the server keeps it until then
  assert.equal(apple.got.length, 3)
  for (let i = 0; i < 3; i++) assert.equal((await ask({ token, key: push.key() })).status, 201)
  assert.equal((await ask({ token, key: push.key() })).status, 429)
  now += 60_000
  assert.equal(await send(), "handed-over")
  assert.equal((await ask({ token, key: push.key() })).status, 201)
})

test("after many notifications, neither its disk nor what it prints holds anything of anyone", async (t) => {
  const apple = await appleService(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-")), free = net.createServer().listen(0, "127.0.0.1")
  await once(free, "listening")
  const { port } = free.address() as AddressInfo, origin = `http://127.0.0.1:${port}`
  await new Promise((go) => free.close(go))
  fs.writeFileSync(path.join(dir, "apple.p8"), apple.publisher.key)
  fs.mkdirSync(path.join(dir, "data"))
  let printed = ""
  const p = spawn(process.execPath, [path.join(import.meta.dirname, "../src/main.ts")], { env: {
    ...process.env, RELAY_ORIGIN: origin, RELAY_DATA: path.join(dir, "data"), RELAY_PER_PHONE: "0", PORT: String(port), HOST: "127.0.0.1", APPLE_AT: apple.at,
    APPLE_KEY_FILE: path.join(dir, "apple.p8"), APPLE_KEY_ID: apple.publisher.keyId, APPLE_TEAM_ID: apple.publisher.team, APPLE_TOPIC: apple.publisher.topic,
  } })
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { printed += d })
  t.after(async () => { p.kill("SIGKILL"); await apple.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  await until("the relay", () => { assert.equal(p.exitCode, null, printed); return printed.includes("running") })
  const { server } = await app(t), push = openWebPush(server, { pushAt: [origin] }), secrets = [push.key(), "Tea is ready"]
  for (let phone = 0; phone < 20; phone++) {
    const token = randomBytes(32).toString("hex"), res = await fetch(`${origin}/v1/addresses`, { method: "POST", body: JSON.stringify({ token, key: push.key() }) })
    const { endpoint } = (await res.json()) as { endpoint: string }, address = push.check(subscriber(endpoint).subscription)
    secrets.push(token, endpoint.split("/").at(-1)!)
    // Some fail, since trouble is what gets printed.
    apple.how = phone % 5 === 4 ? { status: 500, reason: "InternalServerError" } : { status: 200 }
    const sent = await Promise.all(Array.from({ length: 70 }, () => push.send({ id: "d", address }, told, Date.now() + 1e6, AbortSignal.timeout(20_000))))
    assert.ok(sent.every((x) => (phone % 5 === 4 ? typeof x === "object" : x === "handed-over")))
  }
  assert.equal(apple.got.length, 1400) // more than 60 a minute for each, since that limit is off
  assert.match(printed, /500/)
  const files = fs.readdirSync(path.join(dir, "data"))
  assert.deepEqual(files, ["relay.key"])
  const all = printed + fs.readFileSync(path.join(dir, "data", "relay.key"), "latin1")
  for (const s of secrets) assert.ok(!all.includes(s))
})
