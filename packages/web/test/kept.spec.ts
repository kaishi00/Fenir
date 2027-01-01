// What someone wrote is never lost, never held up and never sent twice, and what they see is what the server has.
import type { BrowserContext, Page } from "@playwright/test"
import { answers, box, button, chat, expect, lists, pick, pickModel, test, write } from "./app.ts"

const inChat = { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" }
const posts = (asked: string[]) => asked.filter((a) => a.startsWith("POST"))
const without = async (page: Page) => expect(page.getByText("No connection to Fenir.")).toBeVisible({ timeout: 6000 })
/** Someone who touches a key has the connection tried at once. */
const back = async (page: Page) => { await page.keyboard.press("Shift"); await expect(page.getByText("No connection to Fenir.")).toHaveCount(0, { timeout: 12_000 }) }
const said = (n: number, chat = "chat-2", text = `Line ${n}`) => ({ kind: "message", message: { id: `more-${n}`, chat, n: 1000 + n, created: 1767700000000 + n * 1000, text, from: "person" } }) as const
const session = (id: string, o: object = {}) => ({ kind: "chat", chat: { id, bot: "bot-1", kind: "session", n: 900, title: `Titled ${id}`, model: null, created: 1767603960000, active: 1767604020000, doing: "nothing", ended: null, read: 0, answered: null, ...o } }) as const

test("a message that was taken back stays back when the connection does come", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toHaveCount(1)
  server.down = true
  await without(page)
  await write(page, "And again?")
  await expect(chat(page).getByText("Waits for the connection")).toBeVisible()
  // Opened again without a connection, it surely hasn't gone either.
  await page.reload()
  await without(page)
  await expect(chat(page)).toContainText("Waits for the connection")
  await button(page, "Stop").click()
  await expect(box(page)).toHaveValue("And again?")
  server.down = false
  await back(page)
  await page.waitForTimeout(300)
  expect(posts(server.asked)).toEqual([])
})

test("a refused message holds up no other", async ({ page, open }) => {
  await open("first-chat", inChat)
  let no = true
  await page.route("**/messages", (r) => (r.request().method() === "POST" && no ? r.fulfill({ status: 400, json: { error: "Choose a model first." } }) : r.fallback()))
  await write(page, "say Not this one")
  await expect(chat(page).getByText("Not sent.")).toBeVisible()
  no = false
  await write(page, "And again?")
  await expect(answers(page)).toHaveCount(2)
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  await expect(chat(page).getByText("Not sent.")).toBeVisible()
  await button(page, "Take it back").click()
  await expect(box(page)).toHaveValue("say Not this one")
})

test("a session's first message can be taken back and sent again", async ({ page, open }) => {
  const server = await open("bots", { signedIn: true, after: "PATCH /v1/bots/bot-2", path: "/new/bot-1" })
  await expect(page.getByText("You start fresh")).toBeVisible()
  server.down = true
  await without(page)
  await write(page, "say This is a session with Fenir")
  await expect(chat(page).getByText("Waits for the connection")).toBeVisible()
  await button(page, "Stop").click()
  await expect(page.getByRole("heading", { level: 1, name: "New session" })).toBeVisible()
  await expect(box(page)).toHaveValue("say This is a session with Fenir")
  server.down = false
  await back(page)
  await button(page, "Send").click()
  await expect(answers(page)).toContainText("This is a session with Fenir")
  expect(posts(server.asked)[0]).toBe("POST /v1/chats")
})

test("two tabs keep each other's messages and drafts", { tag: "@app.slow-connection" }, async ({ page, open, context }: { page: Page; open: any; context: BrowserContext }) => {
  const server = await open("bots", { signedIn: true, after: "PATCH /v1/bots/bot-2", path: "/chat/chat-1" }), other = await context.newPage()
  await other.goto(`${server.url}/chat/chat-1`)
  await box(page).fill("a draft here")
  await (await lists(other)).getByRole("link", { name: /^Kiko/ }).click()
  await expect(other.getByRole("heading", { level: 1, name: "Kiko" })).toBeVisible()
  await box(other).fill("a draft there")
  await expect.poll(() => page.evaluate(() => localStorage.getItem("fenir.drafts"))).toMatch(/here.*there/)
  server.down = true
  await Promise.all([without(page), without(other)])
  await write(page, "From the first")
  await write(other, "From the second")
  await expect(chat(other).getByText("Waits for the connection")).toBeVisible()
  await page.reload()
  await expect(chat(page).getByText("From the first")).toBeVisible()
  await (await lists(page)).getByRole("link", { name: /^Kiko/ }).click()
  await expect(chat(page).getByText("From the second")).toBeVisible()
})

test("a browser that can't keep a message says so", async ({ page, open }) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new Error("not allowed") } })
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toHaveCount(1)
  server.down = true
  await without(page)
  await write(page, "And again?")
  await expect(chat(page).getByText("Keep this page open")).toBeVisible()
})

test("an old session opened by its address has its title and its bot", { tag: "@bot.conversations" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, most: 1, path: "/" })
  server.tell(session("old", { active: 1 }))
  await page.goto(`${server.url}/chat/old`)
  await expect(page.getByRole("heading", { level: 1, name: "Titled old" })).toBeVisible()
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  await button(page, "Profile").click()
  await expect(page.getByRole("heading", { name: "Sessions with Fenir" })).toBeVisible()
})

test("what was written to a chat that is gone can go into a new session", async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toHaveCount(1)
  await box(page).fill("Still mine")
  server.tell({ kind: "gone", chat: "chat-2" })
  await expect(page.getByText("This chat isn’t here")).toBeVisible()
  await expect(box(page)).toHaveCount(0)
  await button(page, "Put it in a new session").click()
  await expect(box(page)).toHaveValue("Still mine")
})

test("a question that was never answered can be asked again", { tag: "@chat.recover" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat), asked: unknown[] = []
  await page.route("**/again", (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ status: 400, json: { error: "Choose a model first." } }) })
  server.tell(said(1), session("chat-2", { n: 1002, doing: "thinking" }))
  await expect(chat(page).getByText("Line 1")).toBeVisible()
  await expect(chat(page).getByText("This wasn’t answered.")).toHaveCount(0)
  server.tell(session("chat-2", { n: 1003 }))
  await expect(chat(page).getByText("This wasn’t answered.")).toBeVisible()
  await button(page, "Ask again").click()
  await expect(chat(page).getByText("Choose a model first.")).toBeVisible()
  expect(asked).toEqual([{ message: "more-1" }])
})

test("a chat stays usable when only the place its earlier messages were asked from is gone", async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, most: 60, path: "/" })
  server.tell(...Array.from({ length: 130 }, (_, i) => said(i)))
  let asked = 0
  await page.route("**/messages?before=*", (r) => (asked++ ? r.fallback() : r.fulfill({ status: 404, json: { error: "not found" } })))
  await page.goto(`${server.url}/chat/chat-2`)
  await expect(chat(page).getByText(/Line 129$/)).toBeVisible()
  await expect(async () => { await chat(page).evaluate((e) => { e.scrollTop = 0 }); expect(asked).toBeGreaterThan(1) }).toPass()
  await expect(chat(page).locator(".said").first()).toContainText(/Line [12]\d$/)
  await expect(box(page)).toBeVisible()
})

test("a new message moves nobody who reads further up, and older ones come after a failed try", async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, most: 60, path: "/" })
  server.tell(...Array.from({ length: 130 }, (_, i) => said(i)))
  let no = true
  await page.route("**/messages?before=*", (r) => (no ? r.abort() : r.fallback()))
  await page.goto(`${server.url}/chat/chat-2`)
  await expect(chat(page).getByText(/Line 129$/)).toBeVisible()
  const first = chat(page).locator(".said").first()
  await expect(first).toContainText("Line 80")
  server.tell(said(130))
  await expect(chat(page).getByText(/Line 130$/)).toBeVisible()
  await expect(first).toContainText("Line 80")
  const up = () => chat(page).evaluate((e) => { e.scrollTop = 0 })
  await up()
  await expect(first).toContainText("Line 70")
  await up()
  await expect(page.getByText("Loading earlier messages")).toBeAttached()
  no = false
  await expect(first).toContainText(/Line [12]\d$/, { timeout: 10_000 })
})

test("an empty chat catches up after a long time away", async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, path: "/" })
  server.tell(session("empty"))
  await page.goto(`${server.url}/chat/empty`)
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  const asked = () => server.asked.filter((a) => a === "GET /v1/chats/empty/messages").length
  let had = -1
  await expect.poll(() => { const now = asked(), still = now === had; had = now; return still }, { intervals: [500] }).toBe(true) // opening is over
  server.tell({ kind: "far-behind", gone: [], bots: [] })
  await expect.poll(asked).toBe(had + 1)
})

test("what came between a chat's messages and the first update is loaded too", async ({ page, open }) => {
  let go = () => {}
  await page.route("**/v1/updates*", async (r) => { await new Promise<void>((done) => { go = done }); await r.continue() })
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toHaveCount(1)
  server.tell(said(1), session("chat-2", { n: 1002 }))
  go()
  await expect(chat(page).getByText("Line 1")).toBeVisible()
})

test("a model picked for one bot's session isn't taken along to another bot", async ({ page, open }) => {
  await open("bots", { signedIn: true, after: "PATCH /v1/bots/bot-2" })
  await page.getByRole("radio", { name: "New session" }).click()
  await pickModel(page, /^Another stand-in/)
  await expect(page.getByRole("button", { name: "Another stand-in, model" })).toBeVisible()
  await pick(page, /, bot$/, /^Kiko/)
  await expect(page.getByRole("button", { name: /^Stand-in, .*model$/ })).toBeVisible()
})

test("a menu with nothing in it closes with Escape", async ({ page, open }) => {
  await page.route("**/v1/models", (r) => r.fulfill({ json: { models: [], problems: [], loading: [] } }))
  await open("first-chat", inChat)
  const menu = page.getByRole("button", { name: /, model$/ })
  await menu.click()
  await expect(menu).toHaveAttribute("aria-expanded", "true")
  await page.keyboard.press("Escape")
  await expect(menu).toHaveAttribute("aria-expanded", "false")
})

test("a collapsed list keeps its signs, and hides nothing elsewhere", async ({ page, open }) => {
  await page.addInitScript(() => localStorage.setItem("fenir.panels", JSON.stringify({ collapsed: true })))
  const server = await open("first-chat", inChat)
  await expect(page.getByRole("button", { name: /, model$/ }).locator(".words")).toBeVisible()
  if (test.info().project.name === "phone") {
    await expect((await lists(page)).getByRole("link", { name: /^With Fenir/ })).toBeVisible()
    return
  }
  const id = await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots[0].chat as string)
  server.tell(session(id, { kind: "bot-chat", title: "", doing: "thinking" }))
  await expect(page.getByRole("navigation", { name: "Main" }).locator(".bot .sign")).toBeVisible()
})

test("on a phone, the profile takes the keyboard with it and gives it back", async ({ page, open }) => {
  test.skip(test.info().project.name !== "phone")
  await open("first-chat", inChat)
  await button(page, "Profile").click()
  await expect(button(page, "Close the profile")).toBeFocused()
  await expect(page.locator("main")).toHaveAttribute("inert") // what it covers can't be reached
  await page.keyboard.press("Enter")
  await expect(button(page, "Profile")).toBeFocused()
})

test("a profile that closes while it is dragged lets go", async ({ page, open }) => {
  test.skip(test.info().project.name === "phone")
  await open("first-chat", inChat)
  await button(page, "Profile").click()
  await page.waitForTimeout(500) // it slides in
  const edge = (await page.getByRole("separator", { name: "Width of the panel" }).boundingBox())!
  await page.mouse.move(edge.x + 6, edge.y + 200)
  await page.mouse.down()
  await expect(page.locator("body")).toHaveClass(/dragging/)
  await page.keyboard.press("Control+Alt+b")
  await expect(page.locator("body")).not.toHaveClass(/dragging/)
})

test("a slow answer and a chat's title stay with whoever they were for", { tag: "@account.end-session" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(page).toHaveTitle(/, Fenir$/)
  await expect(answers(page)).toHaveCount(1)
  let go = () => {}
  await page.route("**/v1/bots/bot-1", async (r) => { await new Promise<void>((done) => { go = done }); await r.fulfill({ json: { bot: { id: "bot-1", n: 5000, name: "Fenir", model: null, chat: "chat-1" } } }) })
  await pickModel(page, /^Another stand-in/)
  await page.waitForTimeout(2100)
  server.end()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByText("This device was signed out.")).toBeVisible()
  go()
  await page.waitForTimeout(200)
  await expect(page).toHaveTitle("Fenir")
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(["fenir.names"])
})

test("what someone was writing is gone when another person comes in from another tab", { tag: "@account.end-session" }, async ({ page, open }) => {
  await open("first-chat", inChat)
  await box(page).fill("only for me")
  await expect.poll(() => page.evaluate(() => localStorage.getItem("fenir.drafts"))).toContain("only for me")
  await page.route("**/v1/me", (r) => r.fulfill({ json: { person: "person-2", name: "Ben", role: "member", session: "session-9" } }))
  const other = await page.context().newPage()
  await other.goto(new URL("/icon.svg", page.url()).href) // no app of its own that could clear anything
  await Promise.all([page.waitForEvent("load"), other.evaluate(() => localStorage.setItem("fenir.me", JSON.stringify({ person: "person-2", name: "Ben", role: "member", session: "session-9" })))])
  await expect(box(page)).toHaveValue("")
  expect(await page.evaluate(() => localStorage.getItem("fenir.drafts"))).toBeNull()
  // Nor is there anything of where they were.
  expect(new URL(page.url()).pathname).toBe("/")
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("fenir.open"))).toContain("person-2")
  expect(await page.evaluate(() => sessionStorage.getItem("fenir.open"))).not.toContain("/chat/")
})

test("a draft that someone else left behind never shows, and goes", { tag: "@account.end-session" }, async ({ page, open }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("done")) { sessionStorage.setItem("done", "1"); localStorage.setItem("fenir.drafts", JSON.stringify({ person: "person-9", drafts: { "chat-2": "not for you" } })) } })
  await open("first-chat", inChat)
  await expect(box(page)).toHaveValue("")
  expect(await page.evaluate(() => localStorage.getItem("fenir.drafts"))).toBeNull()
})

test("a slow deletion leaves one where one has gone", async ({ page, open }) => {
  await open("first-chat", { signedIn: true, after: "POST /v1/chats #2", path: "/chat/chat-3" })
  let go = () => {}
  await page.route("**/v1/chats/chat-3", async (r) => { if (r.request().method() === "DELETE") await new Promise<void>((done) => { go = done }); await r.fallback() })
  await button(page, "Profile").click()
  await button(page, "Delete this session").click()
  await button(page, "Delete").click()
  if (test.info().project.name === "phone") await button(page, "Close the profile").click()
  await expect(async () => { await (await lists(page)).getByRole("link", { name: /^Fenir/ }).click({ timeout: 500 }) }).toPass()
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
  go()
  await page.waitForTimeout(300)
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
})
