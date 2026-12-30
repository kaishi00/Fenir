import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots } from "@fenir/protocol"
import { expect, home, house, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const write = async (page: Page, text: string) => { await page.getByLabel("Message", { exact: true }).fill(text); await page.getByRole("button", { name: "Send", exact: true }).click() }
const answers = (page: Page) => page.getByRole("region", { name: "Chat" }).getByRole("article")

/** Ana in a browser, in her Bot Chat, with a server of her own that has two models. */
async function ana(t: TestContext) {
  const p = await provider(), h = await house(t), account = randomUUID()
  t.after(() => p.close())
  p.models = [{ id: "small" }, { id: "large" }]
  const other = await h.owner("Ana")
  await other.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = parseBots(await other.ok("GET", "/v1/bots"))
  await other.ok("PATCH", `/v1/bots/${fenir!.id}`, { model: { account, model: "small" } })
  const page = await h.browser()
  await page.goto(h.base)
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Password", { exact: true }).fill("Ana's own password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await home(page, "Ana")
  await page.goto(`${h.base}/chat/${fenir!.chat}`)
  return { p, h, page }
}

test("Ana gives a chat another model, and it answers with all that was said", { tags: ["chat.switch-model"] }, async (t) => {
  const { p, page } = await ana(t)
  await write(page, "say The canoe is green")
  await expect(answers(page)).toContainText("The canoe is green")
  await page.getByRole("button", { name: /, model$/ }).click()
  await page.getByRole("menuitemradio", { name: /^large/i }).click()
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
  await expect(page.getByText("23 tokens, counted by the providers")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "Home server" }).getByRole("definition")).toHaveText(["23", /^At least about \d+$/, "None"])
  assert.equal(p.asked.length, 2)
})
