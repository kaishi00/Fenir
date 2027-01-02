// Tasks for one thing, as one line in the list of a bot's tasks, against what a real server was recorded saying.
import { button, expect, test } from "./app.ts"
import { line, panel, party } from "./party.ts"

test("tasks for one thing are one line, which says what it is about and how far it is, and opens to each of them", { tag: "@task.together" }, async ({ page, open }) => {
  await party(page, open)
  await expect(line(page)).toHaveAccessibleName(/Needs you.*1 of 4 done/)
  await expect(panel(page).getByRole("link")).toContainText([/Read the lease/, /Compare boilers/])
  await line(page).click()
  await expect(panel(page).getByRole("link")).toContainText([/Find a room.*Needs you/, /Ask who comes.*Completed/, /Choose the food/, /Write the invitation.*Waiting for other tasks/, /Read the lease/, /Compare boilers/])
  await expect(panel(page)).toContainText("Waits for “Choose the food”")
  await expect(panel(page)).toContainText("812,000 tokens used")
  await button(page, "What they told each other").click()
  await expect(panel(page).getByRole("listitem").filter({ hasText: /^“Ask who comes” answered “Choose the food”/ })).toContainText("Eleven, and two of them don’t eat meat.")
  // However long it gets, only the panel scrolls.
  expect(await page.evaluate(() => [...document.querySelectorAll(".app, .side")].map((e) => e.scrollTop))).toEqual([0, 0])
  // In a search each stands by itself.
  await panel(page).getByRole("searchbox").fill("invitation")
  await expect(panel(page).getByRole("link", { name: /Write the invitation/ })).toBeVisible()
  await expect(line(page)).toHaveCount(0)
})

test("the rest goes on without one that waits, with one press", { tag: "@task.wait" }, async ({ page, open }) => {
  await party(page, open)
  const pressed: string[] = []
  await page.route(/\/v1\/tasks\/chat-\d\/(begin|without)$/, (r) => { pressed.push(new URL(r.request().url()).pathname); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await line(page).click()
  await button(page, "Begin now: “Write the invitation”").click()
  await expect(panel(page).getByRole("alert").filter({ hasText: "Not now." })).toBeVisible()
  await button(page, "Go on without it: “Find a room”").click()
  await expect.poll(() => pressed).toEqual(["/v1/tasks/chat-8/begin", "/v1/tasks/chat-5/without"])
})

for (const can of [false, true]) test(`one that is blocked says ${can ? "that it can begin now" : "what it needs"}, and begins with one press`, { tag: "@task.order" }, async ({ page, open }) => {
  await party(page, open, { state: "failed", why: "before", ended: 1767604500000, waits: [], needs: can ? [] : ["chat-7"], ...(can ? { can } : {}) })
  await page.route(/\/v1\/tasks\/chat-8\/begin$/, (r) => r.fulfill({ status: 409, json: { error: "Not now." } }))
  await line(page).click()
  await expect(panel(page).getByRole("link", { name: /Write the invitation/ })).toContainText(can ? "Ready to start" : "Blocked")
  await expect(panel(page).getByText("Needs “Choose the food”")).toHaveCount(can ? 0 : 1)
  await button(page, "Begin now: “Write the invitation”").click()
  await expect(panel(page).getByRole("alert").filter({ hasText: "Not now." })).toBeVisible()
  await panel(page).getByRole("link", { name: /Write the invitation/ }).click()
  await expect(page.locator(".task-line")).toContainText(can ? "What it needed is done now, so it can begin." : "It can’t begin yet, because “Choose the food” isn’t done.")
  await expect(page.locator(".task-line").getByRole("button", { name: "Begin now" })).toBeVisible()
})

test("one message goes to some of them or all, and asking again after no answer sends it once", { tag: "@task.send-together" }, async ({ page, open }) => {
  await party(page, open)
  const sent: { text: string; to: { task: string; id: string }[] }[] = []
  await page.route("**/v1/groups/group-1/messages", (r) => { sent.push(r.request().postDataJSON()); return sent.length === 1 ? r.abort() : r.fulfill({ json: { messages: [], waiting: [] } }) })
  await line(page).click()
  await button(page, "Write to several").click()
  const form = panel(page).locator("form").filter({ hasText: "Who gets it" })
  await expect(form.getByRole("checkbox", { checked: true })).toHaveCount(3) // one is done already
  await form.getByRole("checkbox", { name: "Find a room" }).uncheck()
  await form.getByRole("textbox").fill("It’s on the 14th now.")
  await button(page, "Send").last().click()
  await expect(form.getByRole("alert")).not.toBeEmpty()
  await button(page, "Send").last().click()
  await expect(panel(page).getByRole("status").filter({ hasText: "Sent to these: Choose the food and Write the invitation." })).toBeVisible()
  expect(sent[1]).toEqual(sent[0])
  expect(sent[0]!.to.map((t) => t.task)).toEqual(["chat-7", "chat-8"])
})
