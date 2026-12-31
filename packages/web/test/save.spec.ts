// Downloads where Fenir is on the home screen of an iPhone: there a link would open the file in the app's place, with no way back.
import type { Page } from "@playwright/test"
import { button, expect, test } from "./app.ts"

type Shared = { shared: { name: string; type: string; text: string }[]; answers: string[] }
/** As Safari does there. `answers`: how the sheet ends each time, by the name of its error. */
const homeScreen = (page: Page, ...answers: string[]) => page.addInitScript((answers) => {
  const w = Object.assign(window as unknown as Shared, { shared: [], answers })
  Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148" })
  Object.defineProperty(navigator, "standalone", { value: false, configurable: true }) // it can say so on the home screen too
  Object.defineProperty(navigator, "canShare", { configurable: true, value: ({ files }: { files: File[] }) => files.every((f) => !f.name.endsWith(".md") || f.name.startsWith("fenir")) })
  Object.defineProperty(navigator, "share", { configurable: true, value: async ({ files: [f] }: { files: File[] }) => { const no = w.answers.shift(); if (no) throw new DOMException("No", no); w.shared.push({ name: f!.name, type: f!.type, text: await f!.text() }) } })
}, answers)
const shared = (page: Page) => page.evaluate(() => (window as unknown as Shared).shared)
const content = (page: Page, r: Parameters<Page["route"]>[1] = (x) => x.fulfill({ body: "Sow the beans", headers: { "content-type": "text/plain", "content-disposition": "attachment" } })) => page.route("**/v1/files/*/content", r)
const filesPage = { signedIn: true, after: "PUT /v1/space", path: "/files" }
const list = "Shopping list for the weekend and the days after it.md"
const box = (page: Page, name = "garden.txt") => page.getByRole("dialog", { name })
const download = (page: Page, name = "garden.txt") => page.getByRole("link", { name: `Download ${name}` })

test("on an iPhone's home screen a download goes to the phone's own sheet, and the app stays", { tag: "@file.read" }, async ({ page, open }) => {
  await homeScreen(page, "", "NotAllowedError", "AbortError")
  await content(page)
  await open("files", filesPage)
  const at = page.url()
  await download(page).click()
  await expect.poll(() => shared(page)).toEqual([{ name: "garden.txt", type: "text/plain", text: "Sow the beans" }])
  await expect(box(page)).toHaveCount(0)
  // One that took long needs another press. Whoever closes the sheet is back where they were.
  await download(page).click()
  await expect(box(page)).toContainText("It’s here.")
  await button(page, "Save or open").click()
  await expect(box(page)).toHaveCount(0)
  await expect(download(page)).toBeFocused()
  expect([page.url(), (await shared(page)).length]).toEqual([at, 1])
})

test("a download there says that it is on its way, can be canceled, and says what went wrong", async ({ page, open }) => {
  await homeScreen(page)
  let go!: () => void
  const wait = new Promise<void>((r) => { go = r })
  await content(page, async (r) => { await wait; await r.fulfill({ body: "x" }).catch(() => {}) })
  await open("files", filesPage)
  await download(page).click()
  await expect(box(page)).toContainText("Getting it")
  await button(page, "Cancel").click()
  await expect(box(page)).toHaveCount(0)
  go()
  await content(page, (r) => r.fulfill({ status: 404, json: { error: "There is nothing here." } }))
  await download(page).click()
  await expect(box(page).getByRole("alert")).toHaveText("There is nothing here.")
  await page.keyboard.press("Escape")
  await expect(box(page)).toHaveCount(0)
  await content(page)
  await download(page, list).click()
  await expect(box(page, list).getByRole("alert")).toContainText("Open Fenir on a computer")
  await button(page, "Close").click()
  expect(await shared(page)).toEqual([])
})

test("what a bot remembers goes there too", async ({ page, open }) => {
  await homeScreen(page)
  await open("memory", { signedIn: true, after: "POST /v1/bots/bot-1/memory #3", path: "/bot/bot-1/memory" })
  await button(page, "Download to read").click()
  await expect.poll(async () => (await shared(page)).map((f) => f.name)).toEqual(["fenir-memory.md"])
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("an app on the home screen stays where it is, also without a sheet", { tag: "@file.read" }, async ({ page, open }) => {
  await homeScreen(page)
  await page.addInitScript(() => { Object.defineProperty(navigator, "standalone", { value: true }); for (const n of ["share", "canShare"]) Object.defineProperty(navigator, n, { value: undefined }) })
  await content(page)
  await open("files", filesPage)
  const at = page.url()
  await download(page).click()
  await expect(box(page).getByRole("alert")).toContainText("can’t save this kind of file")
  await button(page, "Close").click()
  expect(page.url()).toBe(at)
})

test("in a browser a download stays the browser's", async ({ page, open }) => {
  await open("files", filesPage)
  const taken = page.evaluate(() => new Promise((go) => addEventListener("click", (e) => { go(e.defaultPrevented); e.preventDefault() }, { once: true })))
  await download(page).click()
  expect(await taken).toBe(false)
  await expect(page.getByRole("dialog")).toHaveCount(0)
})
