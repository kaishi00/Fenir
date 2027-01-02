import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { answers, expect, house, write, type Page } from "./house.ts"
import { provider } from "./provider.ts"

test("Ana steers, interrupts and queues on her computer, her phone shows the same and sends what waited", { tags: ["chat.steer", "chat.interrupt", "chat.queue"] }, async (t) => {
  const p = await provider({ slowMs: 150 }), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  const computer = await h.enter("Ana", "computer"), phone = await h.enter("Ana", "phone")
  for (const page of [computer, phone]) await page.goto(`${h.base}/chat/${bot.chat}`)
  const other = async (page: Page, text: string, how: string) => {
    await page.getByLabel("Message", { exact: true }).fill(text)
    await page.getByRole("button", { name: "Other ways to send this" }).click()
    await page.getByRole("menuitem", { name: how }).click()
  }
  const waits = (page: Page) => page.getByRole("list", { name: "Messages that wait" }).getByRole("listitem"), story = `slow ${"One word after the other, on and on. ".repeat(20)}`

  // Steer: while the bot is at a step, and in the request right after it.
  p.callMs = 1500
  await write(computer, 'use search_memory {"words":"Boston"}')
  await expect(computer.getByRole("button", { name: "Stop" })).toBeVisible()
  await write(computer, "say Never mind Boston")
  for (const page of [computer, phone]) await expect(answers(page).last()).toContainText("Never mind Boston")
  assert.equal(p.asked.length, 2)
  assert.deepEqual(p.asked[1]!.body.messages.slice(-3).map((m: { role: string }) => m.role), ["assistant", "tool", "user"])
  await expect(answers(phone)).toHaveCount(2) // what it did before stays

  // Interrupt: the old answer stops on both, and what waited goes after the new one.
  await write(computer, story)
  await expect(answers(phone).last()).toContainText("One word")
  await other(computer, "say When you are done", "Queue")
  await expect(waits(phone)).toContainText("say When you are done")
  await other(phone, "say This first", "Interrupt")
  for (const page of [computer, phone]) {
    await expect(answers(page)).toHaveCount(5)
    await expect(answers(page).nth(2)).toContainText("Stopped. What was written stays.")
    await expect(answers(page).nth(3)).toContainText("This first")
    await expect(answers(page).nth(4)).toContainText("When you are done")
    await expect(waits(page)).toHaveCount(0)
  }

  // The server goes away while one waits. The answer goes on by itself. The one that waits is still there, and goes only when she sends it.
  await write(computer, story)
  await expect(answers(phone).last()).toContainText("One word")
  await other(computer, "say Still here", "Queue")
  await expect(waits(phone)).toContainText("say Still here")
  const before = p.asked.length
  await h.kill()
  await h.start()
  const send = phone.getByRole("button", { name: "Send “say Still here”" })
  await expect(send).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => p.asked.length).toBe(before + 1)
  await expect(answers(phone).last()).toContainText("One word")
  await send.click()
  for (const page of [computer, phone]) await expect(answers(page).last()).toContainText("Still here", { timeout: 60_000 })
  assert.equal(p.asked.length, before + 2)
})

test("a file goes along with what waits: Ana steers with one that is slow, and takes a queued one back with its file", { tags: ["chat.steer", "chat.interrupt", "chat.queue", "file.read"] }, async (t) => {
  const p = await provider({ slowMs: 150 }), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  const page = await h.enter("Ana"), list = page.getByRole("list", { name: "Messages that wait" }), chat = page.getByRole("region", { name: "Chat" }), story = `slow ${"One word after the other, on and on. ".repeat(8)}`
  let slow = Promise.withResolvers<void>()
  await page.context().route("**/bytes?at=*", async (r) => { await slow.promise; await r.continue().catch(() => {}) })
  await page.goto(`${h.base}/chat/${bot.chat}`)
  const add = (name: string, text: string) => page.locator("input[type=file]").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) }), begins = async (n: number) => { await write(page, story); await expect(answers(page)).toHaveCount(n); await expect(answers(page).last()).toContainText("One word") }

  // Steer: the answer goes on while the file is on its way, and what the file says is read with the message.
  await begins(1)
  await add("milk.txt", "Two liters of milk")
  await write(page, "say With the file")
  await expect(list).toContainText("milk.txt")
  await expect(chat.getByText("say With the file")).toHaveCount(0)
  slow.resolve()
  await expect(answers(page).last()).toContainText("With the file", { timeout: 20_000 })
  await expect(list).toHaveCount(0)
  assert.match(JSON.stringify(p.asked.at(-1)!.body.messages), /Two liters of milk/)

  // Queue: taken back, it is in the message box with its file, and goes from there. As an interrupt it stops the answer before the file is there.
  await begins(3)
  await add("eggs.txt", "Six eggs")
  await expect(page.getByRole("list", { name: "Files that go with it" })).not.toContainText("Sending")
  await page.getByLabel("Message", { exact: true }).fill("say With the eggs")
  await page.getByRole("button", { name: "Other ways to send this" }).click()
  await page.getByRole("menuitem", { name: "Queue" }).click()
  await expect(page.getByRole("button", { name: "Change “say With the eggs”" })).toBeVisible()
  await page.getByRole("button", { name: "Change “say With the eggs”" }).click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  await expect(page.getByRole("list", { name: "Files that go with it" })).toContainText("eggs.txt")
  slow = Promise.withResolvers()
  await page.locator("input[type=file]").setInputFiles({ name: "bread.txt", mimeType: "text/plain", buffer: Buffer.from("One loaf") })
  await page.getByRole("button", { name: "Other ways to send this" }).click()
  await page.getByRole("menuitem", { name: "Interrupt" }).click()
  await expect(answers(page).last()).toContainText("Stopped. What was written stays.")
  const asked = p.asked.length
  await expect(chat.getByText("Fenir answers once the file is there.")).toBeVisible()
  slow.resolve()
  await expect(answers(page).last()).toContainText("With the eggs", { timeout: 20_000 })
  assert.equal(p.asked.length, asked + 1)
  assert.match(JSON.stringify(p.asked.at(-1)!.body.messages), /Six eggs[^]*One loaf/)
})
