// A window without a title bar: the page goes up to the top edge. No browser can be told here to hide it, so the system's buttons are made up.
import type { Page } from "@playwright/test"
import { atHome, box, button, expect, test } from "./app.ts"

const high = 33, inChat = { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }
const color = (page: Page) => page.evaluate(() => document.querySelector<HTMLMetaElement>("meta[name=theme-color]")?.content)
const of = (page: Page, name: string, on = ":root") => page.evaluate(([name, on]) => { const e = document.querySelector(on!)!.appendChild(document.createElement("i")); e.style.color = `var(${name})`; e.style.transition = "none"; const c = getComputedStyle(e).color; e.remove(); return c }, [name, on])
/** What can be pressed and reaches into the strip that moves the window. */
const under = (page: Page) => page.evaluate((high) => [...document.querySelectorAll<HTMLElement>("a, button, input, textarea, [role=tab]")].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility({ visibilityProperty: true }) && r.width > 1 && r.bottom > 0 && r.right > 0 && r.left < innerWidth && r.top < high - 1 && !e.closest("[inert]") }).map((e) => e.ariaLabel || e.textContent || e.className), high)
const shows = process.env.SHOTS ? async (page: Page, name: string) => { await page.waitForTimeout(700); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) } : async () => {}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((high) => {
    Object.defineProperty(navigator, "windowControlsOverlay", { value: Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - 140, high) }) })
    document.addEventListener("DOMContentLoaded", () => document.documentElement.style.setProperty("--over", `${high}px`))
  }, high)
})

test("the bot's header goes up to the top edge, and the system's buttons stand on the color that is there", async ({ page, open }, info) => {
  await open("first-chat", inChat)
  const head = page.locator(".page .top.its")
  await expect(head).toBeVisible()
  await expect.poll(async () => await color(page) === await of(page, "--c", ".page .top.its")).toBe(true)
  expect((await head.boundingBox())!.y).toBe(0)
  expect(await under(page)).toEqual([])
  await shows(page, `chat-${info.project.name}`)
  await button(page, "Profile").click()
  await expect(page.locator(".side").getByRole("button", { name: "Close the profile" })).toBeVisible()
  await expect.poll(() => under(page)).toEqual([])
  await shows(page, `profile-${info.project.name}`)
  await page.goto(new URL("/", page.url()).href)
  await expect(page.getByRole("heading", { name: atHome })).toBeVisible()
  await expect.poll(async () => await color(page) === await of(page, "--bg")).toBe(true)
  expect(await under(page)).toEqual([])
  await shows(page, `home-${info.project.name}`)
  for (const path of ["/settings", "/settings/look", "/files", "/inbox", "/bot/new"]) {
    await page.goto(new URL(path, page.url()).href)
    await expect(page.getByRole("heading").first()).toBeVisible()
    expect(await under(page), path).toEqual([])
    await shows(page, `${path.replaceAll("/", "-").slice(1)}-${info.project.name}`)
  }
})

test("with tabs the strip is over them, and the page's own color lies there", async ({ page, open }, info) => {
  test.skip(info.project.name === "phone", "there are no tabs on a phone")
  await open("first-chat", inChat)
  await expect(box(page)).toBeVisible()
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Files" }).click({ modifiers: ["Control"] })
  await expect(page.getByRole("tab")).toHaveCount(2)
  await expect.poll(async () => await color(page) === await of(page, "--bg")).toBe(true)
  expect(await under(page)).toEqual([])
  await page.getByRole("tab").first().click()
  await button(page, "Profile").click()
  await expect(button(page, "Close the profile")).toBeVisible()
  await expect.poll(() => under(page)).toEqual([])
  await shows(page, "tabs")
})

test("what scrolls in the settings stays under the strip, where it can be pressed", async ({ page, open }, info) => {
  await open("first-chat", { ...inChat, path: "/settings/look" })
  for (const [path, of] of [["/settings", ".set-list"], ["/settings/look", ".scroll"]] as const) {
    await page.goto(new URL(path, page.url()).href)
    await page.setViewportSize({ width: info.project.name === "phone" ? 390 : 1100, height: 420 })
    await expect(page.getByRole("heading").first()).toBeVisible()
    const e = page.locator(info.project.name === "phone" ? ".scroll" : of)
    await e.evaluate((e) => { e.scrollTop = 200 })
    expect(await e.evaluate((e) => e.scrollTop)).toBeGreaterThan(50)
    expect((await e.boundingBox())!.y).toBeGreaterThanOrEqual(high) // what is scrolled away is cut off there
  }
})

test("getting in leaves the strip free too", async ({ page, open }, info) => {
  await open("set-up")
  await expect(page.getByRole("heading", { name: "This Fenir is new" })).toBeVisible()
  await expect.poll(async () => await color(page) === await of(page, "--bg")).toBe(true)
  expect(await under(page)).toEqual([])
  await shows(page, `gate-${info.project.name}`)
})

test("in a normal browser tab nothing is moved, and no color is told", async ({ page, open }) => {
  await page.addInitScript(() => { Object.defineProperty((navigator as any).windowControlsOverlay, "visible", { value: false }); document.addEventListener("DOMContentLoaded", () => document.documentElement.style.removeProperty("--over")) })
  await open("first-chat", inChat)
  await expect(box(page)).toBeVisible()
  expect((await page.locator(".page .top.its").boundingBox())!.height).toBe(72)
  expect(await color(page)).toBeUndefined()
})
