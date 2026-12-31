// Notifications through the browsers' own services, against a stand-in for them.
import assert from "node:assert/strict"
import { ECDH, randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { pushService, signed, subscriber, topicOf } from "../../../e2e/push.ts"
import { seal } from "../src/notices/seal.ts"
import type { Result, Told } from "../src/notices/send.ts"
import { openWebPush } from "../src/notices/webpush.ts"
import { app, type App, type Device } from "./app.ts"

test("text is sealed as RFC 8291 says, by its own example", () => {
  const sealed = seal("When I grow up, I want to be a watermelon", {
    p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg",
  }, { privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", salt: "DGv6ra1nlYgDCS1FRnbzlw" })
  assert.equal(sealed.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN")
  const to = subscriber("https://x").subscription.keys
  assert.equal(seal("x".repeat(4079), to).length, 86 + 4096)
  assert.throws(() => seal("x".repeat(4080), to), RangeError) // no browser would open it
})

const quick = { settleMs: 50, againMs: 100 }
const listen = async (a: App, d: Device, address: unknown, o: object = {}) => { const id = randomUUID(); await a.ok(d, "PUT", "/v1/notices/device", { id, transport: "web-push", address, preview: true, ...o }); return id }
async function ana(t: TestContext) {
  const service = await pushService()
  t.after(() => service.close())
  const a = await app(t, { pushAt: [service.origin], ...quick }), ana = a.person("Ana", "owner")
  return { service, a, ana, chat: await a.chat(ana), key: (await a.ok(ana, "GET", "/v1/notices/key")).key as string }
}

test("only the browser that it is for can open a push, and the service learns nothing of it", { tags: ["notify.answer"] }, async (t) => {
  const { service, a, ana: d, chat, key } = await ana(t), browser = service.subscriber(), other = service.subscriber()
  const id = await listen(a, d, browser.subscription)
  await a.send(d, chat, "say Tea is ready")
  await until("the push", () => service.got.length === 1)
  const { to, headers, body } = service.got[0]!, told = JSON.parse(browser.open(body))
  assert.equal(to, browser.subscription.endpoint)
  assert.deepEqual({ ...told, id: "", at: 0 }, { device: id, id: "", chat, slot: null, at: 0, bot: "Fenir", why: "answered", preview: "Tea is ready" })
  assert.equal(told.at, (await a.ok(d, "GET", "/v1/chats")).chats.find((c: { id: string }) => c.id === chat).answered) // what reading it is compared with
  assert.throws(() => other.open(body))
  assert.ok(!JSON.stringify([headers, body.toString("latin1")]).includes("Tea is ready"))
  assert.ok(!JSON.stringify(headers).includes(chat))
  assert.deepEqual([headers["content-encoding"], headers.urgency, headers.topic], ["aes128gcm", "high", topicOf(chat)])
  assert.ok(Number(headers.ttl) > 23 * 3600 && Number(headers.ttl) <= 24 * 3600)
  const says = signed(headers, key)
  assert.deepEqual([says.aud, says.sub], [service.origin, "https://github.com/kaishi00/Fenir"])
  assert.ok(says.exp > Date.now() / 1000 && says.exp < Date.now() / 1000 + 24 * 3600)
  // The same key after a restart, or every browser would have to subscribe again. And it is sealed.
  await a.stop()
  await a.start()
  assert.equal((await a.ok(d, "GET", "/v1/notices/key")).key, key)
  assert.ok(!JSON.stringify(a.server.db.prepare("SELECT * FROM settings").all()).includes('"d"'))
})

test("with the preview hidden, no word of the answer is in the push itself, and a long one stays short", async (t) => {
  const { service, a, ana: d, chat } = await ana(t), browser = service.subscriber(), open = service.subscriber()
  await listen(a, d, browser.subscription, { preview: false })
  await listen(a, d, open.subscription)
  await a.send(d, chat, `say ${"Secret tea. ".repeat(900)}`)
  await until("both", () => service.got.length === 2)
  const hidden = service.got.find((g) => g.to === browser.subscription.endpoint)!
  assert.ok(!browser.open(hidden.body).includes("tea"))
  for (const g of service.got) assert.ok(g.body.length < 2500)
})

test("what each answer of a service means", async (t) => {
  const service = await pushService(), { server } = await app(t)
  let closed = false
  t.after(() => closed || service.close())
  const push = openWebPush(server, { pushAt: [`${service.origin}/`] }), address = push.check(service.subscriber().subscription)
  const told: Told = { id: "n", slot: null, chat: "c", at: 1, bot: "Fenir", why: "answered", preview: "Tea" }
  const send = (how: typeof service.how, signal = AbortSignal.timeout(5000)): Promise<Result> => { service.how = how; return push.send({ id: "d", address }, told, Date.now() + 1e6, signal) }
  for (const status of [200, 201, 202]) assert.equal(await send({ status }), "handed-over")
  for (const status of [404, 410]) assert.equal(await send({ status }), "gone")
  for (const status of [400, 401, 403, 413]) assert.equal(await send({ status }), "refused")
  assert.equal(await send({ status: 307, headers: { location: `${service.origin}/elsewhere` } }), "refused")
  assert.ok(service.got.every((g) => !g.to.endsWith("/elsewhere")))
  assert.deepEqual(await send({ status: 429, headers: { "retry-after": "120" } }), { again: 120_000 })
  const later = await send({ status: 503, headers: { "retry-after": new Date(Date.now() + 120_000).toUTCString() } })
  assert.ok(typeof later === "object" && later.again > 100_000 && later.again <= 120_000, JSON.stringify(later))
  for (const none of ["Wed, 21 Oct 2015 07:28:00 GMT", "soon"]) assert.deepEqual(await send({ status: 503, headers: { "retry-after": none } }), { again: 0 })
  assert.deepEqual(await send({ status: 503 }), { again: 0 })
  // An address that was only allowed for a test isn't one any more when the server starts without it.
  const before = service.got.length
  assert.equal(await openWebPush(server).send({ id: "d", address }, told, Date.now() + 1e6, AbortSignal.timeout(5000)), "refused")
  assert.equal(service.got.length, before)
  assert.equal(await send("cut"), "unknown")
  assert.equal(await send("silent", AbortSignal.timeout(300)), "unknown")
  await service.close()
  closed = true
  assert.deepEqual(await send({ status: 201 }), { again: 0 }) // nobody took it
})

test("Fenir sends only to the browsers' own services", async (t) => {
  const a = await app(t), d = a.person("Ana", "owner")
  const put = async (address: unknown) => (await a.call(d, "PUT", "/v1/notices/device", { id: randomUUID(), transport: "web-push", address, preview: true })).status
  const at = (endpoint: string) => subscriber(endpoint).subscription
  for (const good of ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/QH", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.equal(await put(at(good)), 200, good)
  for (const bad of ["http://fcm.googleapis.com/x", "https://192.168.1.1/x", "https://localhost/x", "https://homeserver:11434/x", "https://example.com/x", "https://fcm.googleapis.com.example.com/x", "https://evilpush.apple.com/x",
    "https://push.apple.com.evil.example/x", "https://user:pass@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com@192.168.1.1/x", "file:///etc/passwd", "nonsense", `https://fcm.googleapis.com/${"x".repeat(3000)}`]) assert.equal(await put(at(bad)), 409, bad)
  const { endpoint, keys } = at("https://fcm.googleapis.com/x")
  const short = ECDH.convertKey(keys.p256dh, "prime256v1", "base64url", "base64url", "compressed") as string // the same point, but no browser says it like that
  for (const bad of [undefined, null, "x", {}, { endpoint }, { endpoint, keys: { ...keys, p256dh: short } }, { endpoint, keys: { ...keys, auth: "AAAA" } }, { endpoint, keys: { ...keys, p256dh: keys.auth } }, { endpoint, keys: { ...keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } }]) assert.equal(await put(bad), 409, JSON.stringify(bad))
})
