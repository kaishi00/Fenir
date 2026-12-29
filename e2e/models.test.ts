import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseAccount, parseBots, parseModels } from "@fenir/protocol"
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
