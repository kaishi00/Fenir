// What a chat shows of a task it had done, and the task itself, against what a real server was recorded saying.
import { expect, test } from "./app.ts"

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
