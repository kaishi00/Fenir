// What the first chat offers to whoever just set Fenir up.
import assert from "node:assert/strict"
import { test } from "node:test"
import { app } from "./app.ts"

test("each offer goes once it is done, also elsewhere, and all go once they are put away", { tags: ["account.first-chat"] }, async (t) => {
  const h = await app(t), set = await (await fetch(`${h.base}/v1/set-up`, { method: "POST", headers: { connection: "close" }, body: JSON.stringify({ code: h.people.setUpCode(), name: "Ana", password: "a password of her own", device: "Test", keep: "secret" }) })).json() as { secret: string; person: string }
  const ana = { person: set.person, space: "", session: "", secret: set.secret }, at = "/v1/welcome", now = () => h.ok(ana, "GET", at)
  const [bot] = (await h.ok(ana, "GET", "/v1/bots")).bots
  assert.deepEqual(await now(), { chat: bot.chat, left: ["web", "phone", "away", "invite", "tends"] })
  await h.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { administers: true })
  await h.ok(ana, "POST", "/v1/invites", { name: "Ben", role: "member" })
  await h.ok(ana, "PUT", "/v1/away", { way: "home" })
  assert.deepEqual((await now()).left, ["web", "phone"])
  // The order of the bots on the screen changes nothing, and a phone's browser counts as well as Fenir's app.
  const { bot: other } = await h.ok(ana, "POST", "/v1/bots", { id: crypto.randomUUID(), name: "Nova" })
  await h.ok(ana, "PUT", "/v1/bots/order", { bots: [other.id, bot.id] })
  assert.equal((await now()).chat, bot.chat)
  await fetch(`${h.base}/v1/sign-in`, { method: "POST", headers: { connection: "close" }, body: JSON.stringify({ name: "Ana", password: "a password of her own", device: "Safari on iPhone", keep: "secret" }) })
  assert.deepEqual((await now()).left, ["web"])
  assert.equal((await h.call(ana, "PUT", at, { on: true })).status, 400)
  assert.deepEqual(await h.ok(ana, "PUT", at, { on: false }), { chat: null, left: [] })
  assert.deepEqual(await now(), { chat: null, left: [] })
})
