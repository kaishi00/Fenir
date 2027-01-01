// A notification's whole way: the real server, the real relay and a stand-in for Apple. The phone is a script here. The
// app's own part is tested in its repository.
import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import http from "node:http"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { openApple } from "../packages/relay/src/apple.ts"
import { relay } from "../packages/relay/src/relay.ts"
import { until } from "../packages/runner/test/helpers.ts"
import { appleService } from "./apple.ts"
import { house } from "./house.ts"
import { provider } from "./provider.ts"
import { subscriber } from "./push.ts"

test("an answer reaches Ana's iPhone through the relay, and goes from it when she reads it on her computer", { tags: ["notify.iphone"] }, async (t) => {
  const [p, apple] = await Promise.all([provider(), appleService()]), link = openApple(apple.publisher, { at: apple.at })
  // The relay has to know its own address, which there is once something listens.
  let real: http.Server | undefined
  const front = http.createServer((req, res) => real!.emit("request", req, res)).listen(0, "127.0.0.1")
  await once(front, "listening")
  const origin = `http://127.0.0.1:${(front.address() as AddressInfo).port}`
  real = relay({ own: randomBytes(32), origin, apple: link })
  t.after(async () => { front.closeAllConnections(); front.close(); link.close(); await Promise.all([p.close(), apple.close()]) })
  const h = await house(t, "--relay-at", origin, "--settle", "0.3"), ana = await h.owner("Ana"), computer = await h.device("Ana")
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await ana.ok("GET", "/v1/models")).models[0]!.ref, fenir = parseBots(await ana.ok("GET", "/v1/bots"))[0]!
  await ana.ok("PATCH", `/v1/bots/${fenir.id}`, { model })
  await ana.ok("PUT", "/v1/notices/relay", { relay: origin })
  // What the app does after signing in.
  const { key } = await ana.ok("GET", "/v1/notices/key"), at = await ana.ok("GET", "/v1/notices/relay"), token = randomBytes(32).toString("hex")
  const { endpoint } = (await (await fetch(`${at.relay}/v1/addresses`, { method: "POST", body: JSON.stringify({ token, key }) })).json()) as { endpoint: string }
  const phone = subscriber(endpoint), device = randomUUID(), open = (i: number) => JSON.parse(phone.open(Buffer.from(apple.got[i]!.payload.p, "base64")))
  await ana.ok("PUT", "/v1/notices/device", { id: device, transport: "iphone", address: phone.subscription, preview: true })
  await ana.ok("POST", `/v1/chats/${fenir.chat}/messages`, { id: randomUUID(), text: "say Tea is **ready**" })
  await until("the notification", () => apple.got.length === 1)
  assert.deepEqual([apple.got[0]!.token, open(0).preview, open(0).chat], [token, "Tea is ready", fenir.chat])
  assert.ok(apple.signed(apple.got[0]!) && !JSON.stringify(apple.got[0]).includes("Tea is"))
  const { messages } = await computer.ok("GET", `/v1/chats/${fenir.chat}/messages`)
  await computer.ok("PUT", `/v1/chats/${fenir.chat}/read`, { message: messages.at(-1).id })
  await until("it to be taken away", () => apple.got.length === 2)
  assert.deepEqual(open(1), { device, gone: [open(0).id] })
  assert.deepEqual([apple.got[1]!.headers["apns-push-type"], apple.got[1]!.headers["apns-priority"], apple.got[1]!.payload.aps], ["background", "5", { "content-available": 1 }])
})
