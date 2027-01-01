// A scheduled task with the real server and real browsers: set on one device, done while nobody looked, read on another, and acted on only where the person wanted that.
import { parseModels } from "@fenir/protocol"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { expect, house, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name }), item = (page: Page, name: string) => page.locator(".inbox").getByRole("link", { name })

test("one that is set on the computer is done once and is in Inbox on the phone, until it is read on either", { tags: ["schedule.run", "schedule.act"] }, async (t: TestContext) => {
  const p = await provider(), h = await house(t), ana = await h.owner("Ana")
  t.after(() => p.close())
  await h.join(ana, "Ben")
  const [fenir] = (await ana.ok("GET", "/v1/bots")).bots
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  await ana.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await ana.ok("GET", "/v1/models")).models[0]!.ref })
  const [computer, phone, bens] = await Promise.all([h.enter("Ana"), h.enter("Ana", "phone"), h.enter("Ben")])
  await computer.goto(`${h.base}/coming-up`)
  for (const [name, act] of [["Weather", ""], ["Prices", "Tell me which is cheapest"]] as const) {
    await button(computer, "Add a scheduled task").click()
    await computer.getByLabel("Name").fill(name)
    await computer.getByLabel("What it should do").fill(`Look up: ${name}`)
    await computer.getByLabel("When").fill("2099-01-08T15:00")
    if (act) { await computer.getByLabel("Let Fenir act").check(); await computer.getByLabel("What Fenir should do with it").fill(act) }
    await button(computer, "Set it").click()
    await expect(computer.getByText(`Set: ${name}`)).toBeVisible()
  }
  await h.inside((server) => { const person = server.db.prepare("SELECT id FROM people WHERE name = 'Ana'").get()!.id as string, a = server.access(person, server.personalSpace(person)); server.space(a).prepare("UPDATE schedules SET next = ?").run(Date.now() - 1000) })

  await phone.goto(`${h.base}/inbox`)
  await expect(item(phone, "New: Weather")).toBeVisible()
  await expect(item(phone, "New: Prices")).toBeVisible()
  await computer.goto(`${h.base}/inbox`)
  await item(computer, "Weather").click()
  await expect(computer.locator("#message")).toBeVisible()
  await expect(item(phone, "New: Weather")).toHaveCount(0)
  await expect(item(phone, "Weather")).toBeVisible()
  // Only the one that was set so is acted on.
  await phone.goto(`${h.base}/chat/${fenir.chat}`)
  await expect(phone.getByText("You wanted Fenir to act on it: Tell me which is cheapest")).toHaveCount(1)
  await expect(phone.getByText("You wanted Fenir to act on it")).toHaveCount(1)
  await bens.goto(`${h.base}/inbox`)
  await expect(bens.getByText("Nothing yet.")).toBeVisible()
})
