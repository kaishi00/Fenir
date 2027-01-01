// Home: what waits for the person is answered there, and under it stands what goes on and what is new.
import type { Page } from "@playwright/test"
import { button, expect, recording, test } from "./app.ts"

const tasks = { signedIn: true, after: "POST /v1/tasks #6" }, section = (page: Page, name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) })

test("a task that waits for an answer is answered on Home, and then stands with what goes on", { tag: "@task.steer" }, async ({ page, open }, { project }) => {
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
  await answer.press("Enter") // on a phone that is a new line, as in every box there
  if (project.name === "phone") { await expect(answer).toHaveValue(/^\n?Tuesday\n?$/); await expect(card).toBeVisible(); await card.getByRole("button", { name: "Send" }).click() }
  await expect(card).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Nothing needs you right now." })).toBeVisible()
  await expect(section(page, "Going on").getByRole("link", { name: /Find a plumber/ })).toBeVisible()
  await expect.poll(() => server.asked.filter((a) => /^POST \/v1\/chats\/[^/]+\/messages$/.test(a)).length).toBe(1)
  server.unknown.length = 0 // what it answers isn't recorded
})

test("a task that stopped twice says so on Home, and goes on with what is written there", { tag: "@task.steer" }, async ({ page, open }) => {
  const server = await open(JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "stopped-twice" } : x)) as ReturnType<typeof recording>, tasks)
  const card = page.getByRole("article", { name: "Fenir needs you in “Find a plumber”" })
  await expect(card).toContainText("Fenir stopped twice in the same step. Write to it, and it tries again.")
  await expect(card.getByRole("button", { name: "Stop the task" })).toBeVisible()
  await page.getByLabel("Your answer to Fenir, for “Find a plumber”").fill("Try the other one")
  await card.getByRole("button", { name: "Send" }).click()
  await expect.poll(() => server.asked.filter((a) => /^POST \/v1\/chats\/[^/]+\/messages$/.test(a)).length).toBe(1)
  server.unknown.length = 0 // what it answers isn't recorded
})

test("what a bot asks is there on Home also when it didn't load at first", { tag: ["@commands.ask", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  await expect(page.getByRole("heading", { name: "Nothing needs you right now." })).toBeVisible()
  const chat = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string; kind: string }[])).find((c) => c.kind === "bot-chat")!
  let tries = 0
  await page.route(`**/v1/chats/${chat.id}/messages`, (r) => (++tries < 3 ? r.fulfill({ status: 503, json: { error: "Not now." } }) : r.fulfill({ json: { next: null, messages: [{ id: "message-90", chat: chat.id, n: 9100, created: 1767604500000, text: "", from: "model", model: { account: "account-1", model: "stand-in" }, state: "writing", did: [{ kind: "approval", id: "approval-1", of: "command", value: "git push", title: "Sends it to GitHub.", may: ["once", "chat"], answer: "open" }] }] } })))
  server.tell({ kind: "chat", chat: { ...chat, n: 9200, doing: "asks" } } as never)
  const card = page.getByRole("article", { name: /needs you$/ })
  await expect(card.getByRole("status").filter({ hasText: "Loading what it asks" })).toBeVisible()
  await expect(card.getByRole("button", { name: "Run once" })).toBeVisible({ timeout: 15_000 })
  expect(tries).toBe(3)
})

test("a task whose browser the person has says so on Home, and can go on without it", { tag: "@browser.waits" }, async ({ page, open }) => {
  await open(JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "browser" } : x)) as ReturnType<typeof recording>, tasks)
  const card = page.getByRole("article", { name: "Fenir needs you in “Find a plumber”" }), told = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/browser/without"))
  await page.route("**/browser/without", (r) => r.fulfill({ status: 409, json: { error: "Not now." } }))
  await expect(card).toContainText("You have Fenir’s browser.")
  await card.getByRole("button", { name: "Go on without it" }).click()
  await told
  await expect(card.getByRole("alert")).toHaveText("Not now.")
  await card.getByRole("button", { name: "Open the browser" }).click()
  await expect(page).toHaveURL(/\/chat/)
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

test("two bots of one name that need the person are two", async ({ page, open }) => {
  const server = await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  await expect(page.getByRole("heading", { name: "Nothing needs you right now." })).toBeVisible()
  const [chats, bots] = await page.evaluate(async () => [(await (await fetch("/v1/chats")).json()).chats, (await (await fetch("/v1/bots")).json()).bots] as [{ id: string; kind: string }[], { name: string }[]])
  for (const b of bots) server.tell({ kind: "bot", bot: { ...b, n: 9000, name: "Fenir" } } as never)
  for (const [i, c] of chats.filter((c) => c.kind === "bot-chat").entries()) server.tell({ kind: "chat", chat: { ...c, n: 9200 + i, doing: "asks" } } as never)
  await expect(page.getByRole("heading", { name: "2 bots need you." })).toBeVisible()
})

test("what Settings looks like stays in Settings", async ({ page, open }) => {
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  // Every style sheet is there on every page, so a name that two parts share would reach into the other.
  const changed = await page.evaluate(() => {
    const look = (name: string) => { const e = document.createElement("p"); e.className = name; document.querySelector("main")!.append(e); const s = getComputedStyle(e), is = [s.minHeight, s.display, s.gap, s.position].join(); e.remove(); return is }
    return ["line", "day", "sent", "work"].filter((n) => look(n) !== look("no-such-name"))
  })
  expect(changed).toEqual([])
})
