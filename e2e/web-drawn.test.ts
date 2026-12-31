import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import * as drawn from "../packages/web/test/drawn.ts"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

test("what a model draws is there on two devices, by the server's own rules for a page, and still without a connection", { tags: ["chat.drawn"] }, async (t) => {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  const computer = await h.enter("Ana", "computer"), phone = await h.enter("Ana", "phone"), problems: string[] = []
  for (const page of [computer, phone]) page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()) })
  await phone.waitForFunction(() => navigator.serviceWorker.controller !== null)
  for (const page of [computer, phone]) await page.goto(`${h.base}/chat/${bot.chat}`)
  await write(computer, `say ${drawn.all}`)
  const all = async (page: typeof phone) => {
    const a = answers(page).last()
    await expect(a.locator(".katex-display")).toHaveCount(1)
    await expect.poll(() => a.locator(".diagram-open img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
    await expect(a.getByRole("slider", { name: /^Rain this week/ })).toBeVisible()
    await expect(a.getByRole("columnheader", { name: "Price" }).getByRole("button")).toBeVisible()
    await expect(a.locator('[data-is="keyword"]').first()).toHaveText("export")
    await expect(a.getByRole("region", { name: "Changes in src/water.ts" })).toBeVisible()
  }
  await all(computer)
  await all(phone)
  expect(problems).toEqual([])
  // What draws them came with the first answer that needed it, and stays on the phone.
  await phone.waitForTimeout(1500) // it saves once a second
  await h.kill()
  await phone.reload()
  await all(phone)
})
