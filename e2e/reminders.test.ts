// A reminder with the real server and real browsers: set on one device, there on all after the server was off, put off and done on another.
import { test, type TestContext } from "node:test"
import { expect, house, type Page } from "./house.ts"

const came = (page: Page) => page.getByRole("article", { name: "Reminder: Call the plumber" }), button = (page: Page, name: string | RegExp) => page.getByRole("button", { name })

test("one that is set on the computer comes on the phone too, once, after the server was off", { tags: ["remind.on-time", "remind.change", "remind.zone"] }, async (t: TestContext) => {
  const h = await house(t), ana = await h.owner("Ana")
  await h.join(ana, "Ben")
  const [computer, phone, bens] = await Promise.all([h.enter("Ana"), h.enter("Ana", "phone"), h.enter("Ben")])
  await computer.getByRole("link", { name: "Add one" }).click()
  await button(computer, "Add a reminder").click()
  await computer.getByLabel("What to remind you of").fill("Call the plumber")
  await computer.getByLabel("When").fill("2099-01-08T15:00")
  await button(computer, "Set it").click()
  await expect(computer.getByText("Set: Call the plumber")).toBeVisible()
  await expect(phone.locator(".soon:visible")).toContainText("Call the plumber")

  // It was due ten minutes ago, while the server was off.
  await h.inside((server) => { const person = server.db.prepare("SELECT id FROM people WHERE name = 'Ana'").get()!.id as string, a = server.access(person, server.personalSpace(person)); server.space(a).prepare("UPDATE schedules SET next = ?").run(Date.now() - 600_000) })
  await Promise.all([computer, phone].map(async (page) => {
    await page.goto(`${h.base}/chat/${(await ana.ok("GET", "/v1/bots")).bots[0].chat}`)
    await expect(came(page)).toHaveCount(1)
    await expect(came(page)).toContainText("but Fenir was off")
  }))
  await button(phone, "In an hour").click()
  await expect(came(phone)).toContainText(/It comes again to(day|morrow) at/)
  await computer.goto(`${h.base}/coming-up`)
  await expect(computer.getByText("Call the plumber")).toBeVisible()
  await computer.goBack()
  await came(computer).getByRole("button", { name: "Done" }).click()
  await expect(came(phone)).toContainText("Done")
  await expect(came(phone).getByRole("button")).toHaveCount(0)
  await computer.goto(`${h.base}/coming-up`)
  await expect(computer.getByText("Nothing is coming up.")).toBeVisible()
  await bens.reload()
  await expect(bens.locator(".soon:visible")).toContainText("Nothing yet")
  await expect(bens.getByText("Call the plumber")).toHaveCount(0)
})
