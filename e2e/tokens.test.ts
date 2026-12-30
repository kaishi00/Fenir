import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseAsked, parseBots, parseSpent } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { house } from "./house.ts"
import { provider } from "./provider.ts"

// Without its behavior's id until a browser takes part.
for (const style of ["openai", "anthropic"] as const)
  test(`when a provider in ${style}'s format closes the socket halfway, two devices show an estimate, and the totals keep it apart`, async (t) => {
    const p = await provider(), h = await house(t)
    t.after(() => p.close())
    const ana = await h.owner("Ana"), phone = await h.device("Ana"), account = randomUUID()
    await Promise.all([ana.listen(t), phone.listen(t)])
    await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: style, name: "Home server", address: p.address })
    const [fenir] = parseBots(await ana.ok("GET", "/v1/bots")), chat = fenir!.chat
    await ana.ok("PATCH", `/v1/bots/${fenir!.id}`, { model: { account, model: "small" } })
    await ana.say(chat, "say All of it")
    await ana.answered(chat)
    await ana.say(chat, "end early Only the first half of it")
    const hers = await ana.answered(chat)
    await until("that answer on the phone", () => phone.state.messages[chat]?.some((m) => m.id === hers.id && m.from === "model" && m.state !== "writing"))
    const other = await phone.answered(chat)
    assert.deepEqual([hers.state, hers.count?.kind, other], ["interrupted", "estimated", hers])

    const requests = parseAsked(await phone.ok("GET", `/v1/chats/${chat}/requests`)), days = parseSpent(await phone.ok("GET", "/v1/tokens"))
    assert.deepEqual(requests.map((r) => r.count), [hers.count, { kind: "final", tokens: { input: 20, output: 3, cached: 5 } }])
    assert.equal(days.reduce((n, d) => n + d.totals.final.input, 0), 20)
    assert.equal(days.reduce((n, d) => n + d.totals.estimated.output, 0), hers.count?.kind === "estimated" ? hers.count.tokens.output : -1)
    assert.equal(p.asked.length, 2)
  })
