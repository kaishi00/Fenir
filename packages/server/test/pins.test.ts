import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test } from "node:test"
import { parsePins, type Choice } from "@fenir/protocol"
import { provider } from "../../../e2e/provider.ts"
import { until } from "../../runner/test/helpers.ts"
import { app, follow, model, type App, type Device } from "./app.ts"

const another = { account: "stand-in", model: "stand-in-2" }
const pins = async (a: App, d: Device) => parsePins(await a.ok(d, "GET", "/v1/models"))
const pin = async (a: App, d: Device, model: Choice, on = true) => parsePins(await a.ok(d, "PUT", "/v1/models/pins", { model, on }))

describe("pinned models", { tags: ["models.pins"] }, () => {
  test("are there on every device and after a restart, in the order they were pinned", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben"), apps = follow(a.base, a.device(ana.person)), his = follow(a.base, ben)
    await Promise.all([apps.has("start"), his.has("start")])
    assert.deepEqual(await pins(a, ana), [])
    await pin(a, ana, { ...another, effort: "max" })
    assert.deepEqual(await pin(a, ana, model), [{ ...another, effort: "max" }, model])
    // A press that comes twice changes nothing.
    assert.deepEqual(await pin(a, ana, { ...another, effort: "low" }), [{ ...another, effort: "max" }, model])
    await a.chat(ana) // comes last
    await apps.has("chat")
    assert.deepEqual(apps.got.filter((u) => u.kind === "pins").map((u) => u.pins.length), [1, 2])
    assert.ok(!his.got.some((u) => u.kind === "pins"))
    await a.stop()
    await a.start()
    assert.deepEqual([await pins(a, ana), await pins(a, ben)], [[{ ...another, effort: "max" }, model], []])
    assert.deepEqual([await pin(a, ana, another, false), await pin(a, ana, another, false)], [[model], [model]])
  })

  test("keep the effort that was used with them last, wherever that was", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [bot] = await a.bots(ana), chat = await a.chat(ana), at = { bot: `/v1/bots/${bot!.id}`, chat: `/v1/chats/${chat}` }
    await pin(a, ana, model)
    const apps = follow(a.base, ana)
    await apps.has("start")
    await a.ok(ana, "PATCH", at.chat, { model: { ...model, effort: "low" } })
    assert.deepEqual(await pins(a, ana), [{ ...model, effort: "low" }])
    await a.ok(ana, "PATCH", at.bot, { model: { ...model, fast: true } })
    assert.deepEqual(await pins(a, ana), [{ ...model, fast: true }])
    const made = { id: randomUUID(), bot: bot!.id, model: { ...model, effort: "off" } }
    await a.ok(ana, "POST", "/v1/chats", made)
    assert.deepEqual(await pins(a, ana), [{ ...model, effort: "off" }])
    // A session that starts without one of its own uses its bot's.
    await a.ok(ana, "POST", "/v1/chats", { id: randomUUID(), bot: bot!.id })
    assert.deepEqual(await pins(a, ana), [{ ...model, fast: true }])
    await a.ok(ana, "PATCH", at.chat, { model: { ...model, effort: "low" } })
    // The chat goes back to its bot's.
    await a.ok(ana, "PATCH", at.chat, { model: null })
    assert.deepEqual(await pins(a, ana), [{ ...model, fast: true }])
    // Another model, a new title and the same choice again are none of its business.
    await a.ok(ana, "PATCH", at.chat, { model: { ...another, effort: "max" } })
    await a.ok(ana, "PATCH", at.chat, { title: "Lunch" })
    await a.ok(ana, "POST", "/v1/chats", made)
    await a.ok(ana, "PATCH", at.bot, { model: { ...model, fast: true } })
    assert.deepEqual(await pins(a, ana), [{ ...model, fast: true }])
    await a.ok(ana, "PATCH", at.chat, { title: "Dinner" })
    await until("the last change", () => apps.got.some((u) => u.kind === "chat" && u.chat.title === "Dinner"))
    assert.equal(apps.got.filter((u) => u.kind === "pins").length, 6)
  })

  test("have to be there, and go with their account", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner")
    for (const [body, status, error] of [
      [{ model: { account: "nowhere", model: "x" }, on: true }, 409, "This model isn't there any more. Choose another one."], [{ model: { ...model, effort: "max" }, on: true }, 409, "Stand-in doesn't have this effort. Choose another one."],
      [{ model }, 400], [{ on: true }, 400],
    ] as const) {
      const said = await a.call(ana, "PUT", "/v1/models/pins", body)
      assert.equal(said.status, status)
      if (error) assert.equal(said.body.error, error)
    }
    // One that is gone can still be taken off.
    assert.deepEqual(await pin(a, ana, { account: "nowhere", model: "x" }, false), [])

    const p = await provider(), id = randomUUID(), hers = { account: id, model: "small" }
    t.after(() => p.close())
    await a.ok(ana, "POST", "/v1/accounts", { id, kind: "address", provider: "openai", name: "Home server", address: p.address })
    assert.deepEqual([await pin(a, ana, hers), await pin(a, ana, model)], [[hers], [hers, model]])
    await a.ok(ana, "DELETE", `/v1/accounts/${id}`)
    assert.deepEqual(await pins(a, ana), [model])
  })
})
