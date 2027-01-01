// Tasks for one thing, as one line in the list of a bot's tasks, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { button, expect, recording, test } from "./app.ts"

const beside = { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }, panel = (page: Page) => page.getByRole("complementary", { name: "Its tasks" }), line = (page: Page) => panel(page).getByRole("button", { name: /^Plan everything for Mum/ })
const names: Record<string, string> = { "chat-5": "Find a room", "chat-6": "Ask who comes", "chat-7": "Choose the food", "chat-8": "Write the invitation" }
/** Four of them for one thing: one waits for the person, one is done, one works, and the last waits for the food. */
const party = () => JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (names[x?.id] && x.task ? { ...x, title: names[x.id], task: { ...x.task, group: "group-1", topic: "Plan everything for Mum’s 60th: the room, who comes, the food and the invitation", ...(x.id === "chat-8" ? { state: "waiting", why: "others", waits: ["chat-7"], ended: null } : {}) } } : x)) as ReturnType<typeof recording>
const told = [
  { id: "said-2", kind: "answer", from: "chat-6", to: "chat-7", text: "Eleven, and two of them don’t eat meat.", created: 1767604440000 },
  { id: "said-1", kind: "question", from: "chat-7", to: "chat-6", text: "How many come?", created: 1767604380000 },
]
async function group(page: Page, open: (r: ReturnType<typeof recording>, o: typeof beside) => Promise<unknown>) {
  const asked: { to: string; body: unknown }[] = []
  await page.route(/\/v1\/groups\/group-1(\?|$)/, (r) => { const body = r.request().method() === "PATCH" ? r.request().postDataJSON() : undefined; if (body) asked.push({ to: "limit", body }); return r.fulfill({ json: { group: { id: "group-1", from: "chat-2", tasks: Object.keys(names), most: body ? body.most : 4_000_000, used: 812_000 }, told, next: null } }) })
  await open(party(), beside)
  await page.getByRole("button", { name: /^Tasks/ }).click()
  return asked
}

test("tasks for one thing are one line, which says what it is about and how far it is, and opens to each of them", { tag: "@task.together" }, async ({ page, open }) => {
  await group(page, open)
  await expect(line(page)).toHaveAccessibleName(/Needs you.*1 of 4 done/)
  await expect(panel(page).getByRole("link")).toContainText([/Read the lease/, /Compare boilers/])
  await line(page).click()
  await expect(panel(page).getByRole("link")).toContainText([/Find a room.*Needs you/, /Ask who comes.*Done/, /Choose the food/, /Write the invitation.*Waits for other tasks/, /Read the lease/, /Compare boilers/])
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
  await group(page, open)
  const pressed: string[] = []
  await page.route(/\/v1\/tasks\/chat-\d\/(begin|without)$/, (r) => { pressed.push(new URL(r.request().url()).pathname); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await line(page).click()
  await button(page, "Begin now: “Write the invitation”").click()
  await expect(panel(page).getByRole("alert").filter({ hasText: "Not now." })).toBeVisible()
  await button(page, "Go on without it: “Find a room”").click()
  await expect.poll(() => pressed).toEqual(["/v1/tasks/chat-8/begin", "/v1/tasks/chat-5/without"])
})

test("one message goes to some of them or all, and asking again after no answer sends it once", { tag: "@task.send-together" }, async ({ page, open }) => {
  await group(page, open)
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
  await expect(panel(page).getByRole("status").filter({ hasText: "Sent to “Choose the food” and “Write the invitation”." })).toBeVisible()
  expect(sent[1]).toEqual(sent[0])
  expect(sent[0]!.to.map((t) => t.task)).toEqual(["chat-7", "chat-8"])
})
