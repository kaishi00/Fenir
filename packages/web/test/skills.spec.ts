// The person's skills, on their page and in a chat, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { answers, box, button, chat, chooseReport, expect, test } from "./app.ts"

const known = { signedIn: true, after: "POST /v1/chats/chat-3/messages #4" }
const list = (page: Page) => page.getByRole("list", { name: "Your skills" }).getByRole("link")
const names = async (page: Page) => (await list(page).locator("b").allTextContents())

test("the list is there from the saved copy, can be searched, and says how each is used", { tag: "@skill.library" }, async ({ page, open }) => {
  const server = await open("skills", { ...known, path: "/skills" })
  await expect(list(page)).toHaveCount(3)
  expect((await names(page))[0]).toBe("trip-plan") // it is pinned
  await expect(list(page).first()).toContainText("For Fenir. Used once")
  await page.getByLabel("Search your skills").fill("numbers")
  await expect(list(page)).toHaveCount(1)
  await expect(list(page)).toContainText("weekly-report")
  await page.getByLabel("Search your skills").fill("")
  await page.getByRole("button", { name: /order$/ }).click()
  await page.getByRole("menuitemradio", { name: "Not used for longest first" }).click()
  await expect.poll(() => names(page)).toEqual(["trip-plan", "weekly-report", "meal-plan"])
  server.down = true
  await page.getByRole("link", { name: "Home" }).click()
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Skills" }).click()
  await expect(list(page)).toHaveCount(3)
})

test("one that is written is saved once, also if its answer was lost, and stays on the device until then", { tag: "@skill.library" }, async ({ page, open }) => {
  const server = await open("skills", { signedIn: true, path: "/skills" })
  await expect(page.getByRole("heading", { name: "No skills yet" })).toBeVisible()
  await page.getByRole("link", { name: "Write one" }).click()
  await expect(page.getByRole("switch", { name: "Fenir" })).toBeChecked()
  await button(page, "Save").click()
  await expect(page.getByRole("alert").filter({ hasText: "Give it a name" })).toBeVisible()
  await expect(page.getByLabel("Name")).toBeFocused()
  await page.getByLabel("Name").fill("Trip plan")
  await expect(page.getByText("It will be called trip-plan.")).toBeVisible()
  await page.getByLabel("What it does, and when to use it").fill("Plans a trip day by day. Use it when we want to go somewhere.")
  await page.getByLabel("How it’s done").fill("1. Ask for the days and who comes along.\n2. End with a table, one row a day.")
  await page.reload()
  await expect(page.getByLabel("How it’s done")).toHaveValue(/one row a day/)
  server.lost.push("POST /v1/skills")
  await button(page, "Save").click()
  await expect(page.getByText("never saved twice")).toBeVisible()
  server.lost.length = 0
  await button(page, "Save").click()
  await expect(page.getByRole("heading", { name: "trip-plan" })).toBeVisible()
  await page.getByRole("link", { name: "Back to the skills" }).click()
  await expect(list(page)).toHaveCount(1)
  await page.getByRole("link", { name: "Write one" }).click()
  await expect(page.getByLabel("Name")).toHaveValue("")
})

test("what someone made is looked at first, and says what won’t work here", { tag: "@skill.library" }, async ({ page, open }) => {
  await open("skills", { signedIn: true, after: "POST /v1/skills", path: "/skills/import" })
  await chooseReport(page)
  await expect(page.getByRole("heading", { name: "weekly-report" })).toBeVisible()
  await expect(page.getByText("running programs doesn’t")).toBeVisible()
  await expect(page.getByText("scripts/sum.py")).toBeVisible()
  await button(page, "Import").click()
  await expect(page.getByText(/^Imported\. Never used/)).toBeVisible()
  await page.getByRole("switch", { name: "Kiki" }).click()
  await expect(page.getByRole("switch", { name: "Kiki" })).toBeChecked()
})

test("a switch shows at once, and goes back if the server can’t be reached", { tag: "@skill.library" }, async ({ page, open }) => {
  const server = await open("skills", { ...known, path: "/skills/skill-2" })
  const uses = page.getByRole("switch", { name: "In use" })
  await expect(uses).toBeChecked()
  server.slowMs = 400
  server.lost.push("PATCH /v1/skills/skill-2")
  await uses.click()
  await expect(uses).not.toBeChecked()
  await expect(uses).toBeChecked()
  await expect(page.getByRole("alert").filter({ hasText: "Nothing was changed" })).toBeVisible()
  server.unknown.length = 0 // the recording never turned one off
})

test("an older version can be read, and a change keeps the rest", { tag: "@skill.library" }, async ({ page, open }) => {
  await open("skills", { signedIn: true, after: "PATCH /v1/skills/skill-1", path: "/skills/skill-1" })
  await button(page, "Edit").click()
  const how = page.getByLabel("How it’s done")
  await expect(how).toBeFocused()
  await how.fill("1. Ask for the days and who comes along.\n2. Look up the weather.\n3. End with a table, one row a day.")
  await button(page, "Save").click()
  await expect(button(page, "Edit")).toBeFocused()
  await expect(page.getByText("Look up the weather.")).toBeVisible()
  await button(page, "Older versions").click()
  await page.getByRole("button", { name: /by you$/ }).click()
  await expect(page.getByRole("region", { name: /^Version of/ })).not.toContainText("weather")
  await expect(button(page, "Go back to this one")).toBeVisible()
})

test("deleting asks first", { tag: "@skill.library" }, async ({ page, open }) => {
  await open("skills", { signedIn: true, after: "POST /v1/skill-cards/did-1", path: "/skills/skill-2" })
  await button(page, "Delete").click()
  await expect(button(page, "Delete it")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(button(page, "Delete")).toBeFocused()
  await button(page, "Delete").click()
  await button(page, "Delete it").click()
  await expect(list(page)).toHaveCount(2)
  expect(await names(page)).not.toContain("weekly-report")
})

test("“/” picks a skill for a message, by keyboard alone", { tag: "@skill.use" }, async ({ page, open }) => {
  const server = await open("skills", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-3" })
  await box(page).pressSequentially("say Which days, and who comes along? /tr")
  const options = page.getByRole("option")
  await expect(options).toHaveCount(1)
  await expect(options).toHaveAttribute("aria-selected", "true")
  await expect(box(page)).toHaveAttribute("aria-activedescendant", /skill-1$/)
  await page.keyboard.press("Enter")
  const picked = page.getByRole("list", { name: "Skills for this message" })
  await expect(picked).toContainText("trip-plan")
  await expect(box(page)).toHaveValue("say Which days, and who comes along? ")
  await page.reload() // it stays with what was written
  await expect(picked).toContainText("trip-plan")
  await box(page).fill("say Which days, and who comes along?")
  await button(page, "Send").click()
  await expect(picked).toHaveCount(0)
  await expect(chat(page)).toContainText("With trip-plan")
  expect(server.unknown).toEqual([])
})

test("on Home a picked skill stays with its bot when one turns to another", { tag: "@skill.use" }, async ({ page, open }) => {
  await open("skills", { signedIn: true, after: "POST /v1/chats", path: "/" })
  await box(page).pressSequentially("Which days? /tr")
  await page.getByRole("option").first().waitFor()
  await page.keyboard.press("Enter")
  const picked = page.getByRole("list", { name: "Skills for this message" }), turnTo = async (from: string, to: string) => { await page.getByRole("button", { name: new RegExp(from) }).last().click(); await page.getByRole("option", { name: to }).or(page.getByRole("menuitemradio", { name: to })).click() }
  await expect(picked).toContainText("trip-plan")
  await turnTo("Fenir", "Kiki")
  await expect(picked).toHaveCount(0)
  await turnTo("Kiki", "Fenir")
  await expect(picked).toContainText("trip-plan")
})

test("the list stays open when the bots only come after one began to type", { tag: "@skill.use" }, async ({ page, open }) => {
  const server = await open("skills", { signedIn: true, after: "POST /v1/chats", path: "/" })
  server.slowMs = 1000
  await page.reload()
  await box(page).pressSequentially("Which days? /tr")
  await expect(page.getByRole("option")).toContainText("trip-plan")
})

test("“/learn” is in the same list, at the start of a message", { tag: "@skill.save" }, async ({ page, open }) => {
  await open("skills", { ...known, path: "/chat/chat-3" })
  const options = page.getByRole("option")
  await box(page).fill("Look at /le")
  await expect(options.filter({ hasText: "/learn" })).toHaveCount(0)
  await box(page).fill("/le")
  await expect(options.first()).toContainText("/learn")
  await page.keyboard.press("Enter")
  await expect(box(page)).toHaveValue("/learn ")
  await expect(box(page)).toBeFocused()
  await expect(options).toHaveCount(0)
  await box(page).fill("/learn") // written out, it needs no picking, so Enter sends it
  await expect(page.getByRole("listbox", { name: "Skills" })).toHaveCount(0)
})

test("a “/” that no skill has is only text, and the button opens the list too", { tag: "@skill.use" }, async ({ page, open }) => {
  await open("skills", { ...known, path: "/chat/chat-3" })
  await box(page).pressSequentially("Look in /etc")
  await expect(page.getByRole("listbox", { name: "Skills" })).toHaveCount(0)
  await box(page).fill("")
  await button(page, "Skills").click()
  await expect(page.getByRole("option")).toHaveCount(4)
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("listbox", { name: "Skills" })).toHaveCount(0)
})

test("what a bot used and saved stands under its answer, and one press takes it back", { tag: "@skill.save" }, async ({ page, open }) => {
  const server = await open("skills", { ...known, path: "/chat/chat-3" })
  await expect(answers(page).nth(1)).toContainText("Saved as a skill: meal-plan")
  await expect(answers(page).nth(2)).toContainText("Used weekly-report")
  await button(page, "Undo: meal-plan").click()
  await expect(answers(page).nth(1)).toContainText("You took back saving meal-plan")
  expect(server.unknown).toEqual([])
})

test("what a bot suggests waits for a yes", { tag: "@skill.save" }, async ({ page, open }) => {
  const server = await open("skills", { signedIn: true, after: "POST /v1/skills/skill-3/undo", path: "/chat/chat-3" })
  const card = page.getByRole("group", { name: "Fenir’s skill" })
  await expect(card).toContainText("packing-list")
  await card.getByRole("button", { name: "Read what it says" }).click()
  await expect(card).toContainText("then the chargers")
  await card.getByRole("button", { name: "Save it" }).click()
  await expect(answers(page).last()).toContainText("Saved as a skill: packing-list")
  await expect(button(page, "Undo: packing-list")).toBeVisible()
  expect(server.unknown).toEqual([])
})
