// How large everything is, how large the words are, and how wide a chat gets.
import type { Page } from "@playwright/test"
import { button, expect, settings, tab, test } from "./app.ts"
import * as drawn from "./drawn.ts"

const bots = { signedIn: true, after: "DELETE /v1/chats/chat-2" }, wide = { width: 2560, height: 1440 }
const width = async (page: Page, of: string) => Math.round((await page.locator(of).first().boundingBox())!.width)
const choose = (page: Page, what: "Everything" | "Text", size: string) => page.getByLabel(`Size: ${what}`).selectOption(size)
const appearance = async (page: Page) => { await settings(page).click(); await tab(page, "Appearance").click() }

test("everything gets larger, stays so, and what is dragged or opened is where the pointer is", { tag: "@app.size" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no edges to drag")
  await page.setViewportSize(wide)
  await open("bots", bots)
  await appearance(page)
  await choose(page, "Everything", "150")
  await expect.poll(() => width(page, "nav.list")).toBe(378)
  await page.reload()
  await expect.poll(() => width(page, "nav.list")).toBe(378)
  const at = (await page.getByRole("separator", { name: "Width of the list" }).boundingBox())!, x = at.x + at.width / 2
  await page.mouse.move(x, 700)
  await page.mouse.down()
  await page.mouse.move(x + 90, 700, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => width(page, "nav.list")).toBe(468)
  // What a button opens is beside it, and in the window.
  const why = button(page, "More about “Everything”")
  await why.click()
  const pop = (await page.getByRole("dialog", { name: "Everything" }).boundingBox())!, by = (await why.boundingBox())!
  expect(Math.abs(pop.x - by.x)).toBeLessThan(20)
  expect(Math.min(Math.abs(pop.y + pop.height - by.y), Math.abs(pop.y - by.y - by.height))).toBeLessThan(20)
  await page.keyboard.press("Escape")
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Kiko/ }).first().click({ button: "right" })
  const menu = (await page.getByRole("menu").boundingBox())!, row = (await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Kiko/ }).first().boundingBox())!
  expect(Math.abs(menu.y - row.y - row.height)).toBeLessThan(20)
  // The search is in the window too, whatever its height is measured in.
  await page.keyboard.press("Escape")
  await page.keyboard.press("Control+k")
  const finder = async () => (await page.getByRole("dialog").boundingBox())!
  await expect.poll(async () => (await finder()).width).toBe(840) // it grows into it
  const { x: left } = await finder()
  expect(Math.round(left + 420)).toBe(1280)
})

test("a window only gets what it has room for, and says so", { tag: "@app.size" }, async ({ page, open }, { project }) => {
  await open("bots", bots)
  await appearance(page)
  if (project.name !== "phone") await page.setViewportSize({ width: 700, height: 900 })
  await choose(page, "Everything", "300")
  await expect(page.getByText(/^This window has room for/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const real = () => page.evaluate(() => Number(document.documentElement.style.zoom))
  expect(await real()).toBeCloseTo(project.name === "phone" ? 390 / 320 : 700 / 320, 3)
  if (project.name === "phone") return
  // A wider one never makes it smaller. What is left is as narrow as a phone, and looks like one.
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(real).toBe(3)
  await expect(page.getByText(/^This window has room for/)).toHaveCount(0)
  await expect(page.locator("nav.list")).toBeHidden()
  await expect(page.locator(".bar")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.reload()
  await expect(page.locator(".bar")).toBeVisible()
  await page.setViewportSize(wide)
  await expect(page.locator("nav.list")).toBeVisible()
  await expect(page.locator(".bar")).toBeHidden()
})

test("only the words get larger", { tag: "@app.size" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no list beside the page")
  await open("bots", bots)
  await appearance(page)
  const heading = page.getByRole("heading", { name: "Appearance" }), font = () => heading.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)), before = await font()
  await choose(page, "Text", "150")
  expect(await font()).toBe(before * 1.5)
  expect(await width(page, "nav.list")).toBe(252)
})

test("a chat follows its window, and can be narrow or take all of it", { tag: "@app.size" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it always takes all of it there")
  const server = await open("first-chat", { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" })
  drawn.says(server, `${"These are many words in one line. ".repeat(60)}\n\n${drawn.code}`)
  const line = () => width(page, ".written > p"), code = () => width(page, ".written .code")
  await expect(page.locator(".written .code")).toBeVisible()
  await page.setViewportSize(wide)
  await expect.poll(line).toBe(896)
  await expect.poll(code).toBe(1064)
  for (const [name, lines, codes] of [["Full", 2252, 2252], ["Narrow", 673, 724]] as const) {
    await appearance(page)
    await page.getByRole("radio", { name, exact: true }).click()
    await page.goBack()
    await page.goBack()
    // 68 letters are not as wide in every system's fonts.
    await expect.poll(async () => Math.abs(await line() - lines)).toBeLessThan(name === "Full" ? 1 : 20)
    await expect.poll(code).toBe(codes)
  }
})

test("a browser that gives places in the app's pixels still has the pointer where it is", { tag: "@app.size" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no edges to drag")
  await page.setViewportSize(wide)
  // As Safari did until 26.4: a rect is in the app's pixels, and the pointer in the window's.
  await page.addInitScript(() => {
    const real = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function () { const r = real.call(this), z = Number(document.documentElement.style.zoom) || 1; return new DOMRect(r.x / z, r.y / z, r.width / z, r.height / z) }
  })
  await open("bots", bots)
  await appearance(page)
  await choose(page, "Everything", "150")
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>("nav.list")!.offsetWidth)).toBe(252)
  await page.mouse.move(378, 700)
  await page.mouse.down()
  await page.mouse.move(378 + 90, 700, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>("nav.list")!.offsetWidth)).toBe(312)
})

test("a size chosen in another window counts here too", { tag: "@app.size" }, async ({ page, open, context }) => {
  const server = await open("bots", bots)
  await appearance(page)
  const other = await context.newPage()
  await other.goto(new URL("/icon.svg", server.url).href) // only for what it keeps
  await other.evaluate(() => { const name = Object.keys(localStorage).find((k) => k.startsWith("fenir.size.")) ?? `fenir.size.${JSON.parse(localStorage.getItem("fenir.me")!).person}`; localStorage.setItem(name, JSON.stringify({ all: 110, text: 100, chat: "room" })) })
  await expect(page.getByLabel("Size: Everything")).toHaveValue("110")
  await choose(page, "Text", "125")
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("fenir.sized")!))
  expect(saved).toEqual({ all: 110, text: 125, chat: "room" })
})
