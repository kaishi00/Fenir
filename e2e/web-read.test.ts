// What Ana reads on one device is read on her others, with the real server and real browsers.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { expect, home, house, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const answers = (page: Page) => page.getByRole("region", { name: "Chat" }).getByRole("article")
const marked = (page: Page) => page.getByRole("link", { name: /New answer$/ })

test("an answer is marked on all of Ana's devices until she reads it on one, also on one that was away", { tags: ["chat.read"] }, async (t: TestContext) => {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, fenir = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model })
  const enter = async (kind: "computer" | "phone") => {
    const page = await h.browser(kind)
    await page.goto(h.base)
    await page.getByLabel("Name").fill("Ana")
    await page.getByLabel("Password", { exact: true }).fill("Ana's own password")
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, "Ana")
    return page
  }
  const [computer, phone] = await Promise.all([enter("computer"), enter("phone")])
  await phone.getByRole("link", { name: "Chats", exact: true }).click()

  await client.say(fenir.chat, "say The kettle is on")
  await client.answered(fenir.chat)
  await Promise.all([expect(marked(computer).first()).toBeVisible(), expect(marked(phone)).toBeVisible()])
  await marked(phone).click()
  await expect(answers(phone)).toContainText("The kettle is on")
  await expect(marked(computer)).toHaveCount(0)

  // The computer is without a connection while she reads the next one on the phone.
  await phone.getByRole("link", { name: "Back to the chats" }).click()
  await client.say(fenir.chat, "say The toast is done")
  await client.answered(fenir.chat)
  await expect(marked(computer).first()).toBeVisible()
  await computer.context().setOffline(true)
  await marked(phone).click()
  await expect(answers(phone)).toHaveCount(2)
  await expect.poll(async () => { const { chat } = await client.ok("GET", `/v1/chats/${fenir.chat}`); return chat.read === chat.answered }).toBe(true)
  await expect(marked(computer).first()).toBeVisible()
  await computer.context().setOffline(false)
  await expect(marked(computer)).toHaveCount(0, { timeout: 20_000 })
  assert.equal(p.asked.length, 2)
})
