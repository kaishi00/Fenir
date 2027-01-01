// How a message leaves the box, and how an answer comes in. The way there may take a moment, but never holds back a word.
import type { Page } from "@playwright/test"
import { answers, chat, expect, test, write } from "./app.ts"

const there = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-1" } as const
const words = "Can you make the last line a bit warmer?"
/** The server has the message, and answers only what a test tells. */
const takes = (page: Page) => page.route("**/v1/chats/chat-1/messages", async (r) => {
  if (r.request().method() !== "POST") return r.fallback()
  const { id, text } = r.request().postDataJSON()
  await r.fulfill({ json: { message: { id, chat: "chat-1", n: 100, created: Date.now(), text, from: "person" } } })
})
const answer = (text: string, state = "writing") => ({ kind: "message", message: { id: "a", chat: "chat-1", n: state === "writing" ? 101 : 102, created: Date.now(), text, from: "model", model: { account: "stand-in", model: "stand-in" }, state } }) as never
const still = (page: Page) => expect.poll(() => page.evaluate(() => document.querySelectorAll(".flight, .copy").length + (document.querySelector<HTMLElement>(".flow")!.style.transform ? 1 : 0))).toBe(0)

test("a message flies out of the box into its place, in the bot's color, and nothing is left behind", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  await open("bots", there)
  await takes(page)
  await write(page, words)
  await expect(page.locator(".flight")).toHaveCount(1)
  await expect(page.getByText(words)).toHaveCount(1) // nobody reads it twice
  await expect(page.getByText(words)).toBeVisible()
  await still(page)
  await expect(page.locator(".said").last()).not.toHaveAttribute("data-kept")
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  // One is at the end afterwards.
  expect(await chat(page).evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(2)
})

test("the bot's face walks under its words, and leaves without moving them", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("bots", there)
  await takes(page)
  await write(page, words)
  await expect(page.getByText(words)).toBeVisible()
  server.tell(answer(""))
  const face = page.locator(".walker .face"), last = answers(page).last(), top = async (e: typeof last) => Math.round((await e.boundingBox())!.y)
  await expect(last).toContainText("Stand-in is thinking")
  await expect.poll(async () => (await face.boundingBox())!.width).toBe(64)
  server.tell(answer("Of course."))
  await expect(last.getByText("Of course.")).toBeVisible()
  await expect.poll(async () => (await face.boundingBox())!.width).toBe(34)
  const first = await top(face)
  server.tell(answer("Of course.\n\nHow about this instead?\n\nSee you on Sunday."))
  await expect(last.getByText("See you on Sunday.")).toBeVisible()
  await still(page)
  const words1 = last.getByText("See you on Sunday."), at = await top(words1)
  expect(await top(face)).toBeGreaterThan(at)
  expect(await top(face)).toBeGreaterThanOrEqual(first)
  server.tell(answer("Of course.\n\nHow about this instead?\n\nSee you on Sunday.", "done"))
  await expect(face).toHaveCount(0)
  await expect(last.locator(".face")).toHaveCount(0)
  await still(page)
  expect(Math.abs(await top(words1) - at)).toBeLessThanOrEqual(1)
  await expect(last.locator(".word-in")).toHaveCount(0) // it is one text again
})

test("without a connection a message is an outline, and gets its color once Fenir has it", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("bots", there)
  await expect(chat(page)).toContainText("The Bot Chat goes on")
  await takes(page)
  await page.context().setOffline(true)
  server.cut()
  await expect(page.getByText("No connection to Fenir.")).toBeVisible({ timeout: 15_000 })
  await write(page, words)
  const said = page.locator(".said:not(.copy)").last()
  await expect(said).toHaveText(`You: ${words}`)
  await expect(said).toHaveAttribute("data-kept", "")
  await expect(page.getByText("Waits for the connection")).toBeVisible()
  await page.context().setOffline(false)
  await expect(said).not.toHaveAttribute("data-kept", { timeout: 15_000 })
  await still(page)
})

test("who wants no motion sees everything in its place at once", async ({ page, open }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await open("bots", there)
  await takes(page)
  await page.evaluate(() => { new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n instanceof Element && n.matches(".flight, .copy")) document.title = "It flew" }).observe(document.body, { childList: true, subtree: true }) })
  await write(page, words)
  await expect(page.getByText(words)).toBeVisible()
  await expect(page).not.toHaveTitle("It flew")
})
