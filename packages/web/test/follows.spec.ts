// What a bot comes back to by itself: on its page, under the answer that noted it, and on Home.
import type { Page } from "@playwright/test"
import type { Follow, Follows } from "@fenir/protocol"
import { button, expect, test } from "./app.ts"

/** Monday, January 5, 2026, in the morning. */
const now = Date.UTC(2026, 0, 5, 12, 30), day = 86_400_000
const ran = { signedIn: true, after: "POST /v1/chats/chat-2/messages" }
const follow = (n: number, more: Partial<Follow> = {}): Follow => ({ id: `follow-${n}`, bot: "bot-1", chat: "chat-2", message: "message-1", quote: "", what: "Whether the passport form was sent", why: "It is due on Friday", look: "", known: "", told: "", earliest: now + 2 * day, exact: false, latest: null, next: now + 2 * day, looked: null, state: "open", version: 1, created: now, closed: null, ...more })

/** The server's part of it, as it really answers. */
async function serves(page: Page, has: Follows): Promise<{ sent: unknown[] }> {
  const sent: unknown[] = []
  await page.route("**/v1/bots/bot-1/follows*", async (r) => {
    if (r.request().method() === "PUT") { const to = r.request().postDataJSON(); sent.push(to); Object.assign(has, to) }
    await r.fulfill({ json: has })
  })
  await page.route("**/v1/follows/*/answer", async (r) => {
    const { what } = r.request().postDataJSON() as { what: string }, id = r.request().url().split("/").at(-2)
    sent.push(`${id} ${what}`)
    has.follows = has.follows.map((f) => (f.id === id ? { ...f, state: what === "dismiss" ? "dismissed" : "open", version: f.version + 1 } : f))
    await r.fulfill({ json: { follow: has.follows.find((f) => f.id === id) } })
  })
  return { sent }
}
const none: Follows = { on: false, model: null, plan: false, waits: null, failing: false, tokens: 0, follows: [] }
const its = (page: Page) => page.getByRole("region", { name: "Proactive follow-ups" })

test("a bot's page says what follow-ups cost and lists them, and one can be stopped and followed again", { tag: "@bot.follow-up" }, async ({ page, open }) => {
  await page.clock.setFixedTime(now)
  const { sent } = await serves(page, { ...none, tokens: 48_200, follows: [follow(1), follow(2, { what: "Whether Harbor 4.2 is out", exact: true, earliest: now + day, next: now + day, known: "It was announced for three" })] })
  await open("scheduled", { ...ran, path: "/chat/chat-2" })
  await button(page, "Profile").click()
  const turn = its(page).getByRole("switch", { name: "Proactive follow-ups" })
  await expect(turn).not.toBeChecked()
  await expect(its(page)).toContainText("Off, it uses none.")
  await expect(its(page).getByText("Whether the passport form was sent")).toHaveCount(0)
  await turn.click()
  await expect(turn).toBeChecked()
  await expect(its(page)).toContainText("used 48.2K tokens in the last 30 days.")
  const form = its(page).getByRole("listitem").filter({ hasText: "passport" })
  await expect(form).toContainText("Next check: Wednesday, January 7")
  await expect(its(page).getByRole("listitem").filter({ hasText: "Harbor" })).toContainText(/Next check: Tomorrow, .*It was announced for three/s)
  await button(page, "Stop following “Whether the passport form was sent”").click()
  await expect(form.locator("del")).toBeVisible()
  await button(page, "Follow “Whether the passport form was sent” again").click()
  await expect(form).toContainText("Next check")
  expect(sent).toEqual([{ on: true }, "follow-1 dismiss", "follow-1 reopen"])
})

test("a plan is only used after a yes, and what goes wrong is said", { tag: "@bot.follow-up" }, async ({ page, open }) => {
  await page.clock.setFixedTime(now)
  const { sent } = await serves(page, { ...none, on: true, model: { account: "chatgpt", model: "gpt" }, waits: "plan", failing: true })
  await open("scheduled", { ...ran, path: "/chat/chat-2" })
  await button(page, "Profile").click()
  const plan = its(page).getByRole("switch", { name: "Use your ChatGPT plan for this" })
  await expect(plan).not.toBeChecked()
  await expect(its(page)).toContainText("Until you allow this or pick another model, nothing is checked.")
  await expect(its(page)).toContainText("The last checks failed.")
  await plan.click()
  await expect(plan).toBeChecked()
  await button(page, "Use the bot’s model again").click()
  await expect(plan).toHaveCount(0)
  expect(sent).toEqual([{ plan: true }, { model: null }])
})

test("under an answer stands what it noted with Undo, and what it told by itself says so and leads to where it is from", { tag: "@bot.follow-up" }, async ({ page, open }) => {
  await page.clock.setFixedTime(now)
  const { sent } = await serves(page, { ...none, on: true, follows: [follow(1)] })
  await page.route("**/v1/chats/chat-2/messages*", async (r) => {
    if (r.request().method() !== "GET") return r.fallback()
    const came = await r.fetch(), body = await came.json() as { messages: { id: string; from: string }[] }, last = body.messages.findLastIndex((m) => m.from === "model")
    await r.fulfill({ response: came, json: { ...body, messages: body.messages.flatMap((m, i) => (i === last ? [{ ...m, did: [{ kind: "follow", follow: follow(1) }] }, { ...m, id: "message-90", created: (m as unknown as { created: number }).created + 1, from: "fenir", text: "The form arrived.", did: [], card: { kind: "followed", wake: "chat-9", about: [{ what: "The passport form", chat: "chat-2", message: body.messages[0]!.id }] } }] : [m])) } })
  })
  await open("scheduled", { ...ran, path: "/chat/chat-2" })
  const answer = page.getByRole("article").filter({ hasText: "Next check" })
  await expect(answer).toContainText("Follow-up")
  await expect(answer).toContainText("Next check: Wednesday, January 7")
  await button(page, "Undo: stop following “Whether the passport form was sent”").click()
  await expect(page.getByRole("article").filter({ hasText: "Not following" }).locator("del")).toBeVisible()
  expect(sent).toEqual(["follow-1 dismiss"])
  const told = page.getByRole("article").filter({ hasText: "The form arrived." })
  await expect(told).toContainText("Proactive follow-up")
  await expect(told.getByRole("link", { name: "Open the message about The passport form" })).toHaveAttribute("href", /chat-2/)
})

test("what a look asks waits on Home with its buttons, and what it told is under New", { tag: ["@bot.follow-up", "@commands.ask"] }, async ({ page, open }) => {
  const server = await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  const chat = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string; kind: string }[])).find((c) => c.kind === "bot-chat")!
  const message = { id: "message-90", chat: chat.id, n: 9100, created: 1767604500000, from: "fenir" }
  let said: object = { ...message, text: "A follow-up needs your answer.", card: { kind: "task", task: "chat-90", title: "The shop", state: "waiting", why: "approval" }, did: [{ kind: "approval", id: "approval-1", of: "command", value: "git push", title: "Sends it to GitHub.", may: ["once", "chat"], answer: "open" }] }
  await page.route(`**/v1/chats/${chat.id}/messages*`, (r) => r.fulfill({ json: { next: null, messages: [said] } }))
  server.tell({ kind: "chat", chat: { ...chat, n: 9200, doing: "asks" } } as never)
  const card = page.getByRole("article", { name: /needs you$/ })
  await expect(card.getByRole("button", { name: "Run once" })).toBeVisible()
  said = { ...message, n: 9300, text: "The shop has it again.", card: { kind: "followed", wake: "chat-90" } }
  server.tell({ kind: "message", message: said } as never)
  server.tell({ kind: "chat", chat: { ...chat, n: 9400, doing: "nothing", ended: null, unread: true } } as never)
  await expect(card).toHaveCount(0)
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "New", exact: true }) })).toContainText("The shop has it again.")
})
