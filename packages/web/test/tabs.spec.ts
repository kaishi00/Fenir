// Several chats at once: in tabs, and beside each other.
import { button, chat, expect, settings, signOut, test } from "./app.ts"

const four = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" } as const
const tabs = (page: import("@playwright/test").Page, of = 0) => page.locator("main > .page").nth(of).getByRole("tab")
const row = (page: import("@playwright/test").Page, name: RegExp) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name })
const path = (page: import("@playwright/test").Page) => new URL(page.url()).pathname
/** The Bot Chats of the two bots, and a session with each. */
const fenir = /^Fenir/, kiko = /^K?\s?Kiko/, session = /session with Fenir/
test.beforeEach(({}, { project }) => { test.skip(project.name === "phone", "there is one thing at a time") })

test("a chat opens in a tab of its own, each keeps what is written in it, and is never open twice", { tag: "@app.tabs" }, async ({ page, open }) => {
  await open("bots", four)
  await expect(tabs(page)).toHaveCount(0) // with one there is nothing to choose
  await page.getByLabel("Message", { exact: true }).fill("For later")
  await row(page, fenir).click({ modifiers: ["ControlOrMeta"] })
  await expect(tabs(page)).toHaveText([/session with Kiko/, /Fenir/])
  await expect(page.getByRole("tab", { selected: true })).toHaveText(/Fenir/)
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("")
  // A click goes on in the open tab, and what is open already is shown where it is.
  await row(page, kiko).click()
  await expect(tabs(page)).toHaveText([/session with Kiko/, /Kiko/])
  await row(page, /session with Kiko/).click()
  await expect(tabs(page)).toHaveCount(2)
  await expect(tabs(page).first()).toHaveAttribute("aria-selected", "true")
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("For later")
  expect(path(page)).toBe("/chat/chat-4")
  // With the keyboard.
  await tabs(page).first().focus()
  await page.keyboard.press("ArrowRight")
  await expect(tabs(page).nth(1)).toBeFocused()
  await expect(chat(page)).toContainText("With another model")
  await page.keyboard.press("Delete")
  await expect(tabs(page)).toHaveCount(0)
  await expect(chat(page)).toContainText("This is a session with Kiko")
})

test("two chats stand beside each other, each with its own box, and the edge between them moves", { tag: "@app.tabs" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 1440, height: 860 })
  await open("bots", four)
  await row(page, fenir).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Open beside this" }).click()
  const [left, right] = [page.locator("main > .page").first(), page.locator("main > .page").nth(1)]
  await expect(right.getByRole("region", { name: "Chat: Fenir" })).toBeVisible()
  await expect(right.getByLabel("Message in “Fenir”")).toBeFocused()
  await page.keyboard.type("To Fenir")
  await left.getByLabel(/^Message in/).fill("To Kiko")
  expect(path(page)).toBe("/chat/chat-4") // of the one used last
  await expect(right.getByLabel("Message in “Fenir”")).toHaveValue("To Fenir")
  // The list leads to the one used last.
  await row(page, kiko).click()
  await expect(left.getByRole("tab")).toHaveText(/Kiko/)
  await expect(right.getByRole("tab")).toHaveText(/Fenir/)
  const edge = page.getByRole("separator", { name: "Width of “Kiko”" }), wide = async () => Math.round((await left.boundingBox())!.width)
  await expect.poll(wide).toBe(594)
  await edge.focus()
  await page.keyboard.press("ArrowRight")
  await expect.poll(wide).toBe(618)
  await edge.dblclick()
  await expect.poll(wide).toBe(594)
  // What is known about a chat is about the one used last.
  await left.getByRole("button", { name: "Profile" }).click()
  const side = page.getByRole("complementary")
  await expect(side.getByRole("heading", { name: "Kiko", exact: true })).toBeVisible()
  await right.getByLabel(/^Message in/).click()
  await expect(side.getByRole("heading", { name: "Fenir", exact: true })).toBeVisible()
  // With little room it lies over them.
  await page.setViewportSize({ width: 900, height: 800 })
  await expect.poll(wide).toBeGreaterThan(330)
  await expect(button(page, "Close the profile")).toBeInViewport()
  await button(page, "Close the profile").click()
  await right.getByTitle("Close “Fenir”").click()
  await expect(page.locator("main > .page")).toHaveCount(1)
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("")
})

test("a chat is dragged to the other half, and onto the tabs", { tag: "@app.tabs" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 1440, height: 860 })
  await open("bots", four)
  await row(page, fenir).dragTo(page.locator("main"), { targetPosition: { x: 1100, y: 400 } })
  await expect(tabs(page, 1)).toHaveText([/Fenir/])
  await row(page, session).dragTo(page.locator(".tabs").nth(1))
  await expect(tabs(page, 1)).toHaveCount(2)
  await tabs(page, 1).first().dragTo(tabs(page).first(), { targetPosition: { x: 4, y: 10 } })
  await expect(tabs(page)).toHaveCount(2)
  await expect(tabs(page, 1)).toHaveCount(1)
  await expect(page.locator(".drop-zone, .drop-line")).toHaveCount(0)
})

test("loading the page again keeps what was open, and nobody who comes after sees it", { tag: "@app.tabs" }, async ({ page, open }) => {
  await open("bots", four)
  await page.route("**/v1/sign-in", (r) => r.fulfill({ json: {} }))
  await row(page, fenir).click({ modifiers: ["ControlOrMeta"] })
  await button(page, "Open something beside this").click()
  await page.getByRole("menuitem", { name: "Files" }).click()
  await expect(tabs(page, 1)).toHaveText([/Files/])
  await page.reload()
  await expect(tabs(page)).toHaveText([/session with Kiko/, /Fenir/])
  await expect(tabs(page, 1)).toHaveText([/Files/])
  await expect(page.locator(".page[data-on]").getByRole("tab", { selected: true })).toHaveText(/Files/)
  await settings(page).click()
  await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
  const ben = { person: "person-2", name: "Ben", role: "member", space: "space-2", session: "session-2" }
  await page.route("**/v1/me", (r) => r.fulfill({ json: ben }))
  await page.getByRole("main").getByRole("button").last().click() // someone else
  await page.getByLabel("Name").fill("Ben")
  await page.getByLabel("Password", { exact: true }).fill("Ben's own password")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("navigation", { name: "Main" })).toContainText("Ben")
  await expect(page.getByRole("tab")).toHaveCount(0)
  await expect(page.locator("main > .page")).toHaveCount(1)
})

test("another tab doesn't lose where one was reading", { tag: "@app.tabs" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 1100, height: 420 })
  await open("bots", { ...four, path: "/chat/chat-1" })
  const region = chat(page), top = () => region.evaluate((e) => e.scrollTop)
  await expect(region).toContainText("The Bot Chat goes on")
  await expect.poll(top).toBeGreaterThan(40)
  await region.evaluate((e) => { e.scrollTop = 30 })
  await expect.poll(top).toBe(30)
  await page.waitForTimeout(100) // its scroll event comes with the next picture
  await row(page, kiko).click({ modifiers: ["ControlOrMeta"] })
  await expect(region).toContainText("With another model")
  await tabs(page).first().click()
  await expect(region).toContainText("The Bot Chat goes on")
  await expect.poll(top).toBe(30)
})

test("the list that folded for several pages opens when one wants it, and folds again for the next", { tag: "@app.tabs" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 880, height: 800 })
  await open("bots", four)
  const list = async () => (await page.locator("nav.list").boundingBox())!.width, pages = page.locator("main > .page")
  const beside = async (name: RegExp, all: number) => { await row(page, name).click({ button: "right" }); await page.getByRole("menuitem", { name: "Open beside this" }).click(); await expect(pages).toHaveCount(all) }
  await expect.poll(list).toBe(220)
  await beside(fenir, 2)
  await expect.poll(list).toBe(88)
  await page.getByRole("button", { name: "Open the list", exact: true }).click()
  await expect.poll(list).toBe(220)
  await expect(pages).toHaveCount(2)
  await beside(kiko, 3)
  await expect.poll(list).toBe(88)
})

test("more than two stand beside each other, and where they don't fit they go sideways", { tag: "@app.tabs" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 1440, height: 860 })
  await open("bots", four)
  const pages = page.locator("main > .page"), all = page.getByRole("main"), wide = () => pages.evaluateAll((all) => all.map((p) => Math.round(p.getBoundingClientRect().width)))
  for (const name of [fenir, kiko]) { await row(page, name).click({ button: "right" }); await page.getByRole("menuitem", { name: "Open beside this" }).click() }
  await expect(pages).toHaveCount(3)
  await expect(pages.nth(2).getByLabel("Message in “Kiko”")).toBeFocused()
  await expect.poll(wide).toEqual([396, 396, 396])
  const edge = page.getByRole("separator", { name: "Width of “Fenir”" })
  await edge.focus()
  await page.keyboard.press("ArrowRight")
  await expect.poll(wide).toEqual([396, 420, 372])
  await pages.nth(1).getByRole("button", { name: "Open something beside this" }).click()
  await page.getByRole("menuitem", { name: "Files" }).click()
  await expect(pages.nth(2).getByRole("tab")).toHaveText(/Files/)
  await expect.poll(async () => Math.min(...await wide())).toBe(340)
  expect(await all.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  await row(page, kiko).click()
  await expect(pages.nth(3)).toBeInViewport({ ratio: 0.99 })
  await page.reload()
  await expect(pages).toHaveCount(4)
  // One that stands alone in its page is dragged to the side of another.
  await expect(pages.nth(3)).toBeInViewport({ ratio: 0.99 })
  await pages.nth(0).evaluate((e) => e.scrollIntoView())
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect!.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})))) // what just came still moves
  await pages.nth(1).getByRole("tab").dragTo(pages.nth(0), { targetPosition: { x: 20, y: 400 } })
  await expect(pages.nth(0).getByRole("tab")).toHaveText(/Fenir/)
  await expect(pages).toHaveCount(4)
  await pages.nth(0).getByTitle("Close “Fenir”").click()
  await expect(pages).toHaveCount(3)
})
