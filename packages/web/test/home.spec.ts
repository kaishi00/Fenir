// Home: what waits for the person is answered there, and under it stands what goes on and what is new.
import type { Page } from "@playwright/test"
import { button, expect, recording, test } from "./app.ts"

const tasks = { signedIn: true, after: "POST /v1/tasks #6" }, section = (page: Page, name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) })

test("a task that waits for an answer is answered on Home, and then stands with what goes on", { tag: "@task.steer" }, async ({ page, open }) => {
  const server = await open("tasks", tasks), card = page.getByRole("article", { name: "Fenir needs you in “Find a plumber”" }), answer = page.getByLabel("Your answer to Fenir, for “Find a plumber”")
  await expect(page.getByRole("heading", { name: "Fenir needs you." })).toBeVisible()
  await expect(card).toContainText("Which day suits you?")
  await expect(section(page, "Going on").getByRole("link")).toContainText([/Sort the garage list.*Waits its turn/, /Plan a week in Portugal.*Thinking/])
  await expect(section(page, "New").getByRole("link")).toContainText([/New answer/])
  // What isn't sent yet stays, also when one looks elsewhere.
  await answer.fill("Tuesday")
  await page.getByRole("link", { name: "Files", exact: true }).click()
  await page.getByRole("link", { name: "Home", exact: true }).click()
  await expect(answer).toHaveValue("Tuesday")
  expect(server.asked.filter((a) => a.startsWith("POST /v1/chats/"))).toEqual([])
  server.slowMs = 500
  await answer.press("Enter")
  await expect(card).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Nothing needs you right now." })).toBeVisible()
  await expect(section(page, "Going on").getByRole("link", { name: /Find a plumber/ })).toBeVisible()
  await expect.poll(() => server.asked.filter((a) => /^POST \/v1\/chats\/[^/]+\/messages$/.test(a)).length).toBe(1)
  server.unknown.length = 0 // what it answers isn't recorded
})

test("a task without tokens gets more on Home", { tag: "@task.steer" }, async ({ page, open }) => {
  await open(JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "limit", most: 2e6, used: 2e6 } : x)) as ReturnType<typeof recording>, tasks)
  let asked: unknown
  await page.route("**/v1/tasks/*", (r) => { asked = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  const card = page.getByRole("article", { name: "Fenir needs you in “Find a plumber”" })
  await card.getByRole("button", { name: "Allow 2 million more" }).click()
  await expect(card.getByRole("alert")).toHaveText("Not now.")
  expect(asked).toEqual({ most: 4e6 })
})

test("what two bots ask first stands side by side in their colors, and only a press there is a yes", { tag: "@commands.ask" }, async ({ page, open }) => {
  const server = await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  await expect(page.getByRole("heading", { name: "Nothing needs you right now." })).toBeVisible()
  const chats = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string; kind: string }[])).filter((c) => c.kind === "bot-chat")
  for (const [i, c] of chats.entries()) {
    server.tell({ kind: "message", message: { id: `message-9${i}`, chat: c.id, n: 9100 + i, created: 1767604500000, text: "", from: "model", model: { account: "account-1", model: "stand-in" }, state: "writing", did: [{ kind: "approval", id: `approval-${i}`, of: "command", value: `git push origin fix-${i}`, title: `Sends fix ${i} to GitHub.`, may: ["once", "chat"], answer: "open" }] } } as never)
    server.tell({ kind: "chat", chat: { ...c, n: 9200 + i, doing: "asks" } } as never)
  }
  await expect(page.getByRole("heading", { name: "Fenir and Kiko need you." })).toBeVisible()
  const cards = page.getByRole("article")
  await expect(cards).toHaveCount(2)
  expect(new Set(await cards.evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundColor))).size).toBe(2)
  const kiko = page.getByRole("article", { name: "Kiko needs you" }), sent: string[] = []
  await page.route("**/v1/approvals/*", (r) => { sent.push(`${new URL(r.request().url()).pathname} ${r.request().postDataJSON().answer}`); return r.fulfill({ json: { approval: { answer: "declined" } } }) })
  await expect(kiko).toContainText(/git push origin fix-\d/)
  await kiko.getByRole("button", { name: "Don’t run" }).click()
  await expect(kiko).toContainText("You said no, so it didn’t run.")
  expect(sent).toHaveLength(1)
  await expect(page.getByRole("article", { name: "Fenir needs you" }).getByRole("button", { name: "Run once" })).toBeVisible()
  await expect(button(page, "Run once")).toHaveCount(1)
})
