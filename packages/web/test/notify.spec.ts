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

test("while a browser is being set up, no push of someone before comes in between", async ({ page, open }) => {
  await browser(page)
  await open("sign-in", account)
  await tell(page).click()
  await expect(button(page, "Send a test")).toBeVisible()
  // The worker takes turns by this lock, and lets go of a subscription that is nobody's.
  expect(await page.evaluate(() => (window as unknown as { held: string[] }).held)).toContain("fenir.notices")
})

const leave = async (page: Page) => { await button(page, "Sign out").click(); await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible() }
const subscribed = (page: Page) => page.evaluate(async () => await (await navigator.serviceWorker.getRegistration())!.pushManager.getSubscription() !== null)
/** The server's key comes only when the test says so. */
async function slowKey(page: Page) {
  const held = Promise.withResolvers<void>(), asked = Promise.withResolvers<void>()
  await page.route("**/v1/notices/key", async (r) => { asked.resolve(); await held.promise; await r.fallback() })
  return { asked: asked.promise, come: () => held.resolve() }
}

test("setting up for someone who has left by now takes nothing from whoever came next", async ({ page, open }) => {
  await browser(page)
  const key = await slowKey(page)
  await open("sign-in", account)
  await tell(page).click()
  await key.asked
  await leave(page)
  // What the next person has turned on meanwhile.
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.pushManager.subscribe() })
  key.come()
  await page.waitForTimeout(300)
  expect(await subscribed(page)).toBe(true)
})

test("whoever leaves while the browser is being set up is never written down in it", async ({ page, open }) => {
  await browser(page)
  await page.addInitScript(() => {
    const w = window as unknown as { wrote: string[]; slow: Promise<void>; come: () => void }, set = Storage.prototype.setItem
    w.wrote = []
    w.slow = new Promise((done) => { w.come = done })
    Storage.prototype.setItem = function (k, v) { w.wrote.push(k); set.call(this, k, v) }
  })
  await open("sign-in", account)
  await tell(page).click()
  await expect.poll(() => page.evaluate(() => "held" in window)).toBe(true)
  await leave(page)
  await page.evaluate(() => (window as unknown as { come: () => void }).come())
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { wrote: string[] }).wrote)).not.toContain("fenir.notices")
  expect(await subscribed(page)).toBe(false)
})

test("a check of the subscription that ends after someone has left sets nothing up again", async ({ page, open }) => {
  const asked = await browser(page, { permission: "granted" })
  await open("sign-in", account)
  await tell(page).click()
  await expect(button(page, "Send a test")).toBeVisible()
  const key = await slowKey(page), before = asked.length
  await page.reload() // the stand-in has lost its subscription by then, as browsers do now and then
  await key.asked
  await leave(page)
  key.come()
  await page.waitForTimeout(300)
  expect(asked.slice(before).filter((a) => a.startsWith("PUT"))).toEqual([])
  expect(await subscribed(page)).toBe(false)
})

test("a change to the preview that ends after someone has left doesn't bring them back", async ({ page, open }) => {
  await browser(page, { permission: "granted" })
  await open("sign-in", account)
  await tell(page).click()
  await expect(preview(page)).toBeChecked()
  // What the browser says of its subscription was so when it was asked, and comes late.
  await page.evaluate(async () => {
    const m = (await navigator.serviceWorker.getRegistration())!.pushManager, get = m.getSubscription, was = await get(), w = window as unknown as { come: () => void }
    m.getSubscription = () => { m.getSubscription = get; return new Promise((done) => { w.come = () => done(was) }) }
  })
  await preview(page).click()
  await expect.poll(() => page.evaluate(() => "come" in window)).toBe(true)
  await leave(page)
  await page.evaluate(() => { localStorage.setItem("fenir.notices", "next"); (window as unknown as { come: () => void }).come() })
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => localStorage.getItem("fenir.notices"))).toBe("next") // what the next person has written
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
  await expect(page.getByRole("alert").filter({ hasText: "No room for another device." })).toBeVisible()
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

test("a browser that can't be set up says so, and can be tried again", async ({ page, open }) => {
  const asked = await browser(page, { without: "worker" })
  await open("sign-in", account)
  for (let time = 1; time <= 2; time++) {
    await tell(page).click()
    await expect(page.getByRole("alert").filter({ hasText: "couldn’t get this browser ready" })).toBeVisible()
    await expect(tell(page)).toHaveAttribute("aria-disabled", "false")
  }
  await expect(tell(page)).not.toBeChecked()
  expect(asked).toEqual([])
})

test("whoever allows notifications in the browser and comes back finds the switch", async ({ page, open }) => {
  await browser(page, { permission: "denied" })
  await open("sign-in", account)
  await expect(page.getByText("Notifications from Fenir are blocked in this browser.")).toBeVisible()
  await page.evaluate(() => { (Notification as unknown as { permission: string }).permission = "default"; dispatchEvent(new Event("focus")) })
  await expect(tell(page)).toBeVisible()
})

test("a change that got no answer is told again the next time, as the screen shows it", async ({ page, open }) => {
  const asked = await browser(page, { permission: "granted" })
  await open("sign-in", account)
  await tell(page).click()
  await expect(preview(page)).toBeChecked()
  await preview(page).click()
  await expect(preview(page)).not.toBeChecked()
  await expect(preview(page)).toHaveAttribute("aria-disabled", "false")
  // The server gets this one, and its answer is lost.
  await page.route("**/v1/notices/device", (r) => r.abort())
  await preview(page).click()
  await expect(page.getByRole("alert").filter({ hasText: "no connection" })).toBeVisible()
  await expect(preview(page)).not.toBeChecked()
  await page.unroute("**/v1/notices/device")
  const before = asked.length
  await page.reload()
  await expect.poll(() => asked.slice(before)).toContain("PUT /v1/notices/device false")
  await expect(preview(page)).not.toBeChecked()
})

test("turning it on that was cut off is finished the next time", async ({ page, open }) => {
  const asked = await browser(page, { permission: "granted" })
  await open("sign-in", account)
  await tell(page).click()
  await expect(button(page, "Send a test")).toBeVisible()
  const puts = () => asked.filter((a) => a === "PUT /v1/notices/device true").length
  await page.reload()
  await expect(tell(page)).toBeChecked()
  await page.waitForTimeout(300)
  expect(puts()).toBe(1) // the server knows
  // As it is until the server has answered.
  await page.evaluate(() => localStorage.setItem("fenir.notices", JSON.stringify({ ...JSON.parse(localStorage.getItem("fenir.notices")!), session: "", endpoint: "" })))
  await page.reload()
  await expect.poll(puts).toBe(2)
  await expect(tell(page)).toBeChecked()
})
