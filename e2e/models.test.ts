import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseAccount, parseBots, parseModels, parseUses } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { house } from "./house.ts"
import { provider } from "./provider.ts"

for (const style of ["openai", "anthropic"] as const)
  test(`a client chats with a model at an address in ${style}'s format, also when the socket closes halfway`, { tags: ["models.custom"] }, async (t) => {
    const p = await provider({ key: "sk-secret-of-the-home-server" })
    t.after(() => p.close())
    const h = await house(t)
    const ana = await h.owner("Ana")
    await ana.listen(t)

    const account = randomUUID(), given = { id: account, kind: "address", provider: style, name: "Home server", address: p.address }
    const refused = await ana.call("POST", "/v1/accounts", { ...given, key: "not-the-right-one" })
    assert.deepEqual([refused.status, refused.body.error], [409, "Home server answered with an error (401): Incorrect API key provided: [key]"])
    parseAccount((await ana.ok("POST", "/v1/accounts", { ...given, key: p.key })).account)
    const { models } = parseModels(await ana.ok("GET", "/v1/models"))
    assert.deepEqual(models.map((m) => [m.name, m.accountName, m.context]), [["Small", "Home server", 32_000], ["Large", "Home server", 200_000]])

    const [fenir] = parseBots(await ana.ok("GET", "/v1/bots")), chat = fenir!.chat
    await ana.ok("PATCH", `/v1/bots/${fenir!.id}`, { model: models[0]!.ref })
    await ana.say(chat, "slow Good morning, Ana. The kettle is on.")
    const said = await ana.answered(chat)
    assert.deepEqual([said.text, said.state, said.model, said.count], ["Good morning, Ana. The kettle is on.", "done", models[0]!.ref, { kind: "final", tokens: { input: 20, output: 9, cached: 5 } }])
    assert.ok(ana.got.filter((u) => u.kind === "text").length > 3, "it arrived in pieces")

    await ana.say(chat, "end early The toast is")
    const broke = await ana.answered(chat)
    assert.deepEqual([broke.text, broke.state, broke.problem, broke.count?.kind], ["The toast is", "interrupted", "The connection to Home server broke.", "estimated"])

    await ana.say(chat, "say Burnt")
    assert.equal((await ana.answered(chat)).text, "Burnt")
    assert.deepEqual(p.asked.map((a) => [a.style, a.key, a.body.model]), Array(3).fill([style, p.key, "small"]))
    assert.ok(!h.log().includes(p.key!))
  })

test("a person replaces their key while someone else's answer is written, and nobody is interrupted", { tags: ["models.keys", "settings.live"] }, async (t) => {
  const p = await provider({ slowMs: 40 })
  t.after(() => p.close())
  const h = await house(t, "--provider-at", `openai=${p.providers.openai}`)
  p.models = [{ id: "gpt-5.4" }]
  const ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), keys = { ana: "sk-secret-of-ana-0001", ben: "sk-secret-of-ben-0002", next: "sk-secret-of-ana-0003" }
  await ana.listen(t)
  await ben.listen(t)
  const chat = {} as Record<"ana" | "ben", string>, account = { ana: randomUUID(), ben: randomUUID() }
  for (const [name, c] of [["ana", ana], ["ben", ben]] as const) {
    assert.equal(parseAccount((await c.ok("POST", "/v1/accounts", { id: account[name], kind: "key", provider: "openai", key: keys[name] })).account).key, keys[name].slice(-4))
    const [bot] = parseBots(await c.ok("GET", "/v1/bots"))
    await c.ok("PATCH", `/v1/bots/${bot!.id}`, { model: { account: account[name], model: "gpt-5.4" } })
    chat[name] = bot!.chat
  }
  const text = "The tomatoes need water. ".repeat(20).trim()
  await ben.say(chat.ben, `slow ${text}`)
  await ana.say(chat.ana, `slow ${text}`)
  await until("both answers", () => p.writing === 2)

  assert.equal((await ana.ok("PUT", `/v1/accounts/${account.ana}`, { key: keys.next })).account.key, "0003")
  assert.equal(p.writing, 2)
  // The next request has the new key, with the same server still running.
  assert.deepEqual([(await ana.answered(chat.ana)).text, (await ben.answered(chat.ben)).text], [text, text])
  await ana.say(chat.ana, "say Hello again")
  assert.equal((await ana.answered(chat.ana)).text, "Hello again")
  assert.deepEqual(p.asked.map((a) => a.key).sort(), [keys.ana, keys.ben, keys.next].sort())
  assert.equal(p.asked.at(-1)!.key, keys.next)
  // He heard nothing of it.
  assert.ok(!JSON.stringify(ben.got).includes(account.ana))
  for (const key of Object.values(keys)) assert.ok(!h.log().includes(key))
})

test("the owner shares a model with a limit, and turns it off while someone uses it", { tags: ["models.shared", "settings.live"] }, async (t) => {
  const p = await provider({ slowMs: 40 })
  t.after(() => p.close())
  const h = await house(t), ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), id = randomUUID(), at = `/v1/accounts/${id}`
  await ana.listen(t)
  await ben.listen(t)
  await ana.ok("POST", "/v1/accounts", { id, kind: "address", name: "Family", address: p.address })
  const { person } = await ben.ok("GET", "/v1/me")
  await ana.ok("PUT", `${at}/share`, { on: true, limits: [{ person, tokens: 20, days: 1 }] })
  const chat = {} as Record<"ana" | "ben", string>
  for (const [name, c] of [["ana", ana], ["ben", ben]] as const) {
    const shared = parseModels(await c.ok("GET", "/v1/models")).models.find((m) => m.ref.account === id)!
    assert.equal(shared.from, name === "ana" ? null : "Ana")
    const [bot] = parseBots(await c.ok("GET", "/v1/bots"))
    await c.ok("PATCH", `/v1/bots/${bot!.id}`, { model: shared.ref })
    chat[name] = bot!.chat
  }
  await ben.say(chat.ben, "say Where is the key to the shed?")
  assert.equal((await ben.answered(chat.ben)).state, "done")
  await ben.say(chat.ben, "say And the ladder?")
  assert.match((await ben.answered(chat.ben)).problem!, /the limit that Ana set for you on this model\. It opens again in about 24 hours\./)
  assert.equal(p.asked.length, 1)
  const uses = await ana.ok("GET", `${at}/uses`)
  assert.deepEqual(parseUses(uses).map((u) => [u.name, u.totals.final]), [["Ben", { input: 20, output: 8, cached: 5 }]])
  assert.ok(!/shed|ladder/.test(JSON.stringify(uses)))

  // Without the limit he goes on, until she stops sharing. Hers isn't touched.
  await ana.ok("PUT", `${at}/share`, { on: true, limits: [] })
  const text = "The tomatoes need water. ".repeat(20).trim()
  await ana.say(chat.ana, `slow ${text}`)
  await ben.say(chat.ben, `slow ${text}`)
  await until("both answers", () => p.writing === 2 && ben.got.at(-1)?.kind === "text")
  await ana.ok("PUT", `${at}/share`, { on: false })
  assert.equal((await ben.answered(chat.ben)).state, "interrupted")
  await ben.say(chat.ben, "say Hello?")
  assert.equal((await ben.answered(chat.ben)).problem, "This model isn't there any more. Choose another one.")
  assert.equal((await ana.answered(chat.ana)).text, text)
  assert.equal(p.asked.length, 3)
})
