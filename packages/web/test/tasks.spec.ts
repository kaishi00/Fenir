// What a chat shows of a task it had done, and the task itself, against what a real server was recorded saying.
import { button, expect, recording, test } from "./app.ts"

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

test("a finished task is saved as a workflow with one press, which asks its bot in the task", { tag: "@skill.save" }, async ({ page, open }) => {
  const server = await open("task", { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  await button(page, "Save as workflow: Compare boilers").click()
  await expect(page).toHaveURL(/\/chat\/chat-3$/)
  await expect(page.getByRole("log").or(page.getByRole("main")).first()).toContainText("/learn")
  await expect(page.getByRole("article").last()).toContainText("/learn") // the stand-in says what it was asked
  expect(server.unknown).toEqual([])
})

test("a task whose answer was cut off says how it goes on, and offers nothing that the server refuses", { tag: "@task.steer" }, async ({ page, open }) => {
  // As it was recorded, but with an end that a stand-in for a model gives only when it is told to.
  const said = JSON.parse(JSON.stringify(recording("task")), (_, x) => (x?.from === "model" && x.chat === "chat-3" && x.state === "done" ? { ...x, state: "failed", problem: "The connection broke." } : x)) as ReturnType<typeof recording>
  await open(said, { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-3" })
  await expect(page.getByText("There’s no answer.").last()).toBeVisible()
  await expect(page.getByText("Write to it to go on.")).toHaveCount(1)
  await expect(button(page, "Ask again")).toHaveCount(0)
})
