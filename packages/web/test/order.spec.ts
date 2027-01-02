// The order of the bots, as the person puts them.
import type { Page } from "@playwright/test"
import { expect, lists, test } from "./app.ts"

const there = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" } as const
type Bots = { id: string; n: number; place?: number }[]
/** The server as it would be: it keeps the order, and gives it to whoever asks. */
async function keeps(page: Page) {
  const s = { order: [] as string[], asked: [] as string[][], off: false }
  await page.route("**/v1/bots", async (r) => { if (r.request().method() !== "GET") return r.fallback(); const a = await r.fetch(), { bots } = await a.json() as { bots: Bots }; await r.fulfill({ response: a, json: { bots: placed(bots) } }) })
  const placed = (bots: Bots) => bots.map((b) => (s.order.includes(b.id) ? { ...b, n: b.n + 1000 + s.asked.length, place: s.order.indexOf(b.id) } : b))
  await page.route("**/v1/bots/order", async (r) => {
    if (s.off) return r.abort()
    s.order = r.request().postDataJSON().bots
    s.asked.push(s.order)
    const { bots } = await (await r.fetch({ url: new URL("/v1/bots", r.request().url()).href, method: "GET", postData: "" })).json() as { bots: Bots }
    await r.fulfill({ json: { bots: placed(bots) } })
  })
  return s
}
const rows = (page: Page) => page.locator("li[data-bot] b:visible")
const row = (page: Page, name: string) => page.locator("li[data-bot]:visible").filter({ hasText: name })

for (const all of [100, 150]) test(`a bot is dragged to another place in the list, which stays after a reload${all === 100 ? "" : ", also where everything is larger"}`, { tag: "@bot.order" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there a finger holds it")
  const server = await keeps(page)
  await open("bots", there)
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  if (all !== 100) {
    await page.evaluate((all) => localStorage.setItem(`fenir.size.${JSON.parse(localStorage.getItem("fenir.me")!).person}`, JSON.stringify({ all, text: 100, chat: "room" })), all)
    await page.reload()
    await expect.poll(() => page.evaluate(() => document.documentElement.style.zoom)).toBe("1.5")
  }
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  const to = (await row(page, "Fenir").boundingBox())!
  // A browser says that something is over a place again and again. Here it does so only when the mouse moves.
  const at = to.y + to.height / 2, over = async () => { await page.mouse.move(to.x + 60, at + 4, { steps: 6 }); for (const y of [0, -2, -5]) await page.mouse.move(to.x + 60, at + y) }
  await row(page, "Kiko").hover()
  await page.mouse.down()
  await over()
  // It shows where it would stand, and going elsewhere takes that back.
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await page.mouse.move(900, 300, { steps: 4 })
  for (const x of [902, 904, 906]) await page.mouse.move(x, 300)
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  await over()
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await page.mouse.up()
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await expect.poll(() => server.asked.length).toBe(1)
  await expect(page.locator("main > .page")).toHaveCount(1) // nothing opened
  await page.reload()
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
})

test("with the keyboard and from its menu, and a screen reader says where it is", { tag: "@bot.order" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "there is no keyboard")
  const server = await keeps(page)
  await open("bots", there)
  await row(page, "Kiko").locator("a").focus()
  await page.keyboard.press("Alt+Shift+ArrowUp")
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await expect(row(page, "Kiko").locator("a")).toBeFocused()
  await expect(page.getByText("Kiko is now 1 of 2.")).toBeAttached()
  await page.keyboard.press("Alt+Shift+ArrowUp") // no further
  await expect.poll(() => server.asked.length).toBe(1)
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem", { name: /^Move up/ })).toHaveAttribute("aria-disabled", "true")
  await page.getByRole("menuitem", { name: /^Move down/ }).click()
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  await expect(page.getByRole("button", { name: "Open or move Kiko" })).toBeFocused()
  // In a text these keys are for its words.
  await page.getByLabel("Message", { exact: true }).focus()
  await page.keyboard.press("Alt+Shift+ArrowUp")
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  expect(server.asked).toHaveLength(2)
})

test("a finger holds one and moves it, and its chat doesn't open", { tag: "@bot.order" }, async ({ page, open }, { project }) => {
  test.skip(project.name !== "phone", "there it is dragged")
  const server = await keeps(page)
  await open("bots", { ...there, path: "/chats" })
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  const touch = await page.context().newCDPSession(page), from = (await row(page, "Fenir").boundingBox())!, to = (await row(page, "Kiko").boundingBox())!
  const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x: from.x + 80, y }] })
  // One that only passes over it scrolls.
  await send("touchStart", from.y + 20)
  await send("touchMove", to.y + 20)
  await send("touchEnd")
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
  await send("touchStart", from.y + 20)
  await expect(page.locator("li[data-held=finger]:visible")).toHaveCount(1)
  for (let i = 1; i <= 5; i++) await send("touchMove", from.y + 20 + (to.y - from.y) * i / 5)
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await send("touchEnd")
  await expect(page.locator("li[data-held]")).toHaveCount(0)
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  expect(new URL(page.url()).pathname).toBe("/chats")
  await expect.poll(() => server.asked.length).toBe(1)
  // The button does it too, for whoever can't hold it.
  await page.getByRole("button", { name: "Open or move Fenir" }).click()
  await expect(page.getByRole("menuitem")).toHaveText(["Open", "Move up", "Move down"])
  await page.getByRole("menuitem", { name: "Move up" }).click()
  await expect(rows(page)).toHaveText(["Fenir", "Kiko"])
})

test("without a connection it stays as it was put, also after a reload, and goes out later", { tag: "@bot.order" }, async ({ page, open }) => {
  const server = await keeps(page)
  await open("bots", there)
  const all = await lists(page)
  server.off = true
  await all.getByRole("button", { name: "Open or move Kiko" }).click()
  await page.getByRole("menuitem", { name: /^Move up/ }).click()
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  await page.reload()
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
  expect(server.asked).toHaveLength(0)
  server.off = false
  await expect.poll(() => server.asked.length, { timeout: 15_000 }).toBeGreaterThan(0)
  await expect(rows(page)).toHaveText(["Kiko", "Fenir"])
})
