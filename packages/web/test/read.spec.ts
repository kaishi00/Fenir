// When the app says that an answer was read: only when someone is there and can see it. And what other devices read.
import type { Page } from "@playwright/test"
import { answers, chat, expect, lists, test, write } from "./app.ts"

const inChat = { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" }
const reads = (asked: string[]) => asked.filter((a) => a.startsWith("PUT") && a.endsWith("/read"))
const marked = async (page: Page) => (await lists(page)).getByRole("link", { name: /New answer$/ })
const message = (n: number, text: string) => ({ id: `more-${n}`, chat: "chat-2", n: 900 + n, created: 1767700000000 + n * 1000, text })
/** An answer that a question on another device got. */
const answer = (n: number, text = `Answer ${n}`) => [
  { kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: 900 + n, title: "Saying hello", model: null, created: 1767603960000, active: 1767700000000, doing: "nothing", ended: "done", read: 0, answered: 1767700000000 + n * 1000 } },
  { kind: "message", message: { ...message(n, text), from: "model", model: { account: "stand-in", model: "stand-in" }, state: "done" } },
] as const

test("an answer that someone sees is read, and the server hears it once", { tag: "@chat.read" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toHaveCount(1)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  await write(page, "And again?")
  await expect(answers(page)).toHaveCount(2)
  await expect.poll(() => reads(server.asked).length).toBe(2)
  await page.mouse.move(200, 200)
  await page.mouse.move(220, 220)
  await page.keyboard.press("Shift")
  await page.waitForTimeout(300)
  expect(reads(server.asked).length).toBe(2)
})

test("what was read on another device isn't marked here any more", { tag: ["@chat.read", "@chat.activity"] }, async ({ page, open }) => {
  const server = await open("read", { signedIn: true, after: "POST /v1/chats/chat-2/messages", byHand: true, path: "/chats" })
  await expect(await marked(page)).toBeVisible()
  expect(reads(server.asked)).toEqual([])
  server.tell({ kind: "chat", chat: { ...answer(1)[0].chat, read: answer(1)[0].chat.answered } })
  await expect(await marked(page)).toHaveCount(0)
})

test("a window that someone left open reads nothing until they are back at it", { tag: "@chat.read" }, async ({ page, open }) => {
  await page.clock.install()
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  await page.clock.runFor(61_000)
  server.tell(...answer(1))
  await expect(async () => { await page.clock.runFor(100); await expect(answers(page).last()).toContainText("Answer 1", { timeout: 100 }) }).toPass()
  await page.clock.runFor(5000)
  expect(reads(server.asked).length).toBe(1)
  await page.keyboard.press("Shift")
  await expect.poll(() => reads(server.asked).length).toBe(2)
})

test("a window without the focus reads nothing", { tag: "@chat.read" }, async ({ page, open }) => {
  await page.addInitScript(() => { let away = false; document.hasFocus = () => !away; addEventListener("blur", () => { away = true }); addEventListener("focus", () => { away = false }) })
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  await page.evaluate(() => dispatchEvent(new Event("blur")))
  server.tell(...answer(1))
  await expect(answers(page).last()).toContainText("Answer 1")
  await page.mouse.move(200, 200) // also not when the mouse only passes over it
  await page.waitForTimeout(300)
  expect(reads(server.asked).length).toBe(1)
  await page.evaluate(() => dispatchEvent(new Event("focus")))
  await expect.poll(() => reads(server.asked).length).toBe(2)
})

test("an answer below what is on the screen is read when one gets there", { tag: "@chat.read" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  server.tell(...answer(1, "One line.\n\n".repeat(80)))
  await expect.poll(() => reads(server.asked).length).toBe(2)
  await chat(page).locator(".row").first().scrollIntoViewIfNeeded()
  server.tell(...answer(2))
  await expect(page.getByRole("button", { name: "New messages" })).toBeVisible()
  await page.waitForTimeout(300)
  expect(reads(server.asked).length).toBe(2)
  await page.getByRole("button", { name: "New messages" }).click()
  await expect.poll(() => reads(server.asked).length).toBe(3)
})

test("what was read without a connection isn't marked, and is told later, also by a page that was opened again", { tag: "@chat.read" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, path: "/" })
  await expect(await marked(page)).toBeVisible()
  await page.goto(`${server.url}/chats`)
  server.lost = ["PUT .*"]
  await (await lists(page)).getByRole("link", { name: /New answer$/ }).click()
  await expect(answers(page)).toHaveCount(1)
  await expect(await marked(page)).toHaveCount(0)
  await expect.poll(() => reads(server.asked).length).toBeGreaterThan(0)
  server.down = true
  await page.waitForTimeout(1500) // it saves once a second
  await page.reload()
  await expect((await lists(page)).getByRole("link", { name: /^With Fenir/ })).toBeVisible()
  await expect(await marked(page)).toHaveCount(0)
  const before = reads(server.asked).length
  server.lost = []
  server.down = false
  await page.keyboard.press("Shift")
  await expect.poll(() => reads(server.asked).length, { timeout: 12_000 }).toBeGreaterThan(before)
})

test("whoever comes back to a window they left has read what is in it", { tag: "@chat.read" }, async ({ page, open }) => {
  await page.clock.install()
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  await page.clock.runFor(61_000)
  server.tell(...answer(1))
  await expect(async () => { await page.clock.runFor(100); await expect(answers(page).last()).toContainText("Answer 1", { timeout: 100 }) }).toPass()
  expect(reads(server.asked).length).toBe(1)
  await page.evaluate(() => dispatchEvent(new Event("focus")))
  await expect(async () => { await page.clock.runFor(100); expect(reads(server.asked).length).toBe(2) }).toPass()
})

test("a read that the server refuses isn't sent again and again", { tag: "@chat.read" }, async ({ page, open }) => {
  let asked = 0
  await page.route("**/v1/chats/*/read", (r) => { asked++; return r.fulfill({ status: 404, json: { error: "not found" } }) })
  await open("first-chat", inChat)
  await expect.poll(() => asked).toBe(1)
  await page.waitForTimeout(700)
  expect(asked).toBe(1)
})

test("an answer is read while another chat keeps changing", { tag: "@chat.read" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  const { chat } = answer(1)[0]
  let n = 2000
  const busy = setInterval(() => server.tell({ kind: "chat", chat: { ...chat, id: "chat-9", title: "Elsewhere", n: n++, doing: "writing", ended: null, answered: null } }), 4)
  try {
    server.tell(...answer(1))
    await expect.poll(() => reads(server.asked).length, { timeout: 3000 }).toBe(2)
  } finally { clearInterval(busy) }
})

test("an answer behind the profile on a phone isn't read until that is closed", { tag: "@chat.read" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const server = await open("first-chat", inChat)
  await expect.poll(() => reads(server.asked).length).toBe(1)
  await page.getByRole("button", { name: "Profile" }).click()
  await expect(page.locator("main")).toHaveAttribute("inert", "")
  server.tell(...answer(1))
  await expect(answers(page).last()).toContainText("Answer 1")
  await page.waitForTimeout(300)
  expect(reads(server.asked).length).toBe(1)
  await page.getByRole("button", { name: "Close the profile" }).click()
  await expect(page.locator("main")).not.toHaveAttribute("inert", "")
  await expect.poll(() => reads(server.asked).length).toBe(2)
})

test("what was read without a connection is told even if the saved copy takes long to open", { tag: "@chat.read" }, async ({ page, open }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("busy")) return
    const r = indexedDB.open("fenir"), until = Date.now() + 2000
    r.onsuccess = () => { // nobody else gets at it while this one goes on
      const t = r.result.transaction("saved", "readwrite"), s = t.objectStore("saved"), on = () => { if (Date.now() < until) s.get("head").onsuccess = on }
      t.oncomplete = () => r.result.close()
      on()
    }
  })
  const server = await open("first-chat", { ...inChat, path: "/chats" })
  server.lost = ["PUT .*"]
  await (await lists(page)).getByRole("link", { name: /New answer$/ }).click()
  await expect.poll(() => reads(server.asked).length).toBeGreaterThan(0)
  await page.waitForTimeout(1500) // it saves once a second
  await page.evaluate(() => sessionStorage.setItem("busy", "1"))
  await page.goto(`${server.url}/settings/look`)
  const before = reads(server.asked).length
  server.lost = []
  await expect.poll(() => reads(server.asked).length, { timeout: 8000 }).toBeGreaterThan(before)
})
