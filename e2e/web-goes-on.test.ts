// An answer that goes on by itself, after its model couldn't be asked and when its steps fill what the model can read, with the real server and a real browser.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots, parseMessages, parseModels } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

async function ana(t: TestContext) {
  const p = await provider({ slowMs: 150 }), h = await house(t)
  t.after(() => p.close())
  p.models = [{ id: "small", display_name: "Small", max_input_tokens: 24_000 }]
  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  const page = await h.enter("Ana")
  await page.goto(`${h.base}/chat/${bot.chat}`)
  const session = async () => { const id = randomUUID(); await client.ok("POST", "/v1/chats", { id, bot: bot.id }); await page.goto(`${h.base}/chat/${id}`) }
  return { p, h, page, session, client, chat: bot.chat }
}

test("Ana sees why an answer waits, also after the server was killed, and it goes on by itself once its model is back", { tags: ["chat.retry"] }, async (t) => {
  const { p, h, page, client, chat } = await ana(t)
  p.down = true
  await write(page, "say The kettle is on")
  await expect(answers(page)).toContainText("Down for repairs")
  await expect(answers(page)).toContainText(/It tries again/)
  // Killed while it waits again. A request that is under way then has an unknown outcome, and isn't made again.
  const waits = async () => { const m = parseMessages(await client.ok("GET", `/v1/chats/${chat}/messages`)).at(-1)!; return m.from === "model" && m.until !== undefined }
  await until("another try to have failed", async () => p.asked.length === 2 && await waits())
  await h.kill()
  await h.start()
  p.down = false
  await expect(answers(page)).toContainText("The kettle is on", { timeout: 30_000 })
  await expect(answers(page)).toHaveCount(1)
  await expect(answers(page)).not.toContainText("tries again")

  // What she writes while one waits goes ahead.
  p.down = true
  await write(page, "say Never mind this")
  await expect(answers(page).last()).toContainText("Down for repairs")
  p.down = false
  await write(page, "say The toast is done")
  await expect(answers(page).last()).toContainText("The toast is done")
})

test("an answer with more steps than its model can read goes on, and Ana can write to it or stop it meanwhile", { tags: ["chat.long-answer"] }, async (t) => {
  const { p, page, session } = await ana(t), shortens = () => p.asked.filter((r) => JSON.stringify(r.body).includes("are about to be taken out")).length
  p.rounds = 2
  const work = (name: string) => `use make_file ${JSON.stringify({ name, content: "One word after the other. ".repeat(1400) })}`

  p.means[""] = "say It went on"
  await write(page, work("first.txt"))
  await expect(answers(page)).toHaveCount(1)
  await expect(answers(page).last()).toContainText("It went on", { timeout: 20_000 })
  assert.equal(shortens(), 1)
  assert.doesNotMatch(JSON.stringify(p.asked.at(-1)!.body), /are about to be taken out/)

  await session()
  p.means[""] = `slow ${"What it did so far. ".repeat(5)}`
  await write(page, work("second.txt"))
  await until("its steps to be put in short", () => shortens() === 2)
  await write(page, "say This instead")
  await expect(answers(page).last()).toContainText("This instead", { timeout: 20_000 })
  await expect(page.getByRole("region", { name: "Chat" })).not.toContainText("What it did so far")

  await session()
  p.means[""] = "hang"
  await write(page, work("third.txt"))
  await until("its steps to be put in short", () => shortens() === 3)
  await page.getByRole("button", { name: "Stop" }).click()
  await expect(answers(page).last()).toContainText("Stopped")
})
