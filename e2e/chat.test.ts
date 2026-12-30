import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { house } from "./house.ts"
import { provider } from "./provider.ts"

async function start(t: Parameters<typeof house>[0]) {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const ana = await h.owner("Ana"), phone = await h.device("Ana"), account = randomUUID()
  await Promise.all([ana.listen(t), phone.listen(t)])
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = parseBots(await ana.ok("GET", "/v1/bots"))
  await ana.ok("PATCH", `/v1/bots/${fenir!.id}`, { model: { account, model: "small" } })
  return { p, h, ana, phone, chat: fenir!.chat }
}
const long = `slow ${"One word after another, and it goes on for a good while so that something can happen. ".repeat(3)}The end.`

for (const how of ["killed", "stopped"] as const) test(`a server ${how} while an answer is written shows it as cut off on both devices, asks nobody again by itself, and answers when asked`, { tags: ["chat.recover"], skip: how === "stopped" && process.platform === "win32" && "Windows ends a program without telling it to stop" }, async (t) => {
  const { p, h, ana, phone, chat } = await start(t)
  await ana.say(chat, long)
  await until("some of it", () => { const m = phone.state.messages[chat]?.at(-1); return m?.from === "model" && m.text.length > 10 })
  if (how === "killed") await h.kill()
  else assert.equal(await h.stop(), 0)
  await h.start()
  const [hers, other] = [await ana.answered(chat), await phone.answered(chat)]
  assert.deepEqual([hers.state, hers.count?.kind, other], ["interrupted", "estimated", hers])
  assert.equal(p.asked.length, 1)

  const { message } = await phone.ok("POST", `/v1/chats/${chat}/again`, { message: hers.id })
  await until("the new answer", () => [ana, phone].every((c) => c.state.messages[chat]!.some((m) => m.id === message.id)))
  const [again, there] = [await ana.answered(chat), await phone.answered(chat)]
  assert.deepEqual([again.id, again.state, again.text, there], [message.id, "done", long.slice(5), again])
  assert.equal(p.asked.length, 2)
})

test("one device stops what the other asked for, and the provider hears of it", { tags: ["chat.reply"] }, async (t) => {
  const { p, ana, phone, chat } = await start(t)
  await ana.say(chat, long)
  await until("some of it", () => { const m = phone.state.messages[chat]?.at(-1); return m?.from === "model" && m.text.length > 10 })
  await phone.ok("POST", `/v1/chats/${chat}/stop`, { message: phone.state.messages[chat]!.at(-1)!.id })
  const [hers, other] = [await ana.answered(chat), await phone.answered(chat)]
  assert.deepEqual([hers.state, other], ["stopped", hers])
  await until("the provider to stop", () => p.writing === 0)
  await ana.say(chat, "say And on")
  await until("the next answer", () => ana.state.messages[chat]!.length === 4)
  assert.equal((await ana.answered(chat)).text, "And on")
  assert.equal(p.asked.length, 2)
})
