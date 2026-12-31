// What a chat shows of a task it had done, and the task itself, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { button, expect, problem, recording, test, write } from "./app.ts"

test("what came of a task stands in the chat it came from, and leads to the task and what it was asked", { tag: "@task.run" }, async ({ page, open }) => {
  const server = await open("task", { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  const report = page.getByRole("article").filter({ has: page.getByRole("link", { name: "Open the task" }) })
  await expect(report).toHaveCount(1)
  await expect(report).toContainText("Compare boilers")
  await expect(report).toContainText("The first one is cheaper to run.")
  await report.getByRole("link", { name: "Open the task" }).click()
  await expect(page).toHaveURL(/\/chat\/chat-3$/)
  await expect(page.getByRole("article").filter({ hasText: "The task" }).first()).toContainText("The first one is cheaper to run.")
  expect(server.unknown).toEqual([])
})

test("a task whose answer was cut off says how it goes on, and offers nothing that the server refuses", { tag: "@task.steer" }, async ({ page, open }) => {
  // As it was recorded, but with an end that a stand-in for a model gives only when it is told to.
  const said = JSON.parse(JSON.stringify(recording("task")), (_, x) => (x?.from === "model" && x.chat === "chat-3" && x.state === "done" ? { ...x, state: "failed", problem: "The connection broke." } : x)) as ReturnType<typeof recording>
  await open(said, { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  // What was said in it can be there before what kind of chat it is.
  let go = () => {}
  const held = new Promise<void>((r) => (go = r))
  await page.route((u) => u.pathname === "/v1/chats/chat-3", async (r) => { await held; await r.fallback() })
  await page.getByRole("link", { name: "Open the task" }).first().click()
  try {
    await expect(page.getByText("There’s no answer.").last()).toBeVisible()
    await expect(button(page, "Ask again")).toHaveCount(0)
    await expect(page.getByText("Your message is saved.")).toHaveCount(0)
  } finally { go() }
  await expect(page.getByText("Write to it to go on.")).toHaveCount(1)
  await expect(button(page, "Ask again")).toHaveCount(0)
})

const beside = { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }, theTasks = (page: Page) => page.getByRole("button", { name: /^Tasks/ }), panel = (page: Page) => page.getByRole("complementary", { name: "Its tasks" })

test("a bot's tasks are two presses away from its chat, those that need the person first, and one goes on with the next message", { tag: "@task.find" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await expect(theTasks(page)).toHaveAccessibleName("Tasks 3 open, one needs you")
  await theTasks(page).click()
  await expect(panel(page).getByRole("link")).toContainText([/Find a plumber.*Needs you.*Which day suits you/, /Plan a week in Portugal.*Thinking/, /Sort the garage list.*Waits its turn/, /Go through the photos.*Done.*There are 40/, /Read the lease.*Failed/, /Compare boilers.*Done.*cheaper to run/])
  await panel(page).getByRole("link", { name: /Compare boilers/ }).click()
  await expect(page).toHaveURL(/\/chat\/chat-3$/)
  await expect(page.getByRole("status").filter({ hasText: "Done" })).toBeVisible()
  await expect(button(page, "Stop the task")).toHaveCount(0)
  await write(page, "And the second one?")
  await expect.poll(() => server.asked.filter((a) => a.includes("POST /v1/chats/chat-3/messages")).length).toBe(1)
  server.unknown.length = 0 // what it answers isn't recorded
})

test("a search looks at what is here at once, and then at everything that was said in them", { tag: "@task.find" }, async ({ page, open }) => {
  await open("tasks", beside)
  await theTasks(page).click()
  await page.getByRole("searchbox").fill("cheaper")
  await expect(panel(page).getByRole("link")).toContainText([/Compare boilers/])
  await page.getByRole("searchbox").fill("walnuts")
  await expect(panel(page).getByText("No task about “walnuts”.")).toBeVisible()
})

test("a person stops one, and the next begins", { tag: "@task.steer" }, async ({ page, open }) => {
  await open("tasks", { ...beside, path: "/chat/chat-7" })
  await button(page, "Stop the task").click()
  await expect(page.getByText("It goes on only if you write to it.")).toBeVisible()
  await expect(button(page, "Stop the task")).toHaveCount(0)
  await page.getByRole("link", { name: "Back to the chat it belongs to" }).click()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
})

test("one that has used up its tokens says so, and gets more at a press", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "limit" } : x)) as ReturnType<typeof recording>
  let most: unknown
  await open(said, { ...beside, path: "/chat/chat-5" })
  await page.route("**/v1/tasks/chat-5", (r) => { most = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await expect(page.getByText("It has used the 2 million tokens that it may use.")).toBeVisible()
  await button(page, "Allow 2 million more").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(most).toEqual({ most: 4_000_000 })
})

test("a person starts one themselves, and asking again after no answer can't start a second", { tag: "@task.start" }, async ({ page, open }) => {
  await open("tasks", beside)
  const asked: { id: string; from: string; goal: string }[] = []
  await page.route("**/v1/tasks", (r) => { if (r.request().method() !== "POST") return r.fallback(); asked.push(r.request().postDataJSON()); return asked.length === 1 ? r.abort() : r.fulfill({ status: 409, json: { error: "Choose a model first." } }) })
  await theTasks(page).click()
  await button(page, "New task").click()
  await page.getByLabel("What Fenir should do").fill("Find a week in Portugal")
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("There’s no connection to Fenir.")
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("Choose a model first.")
  expect(asked[1]).toEqual(asked[0])
  expect(asked[0]).toMatchObject({ from: "chat-2", goal: "Find a week in Portugal" })
  await expect(page.getByLabel("What Fenir should do")).toHaveValue("Find a week in Portugal")
})

test("what was loaded of them is there without a connection", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Compare boilers/ })).toBeVisible()
  await page.waitForTimeout(1500) // it is saved at most once a second
  await page.route("**/v1/**", (r) => r.abort())
  await page.goto(server.url + "/chat/chat-2")
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Compare boilers/ })).toBeVisible()
})
