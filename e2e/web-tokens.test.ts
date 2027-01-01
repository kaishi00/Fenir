import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots } from "@fenir/protocol"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"


/** Ana in a browser, in her Bot Chat, with a server of her own that has two models. */
async function ana(t: TestContext) {
  const p = await provider(), h = await house(t), account = randomUUID()
  t.after(() => p.close())
  p.models = [{ id: "small" }, { id: "large" }]
  const other = await h.owner("Ana")
  await other.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = parseBots(await other.ok("GET", "/v1/bots"))
  await other.ok("PATCH", `/v1/bots/${fenir!.id}`, { model: { account, model: "small" } })
  const page = await h.enter("Ana")
  await page.goto(`${h.base}/chat/${fenir!.chat}`)
  return { p, h, page }
}

test("Ana gives a chat another model, and it answers with all that was said", { tags: ["chat.switch-model"] }, async (t) => {
  const { p, page } = await ana(t)
  await write(page, "say The canoe is green")
  await expect(answers(page)).toContainText("The canoe is green")
  await page.getByRole("button", { name: /, model$/ }).click()
  await page.getByRole("listitem").getByRole("button", { name: "large", exact: true }).click()
  await expect(page.getByRole("button", { name: /^large, model$/i })).toBeVisible()
  await write(page, "say And the paddle is red")
  await expect(answers(page).last()).toContainText("And the paddle is red")
  assert.deepEqual(p.asked.map((a) => a.body.model), ["small", "large"])
  assert.match(JSON.stringify(p.asked[1]!.body), /The canoe is green/)
})

test("an answer that the provider cut off counts as an estimate, beside what it counted itself", { tags: ["tokens.every-request"] }, async (t) => {
  const { p, h, page } = await ana(t)
  await write(page, "say All of it")
  await expect(answers(page)).toContainText("23 tokens")
  await write(page, "end early Only the first half of it")
  await expect(answers(page).last()).toContainText("at least about")
  await page.goto(`${h.base}/settings/tokens`)
  await expect(page.getByText("23 tokens, in 14 days")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "Home server" })).toHaveText(/^Home server23\d+% reused$/)
  await expect(page.locator(".apart").getByRole("definition")).toHaveText([/^At least about \d+$/, /^Answers without a count/])
  assert.equal(p.asked.length, 2)
})

test("Ana sees what her requests were made of, how much was reused and what for", { tags: ["tokens.where-they-went"] }, async (t) => {
  const { h, page } = await ana(t)
  await write(page, "say All of it")
  await expect(answers(page)).toContainText("23 tokens")
  await page.goto(`${h.base}/settings/tokens`)
  const part = (name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name }) })
  await expect(part("What was sent").getByRole("listitem").filter({ hasText: "Fenir's own instructions" })).toContainText(/\d+%about \d+/)
  await expect(part("What was sent").getByRole("listitem").filter({ hasText: "Personality and instructions" })).toBeVisible()
  await expect(part("What it was for").getByRole("listitem")).toHaveText(["Answers in chats2325% reused"])
})
