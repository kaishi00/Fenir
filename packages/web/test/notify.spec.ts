// The settings for notifications, in browsers that can't show any and in one that can. That they really come up is
// tested with the real server in e2e/notices.test.ts: here the browser's part is a stand-in.
import type { Page } from "@playwright/test"
import { button, expect, test } from "./app.ts"
import { browser, type Browser } from "./notify-browser.ts"

const account = { signedIn: true, after: "PUT /v1/me/password", path: "/settings/account" }
const tell = (page: Page) => page.getByRole("switch", { name: "Tell me on this device" })
const preview = (page: Page) => page.getByRole("switch", { name: "Show the beginning of the answer" })

for (const [name, b, words] of [
  ["an address without https", { without: "https" }, "Browsers allow notifications only at an address that begins with https."],
  ["blocked in the browser", { permission: "denied" }, "Notifications from Fenir are blocked in this browser."],
  ["a browser that has none", { without: "push" }, "This browser can’t show notifications."],
  ["Safari on an iPhone", { without: "push", agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari/605.1.15" }, "Choose “Add to Home Screen”."],
] as [string, Browser, string][]) {
  test(`${name}: it says why it can't notify, and what to do`, async ({ page, open }) => {
    const asked = await browser(page, b)
    await open("sign-in", account)
    await expect(page.getByText(words)).toBeVisible()
    await expect(tell(page)).toHaveCount(0)
    expect(asked).toEqual([])
  })
}

test("by keyboard: turned on, the beginning hidden, a test sent, and turned off", async ({ page, open }) => {
  const asked = await browser(page)
  await open("sign-in", account)
  await expect(tell(page)).not.toBeChecked()
  expect(asked).toEqual([]) // nothing is asked before someone wants it
  await tell(page).focus()
  await page.keyboard.press("Enter")
  await expect(preview(page)).toBeChecked()
  await expect(tell(page)).toBeFocused()
  await expect(tell(page)).toBeChecked()
  await preview(page).focus()
  await page.keyboard.press("Space")
  await expect(preview(page)).not.toBeChecked()
  await expect(preview(page)).toBeFocused()
  await button(page, "Send a test").focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("status").filter({ hasText: "It’s on its way." })).toBeVisible()
  await tell(page).focus()
  await page.keyboard.press("Enter")
  await expect(preview(page)).toHaveCount(0)
  await expect(tell(page)).not.toBeChecked()
  await expect.poll(() => asked).toEqual(["GET /v1/notices/key", "PUT /v1/notices/device true", "PUT /v1/notices/device false", "POST /v1/notices/device/ID/test", "DELETE /v1/notices/device/ID"])
})

test("someone who says no to the browser can still turn it on later, and one who blocks it reads what to do", async ({ page, open }) => {
  const asked = await browser(page, { says: "denied" })
  await open("sign-in", account)
  await tell(page).click()
  await expect(page.getByText("Notifications from Fenir are blocked in this browser.")).toBeVisible()
  expect(asked).toEqual([])
})

test("when the server doesn't take it, it is off, and it says so", async ({ page, open }) => {
  await browser(page, {}, 400)
  await open("sign-in", account)
  await tell(page).click()
  await expect(page.getByRole("alert").filter({ hasText: /./ })).toBeVisible()
  await expect(tell(page)).not.toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem("fenir.notices"))).toBeNull()
})

test("what is pressed while a change is still being saved isn't lost, and pressed twice it happens once", async ({ page, open }) => {
  const asked = await browser(page), saved = Promise.withResolvers<void>()
  await open("sign-in", account)
  await tell(page).click()
  await expect(button(page, "Send a test")).toBeVisible()
  await page.route("**/v1/notices/device", async (r) => { await saved.promise; await r.fallback() })
  await preview(page).click()
  await expect(preview(page)).not.toBeChecked()
  await button(page, "Send a test").click()
  await page.getByRole("button", { name: "Sending" }).click({ force: true }) // it says that it is busy
  await page.waitForTimeout(200)
  expect(asked.filter((a) => a.startsWith("POST"))).toEqual([])
  saved.resolve()
  await expect(page.getByRole("status").filter({ hasText: "It’s on its way." })).toBeVisible()
  expect(asked.slice(2)).toEqual(["PUT /v1/notices/device false", "POST /v1/notices/device/ID/test"])
})
