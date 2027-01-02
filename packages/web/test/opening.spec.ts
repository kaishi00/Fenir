import { button, expect, test } from "./app.ts"
import { welcome } from "./welcome.ts"

const first = { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-1" }

test("the first chat offers what is left to do, each opens in place, and all of it can be put away", { tag: "@account.first-chat" }, async ({ page, open }) => {
  const asked = await welcome(page)
  await open("first-chat", first)
  await expect(page.getByRole("heading", { name: "Hello, Ana" })).toBeVisible()
  const phone = page.getByRole("button", { name: /^Use Fenir on your phone/ })
  await phone.click()
  await expect(page.getByRole("img", { name: "The code for your phone" })).toBeVisible()
  await expect(page.getByText("http://192.168.1.20:8420")).toBeVisible() // this page's own opens on this computer only
  await phone.click()
  await expect(page.getByRole("img", { name: "The code for your phone" })).toHaveCount(0)
  await page.getByRole("button", { name: /^Search the web/ }).click()
  await expect(page.getByText(/^Parallel gets what a bot searches for/)).toBeVisible() // before it is on
  await expect(page.getByRole("link", { name: /^Invite someone/ })).toHaveAttribute("href", "/settings/people")
  await button(page, "Put this away").click()
  await expect(page.getByRole("heading", { name: "Hello, Ana" })).toHaveCount(0)
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused()
  expect(asked).toEqual([{ on: false }])
})

test("another chat has none of it, nor does the first one once nothing is left", { tag: "@account.first-chat" }, async ({ page, open }) => {
  await welcome(page)
  await open("first-chat", { ...first, path: "/chat/chat-2" })
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Hello, Ana" })).toHaveCount(0)
  await welcome(page, [])
  await page.goto(new URL("/chat/chat-1", page.url()).href)
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Hello, Ana" })).toHaveCount(0)
})

test("on a short screen it is read from its top, and a phone gets no address that only answers over HTTPS", { tag: "@account.first-chat" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 420 })
  await welcome(page)
  await page.route("**/v1/away", (r) => r.fulfill({ json: { way: "address", key: null, relay: null, address: "https://fenir.test", at: [], up: false, trouble: null, ready: false, home: ["http://192.168.1.20:8420"], onlyHttps: true } }))
  await open("first-chat", first)
  await expect(page.getByRole("heading", { name: "Hello, Ana" })).toBeInViewport()
  await page.getByRole("button", { name: /^Use Fenir on your phone/ }).click()
  await expect(page.getByText("https://fenir.test", { exact: true })).toBeVisible()
  await expect(page.getByText("http://192.168.1.20:8420")).toHaveCount(0)
})
