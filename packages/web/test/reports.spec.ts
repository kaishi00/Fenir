// The tasks of a chat in it: a line each that says how it is, what it said stays in the task, and nothing that one reads moves.
import { button, expect, test } from "./app.ts"
import { answer, came, last, said } from "./reports.ts"

const during = { during: "a" }, both = { a: "done", b: "done" }, whole = last.join("\n\n")
const chat = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-1" }

test("a task is its name with how it is beside it, above what the bot says, and its report stays in it", { tag: ["@task.run", "@task.together"] }, async ({ page, open }) => {
  const server = await open("bots", chat), lines = page.locator(".its-tasks .of-task"), words = page.getByText("Shall I write to them?", { exact: true })
  server.tell(answer("", { a: "done", b: "running", c: "queued", }))
  await expect(lines).toHaveText([/^Compare the meters·Completed/, /^Ask the landlord·Running$/, /^Part c·Queued$/])
  server.tell(answer("", { a: "waiting others", b: "waiting person", c: "waiting approval" }))
  await expect(lines).toHaveText(["Compare the meters·Waiting for other tasks", "Ask the landlord·Needs you", "Part c·Needs approval"])
  server.tell(answer("", { a: "failed", b: "stopped", c: "partly" }))
  await expect(lines).toHaveText(["Compare the meters·Failed", "Ask the landlord·Stopped", "Part c·Partly completed"])
  // One that never began says why, until it can.
  server.tell(came("b", 200, during, { state: "failed", why: "before" }, "It needed “Compare the meters”, which is partly done.")); server.tell(answer("", { a: "partly", b: "failed before" }))
  await expect(lines).toHaveText(["Compare the meters·Partly completed", "Ask the landlord·Blocked"])
  await expect(page.getByText("It needed “Compare the meters”, which is partly done.")).toBeVisible()
  server.tell(answer("", { a: "done", b: "failed before can" }))
  await expect(lines).toHaveText(["Compare the meters·Completed", "Ask the landlord·Ready to start"])
  await expect(page.getByText("which is partly done.")).toHaveCount(0)
  server.tell(came("a", 300, during)); server.tell(came("b", 350, during)); server.tell(answer(whole, both)); server.tell(answer(whole, both, "done"))
  await expect(words).toBeVisible()
  await expect(lines).toHaveText([/^Compare the meters·Completed$/, /^Ask the landlord·Completed$/])
  for (const name of ["Compare the meters", "Ask the landlord"]) await expect(page.locator(".flow").getByRole("link", { name })).toHaveCount(1)
  await expect(page.getByText("He wants a photo of it afterwards.")).toHaveCount(0)
  await expect(page.getByText("Three meters compared")).toHaveCount(0)
  expect((await lines.last().boundingBox())!.y).toBeLessThan((await words.boundingBox())!.y)
  await expect(page.getByRole("link", { name: "Ask the landlord" })).toHaveAttribute("href", "/chat/task-b")
})

test("one whose answer isn't in the chat says too that it can begin", { tag: "@task.order" }, async ({ page, open }) => {
  const server = await open("bots", chat)
  server.tell(came("z", 300, {}, { state: "failed", why: "before", can: true }, "It needed “Compare the meters”."))
  await expect(page.locator(".came-of .of-task")).toHaveText(["Part z·Ready to start"])
})

test("the words that one reads stay where they are when a task ends or asks something", { tag: "@task.run" }, async ({ page, open }) => {
  const server = await open("bots", chat), words = page.getByText("Both are done, and it can go ahead.")
  server.tell(answer(whole, { a: "running", b: "running" }))
  await expect(page.getByText("Shall I write to them?")).toBeVisible()
  await page.waitForTimeout(1500)
  // Each picture is looked at, so that one that goes there and back is seen too.
  await words.evaluate((e) => { const w = window as never as { ys: number[] }; w.ys = []; const look = () => { w.ys.push(e.getBoundingClientRect().top); requestAnimationFrame(look) }; look() })
  server.tell(came("a", 300, during)); server.tell(answer(whole, { a: "done", b: "running" }))
  server.tell(came("b", 350, during, { state: "waiting", why: "person" }, "Which day suits you?")); server.tell(answer(whole, { a: "done", b: "waiting person" }))
  await expect(page.locator(".its-tasks")).toContainText("Which day suits you?")
  await page.waitForTimeout(600)
  const ys = await page.evaluate(() => (window as never as { ys: number[] }).ys)
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(2)
})

test("many tasks are one line that opens to all of them, and one that needs the person shows at once", { tag: "@task.together" }, async ({ page, open }) => {
  const server = await open("bots", chat), many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i + 1}`, i < 8 ? "done" : "running"])), lines = page.locator(".its-tasks .of-task")
  server.tell(answer("They are on it.", many, "done"))
  const all = page.getByRole("button", { name: /^12 tasks/ })
  await expect(all).toHaveText("12 tasks·8 completed, 4 running")
  await expect(lines).toHaveCount(1)
  server.tell(came("9", 300, {}, { state: "waiting", why: "person" }, "Which day suits you?")); server.tell(answer("They are on it.", { ...many, 9: "waiting person" }, "done"))
  await expect(all).toHaveText("12 tasks·1 needs you, 8 completed, 3 running")
  await expect(lines).toHaveText([/^12 tasks/, "Part 9·Needs you"])
  await expect(page.getByText("Which day suits you?")).toBeVisible()
  await all.press("Enter")
  await expect(all).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator(".its-tasks .of-task a")).toHaveCount(12)
})

test("one that ended without its bot, or needs the person after more was said, is at the end, once", { tag: "@task.run" }, async ({ page, open }) => {
  const server = await open("bots", chat), line = (name: string) => page.locator(".flow .of-task").filter({ hasText: name })
  server.tell(answer("I have started them.", { a: "waiting person" }, "done")); server.tell(said("p", "And the cellar?", 100_000))
  server.tell(came("a", 110_000, {}, { state: "waiting", why: "person" }, "Which floor is it?")); server.tell(came("own", 120_000, {}, { title: "My own" }))
  await expect(page.getByText("Which floor is it?")).toBeVisible()
  const below = (await page.getByText("And the cellar?").boundingBox())!.y
  for (const name of ["Compare the meters", "My own"]) expect((await line(name).last().boundingBox())!.y).toBeGreaterThan(below)
  // Once it has gone on and its bot says what came of it, that question is over.
  server.tell(came("a", 130_000, {}, { then: true })); server.tell(answer("I have started them.", { a: "done" }, "done"))
  await expect(page.getByText("Which floor is it?")).toHaveCount(0)
  await expect(line("Compare the meters")).toHaveCount(1)
  await button(page, "More for “My own”").click()
  await expect(page.getByRole("menuitem", { name: "Save as workflow" })).toBeVisible()
})

test("what a scheduled task tells in a chat is there to read, since no bot says it", { tag: "@schedule.run" }, async ({ page, open }) => {
  const server = await open("bots", chat)
  server.tell(came("run", 300_000, {}, { title: "Morning report", result: true }, "**Rain until noon**\n\nTake the early train."))
  await expect(page.locator(".flow .of-task").filter({ hasText: "Morning report" })).toContainText("Completed")
  for (const words of ["Rain until noon", "Take the early train."]) await expect(page.getByText(words, { exact: true })).toBeVisible()
})

test("a chat is read only once the answer has ended, also if a task’s question was seen before that", { tag: "@task.run" }, async ({ page, open }) => {
  const server = await open("bots", chat), read: string[] = []
  page.on("request", (r) => { if (r.url().endsWith("/v1/chats/chat-1/read")) read.push(r.postDataJSON().message) })
  const known = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string }[])).find((c) => c.id === "chat-1")!, news = (n: number, doing: string) => server.tell({ kind: "chat", chat: { ...known, n, doing, answered: 1767604500300 } } as never)
  server.tell(answer(whole, { a: "waiting person" })); server.tell(came("a", 300, during, { state: "waiting", why: "person" }, "Which floor is it?")); news(9000, "writing")
  await expect(page.getByText("Which floor is it?")).toBeVisible()
  await page.waitForTimeout(500)
  expect(read).not.toContain("came-a-300")
  server.tell(answer(whole, { a: "waiting person" }, "done")); news(9001, "nothing")
  await expect.poll(() => read.at(-1)).toBe("came-a-300")
})
