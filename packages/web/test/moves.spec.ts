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
const answer = (text: string, state = "writing", id = "a", n = state === "writing" ? 101 : 102) => ({ kind: "message", message: { id, chat: "chat-1", n, created: Date.now(), text, from: "model", model: { account: "stand-in", model: "stand-in" }, state } }) as never
const still = (page: Page) => expect.poll(() => page.evaluate(() => document.querySelectorAll(".flight, .copy").length + (document.querySelector<HTMLElement>(".flow")!.style.transform ? 1 : 0))).toBe(0)

test("a message flies out of the box into its place, in the bot's color, and nothing is left behind", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  await open("bots", there)
  await takes(page)
  await page.evaluate(() => { new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n instanceof Element && n.matches(".flight")) document.title = "It flew" }).observe(document.body, { childList: true, subtree: true }) })
  await write(page, words)
  await expect(page).toHaveTitle("It flew") // it may be gone before a test could look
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

test("a link that has the focus keeps it when the answer is done", async ({ page, open }) => {
  const server = await open("bots", there)
  await takes(page)
  await write(page, words)
  await expect(page.getByText(words)).toBeVisible()
  const text = "Of course, it is [on this page](https://example.com/) now."
  server.tell(answer(text))
  const link = answers(page).last().getByRole("link", { name: "on this page" })
  await link.focus()
  server.tell(answer(text, "done"))
  await expect(answers(page).last().locator(".walker")).toHaveCount(0)
  await page.waitForTimeout(1500) // that is when it becomes one text
  await expect(link).toBeFocused()
  await link.blur()
  await expect(answers(page).last().locator(".word-in")).toHaveCount(0)
})

for (const wrote of ["", "Of course."]) test(`when someone writes in between, the same face goes on under the next answer${wrote ? "" : ", also if nothing was written yet"}`, { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("bots", there)
  await takes(page)
  await write(page, words)
  await expect(page.getByText(words)).toBeVisible()
  server.tell(answer(wrote))
  const face = page.locator(".walker .face")
  await expect.poll(async () => (await face.boundingBox())?.width).toBe(wrote ? 34 : 64)
  // Where each face comes from, from here on.
  await page.evaluate(() => {
    const from: string[] = [], animate = Element.prototype.animate
    Object.assign(window, { from })
    Element.prototype.animate = function (frames, how) { if (this.matches(".walker .face")) from.push(String((frames as Keyframe[])[0]!.transform)); return animate.call(this, frames, how) }
  })
  server.tell(answer(wrote, "steered"))
  server.tell(answer("", "writing", "b", 103))
  await expect.poll(() => page.evaluate(() => (window as never as { from: string[] }).from)).toEqual([expect.stringMatching(/^translate\(.+px,.+px\) scale/)])
  await expect(face).toHaveCount(1)
})

test("without a connection a message is an outline, and gets its color once Fenir has it", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("bots", there)
  await expect(chat(page)).toContainText("The Bot Chat goes on")
  let arrives = () => {}
  const held = new Promise<void>((go) => { arrives = go })
  await takes(page)
  await page.route("**/v1/chats/chat-1/messages", async (r) => { if (r.request().method() === "POST") await held; await r.fallback() })
  await page.evaluate(() => { new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) if (n instanceof Element && n.matches(".flight")) document.title = `It flew ${n.querySelector(".copy")!.hasAttribute("data-kept") ? "as an outline" : "bare"}` }).observe(document.body, { childList: true, subtree: true }) })
  await page.context().setOffline(true)
  server.cut()
  await expect(page.getByText("No connection to Fenir.")).toBeVisible({ timeout: 15_000 })
  await write(page, words)
  const said = page.locator(".said:not(.copy)").last()
  await expect(said).toHaveText(`You: ${words}`)
  await expect(said).toHaveAttribute("data-kept", "")
  await expect(page.getByText("Waits for the connection")).toBeVisible()
  await expect(page).toHaveTitle("It flew as an outline")
  await page.context().setOffline(false)
  await expect(page.getByText("No connection to Fenir.")).toHaveCount(0, { timeout: 15_000 })
  await expect(chat(page).getByText("Sending")).toBeVisible({ timeout: 15_000 })
  await expect(said).toHaveAttribute("data-kept", "") // it isn't there yet
  arrives()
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

test("who scrolls up while the page glides stays where they are", async ({ page, open }) => {
  const server = await open("bots", there)
  await takes(page)
  await write(page, words)
  server.tell(answer(""))
  await expect(answers(page).last()).toContainText("Stand-in is thinking")
  await still(page)
  const long = Array.from({ length: 30 }, (_, i) => `Line ${i}.`).join("\n\n")
  server.tell(answer(long))
  // Up by a lot while it glides, and where a line is then and later.
  const moved = await page.evaluate(async () => {
    const flow = document.querySelector<HTMLElement>(".flow")!, next = () => new Promise(requestAnimationFrame)
    while (!flow.style.transform) await next()
    await next()
    await next() // the page has its new size
    let s = flow.parentElement!
    while (!/auto|scroll/.test(getComputedStyle(s).overflowY)) s = s.parentElement!
    s.scrollTop -= 300
    if (!flow.style.transform) throw new Error("It doesn't glide any more")
    await next() // the page hears of it
    const line = flow.querySelector(".written p")!, at = line.getBoundingClientRect().y
    const after: number[] = []
    for (let i = 0; i < 30; i++) { await next(); await next(); after.push(Math.abs(line.getBoundingClientRect().y - at)) }
    return Math.max(...after)
  })
  expect(moved).toBeLessThan(2)
})

test("words too long for the box are simply there, and an answer that is on its way already doesn't come up again", async ({ page, open }) => {
  const server = await open("bots", there)
  await takes(page)
  await write(page, Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n"))
  await expect(page.getByText("Line 59")).toBeVisible()
  await expect(page.locator(".flight")).toHaveCount(0)
  server.tell(answer(""))
  await expect(answers(page).last()).toContainText("Stand-in is thinking")
  // Gone and back in this page, long after it was sent.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, how) { if (this.matches(".walker .face")) Object.assign(window, { cameUp: true }); return animate.call(this, frames, how) }
  })
  await page.evaluate(() => { history.pushState(null, "", "/"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(page.locator(".walker")).toHaveCount(0)
  await page.goBack()
  await expect(page.locator(".walker .face")).toHaveCount(1)
  expect(await page.evaluate(() => "cameUp" in window)).toBe(false)
})
