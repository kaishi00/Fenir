// What the models took: counted, estimated and not known, side by side.
import { answers, expect, test } from "./app.ts"

const there = { signedIn: true, after: "POST /v1/chats/chat-2/stop", path: "/settings/tokens" }

test("counted, estimated and unknown tokens stand side by side, and none is shown as zero", { tag: "@tokens.every-request" }, async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12)) // the recording's last day
  const server = await open("tokens", there), main = page.getByRole("main")
  await expect(main.getByText("223 tokens, in 14 days")).toBeVisible()
  const section = (name: string) => main.locator("section").filter({ has: page.getByRole("heading", { name }) })
  await expect(section("By account").getByRole("listitem")).toHaveText(["Stand-in223Nothing reused"])
  await expect(section("Not in the total").getByRole("definition")).toHaveText(["At least about 519", /^Answers without a count/, "1 request, about 304 sent", /^Requests that broke off/])

  await main.getByText("Every day as a table").click()
  await expect(main.getByRole("row")).toHaveText([/^Day/, "TodayNoneNone1 request, about 304 sent", "Yesterday200At least about 519None", "Monday23NoneNone"])
  await expect(main.locator(".usage").getByText(/\b0\b/)).toHaveCount(0)

  const days = main.getByRole("slider", { name: "Tokens a day" })
  await days.press("ArrowLeft")
  await expect(days).toHaveAttribute("aria-valuetext", "Tuesday, January 6: 200 counted; At least about 519 estimated")
  // Everything below is about the day that is picked, until one lets go of it.
  await expect(main.getByText("200 tokens, on Tuesday, January 6")).toBeVisible()
  await expect(section("Not in the total")).not.toContainText("1 request")
  await days.press("Escape")
  await expect(main.getByText("223 tokens, in 14 days")).toBeVisible()
  await days.press("ArrowRight")
  await expect(section("Not in the total")).toContainText("1 request")
  await main.getByRole("radio", { name: "7 days" }).click()
  await expect(main.getByText("223 tokens, in 7 days")).toBeVisible()
  await expect(days).toHaveAttribute("aria-valuemax", "7")

  // An answer that ends while one looks is counted too.
  const asked = () => server.asked.filter((a) => a.startsWith("GET /v1/tokens")).length, before = asked()
  server.tell({ kind: "message", message: { id: "more", chat: "chat-2", n: 9000, created: Date.UTC(2026, 0, 7, 12), from: "model", state: "done", text: "Yes", model: { account: "stand-in", model: "stand-in" } } })
  await expect.poll(asked).toBeGreaterThan(before)
})

test("what was sent splits up by what it was, with how much was reused and what it was for", { tag: "@tokens.where-they-went" }, async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12))
  await open("tokens", there)
  const main = page.getByRole("main"), part = (name: string) => main.locator("section").filter({ has: page.getByRole("heading", { name }) })
  await expect(main.locator(".whole").getByRole("definition")).toHaveText(["40", "183"])
  await expect(part("What was sent").getByRole("listitem")).toHaveText([/^Fenir's own instructions.*55%about 22$/, /^Personality and instructions.*28%about 11$/, /^The conversation.*10%about 4$/, /^Toolsdescriptions 5%5%about 2$/, /^Dates and times.*5%about 2$/])
  await expect(part("What was sent")).toContainText("How it splits up is Fenir's estimate.")
  await expect(part("What it was for").getByRole("listitem")).toHaveText(["Answers in chats223Nothing reused"])
})

test("each answer says what it took, or that nobody knows", { tag: "@tokens.every-request" }, async ({ page, open }) => {
  await open("tokens", { ...there, path: "/chat/chat-2" })
  for (const [i, words] of ["23 tokens", "200 tokens", "at least about", "at least about", "tokens not known"].entries()) await expect(answers(page).nth(i)).toContainText(words)
})

/** What the server would say of each month, as far as it has any. */
const monthly = (all: Record<string, number>) => Object.entries(all).map(([day, n]) => ({ day, account: "stand-in", purpose: "chat", totals: { final: { input: n - 10, output: 10, cached: 0 }, estimated: { input: 0, output: 0, cached: null }, unknown: { requests: 0, input: 0 } }, made: { parts: { chat: n - 10 }, split: n - 10, told: n - 10, thought: 0 } }))

test("all that was ever counted is there by month, back to the first one, and a month sets the whole page", { tag: "@tokens.every-request" }, async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12))
  await page.route(/\/v1\/tokens\?.*by=month/, (r) => r.fulfill({ json: { days: monthly({ "2026-01": 300, "2025-12": 1200, "2025-02": 500, "2023-11": 7000 }) } }))
  const server = await open("tokens", there), main = page.getByRole("main"), months = main.getByRole("slider", { name: "Tokens a month" })
  await expect(main.getByText("223 tokens, in 14 days")).toBeVisible()
  expect(server.asked.filter((a) => a.includes("by=month")), "nobody looked that far back yet").toEqual([])
  await main.getByRole("radio", { name: "12 months" }).click()
  await expect(main.getByText("2,000 tokens, in 12 months")).toBeVisible()
  await expect(months).toHaveAttribute("aria-valuemax", "12")
  await main.getByRole("radio", { name: "All" }).click()
  await expect(main.getByText("9,000 tokens, since November 2023")).toBeVisible()
  await expect(months).toHaveAttribute("aria-valuemax", "27")
  await months.press("Home")
  await expect(months).toHaveAttribute("aria-valuetext", "November 2023: 7,000 counted")
  await expect(main.getByText("7,000 tokens, in November 2023")).toBeVisible()
  await months.press("Escape")
  await main.getByText("Every month as a table").click()
  await expect(main.getByRole("row")).toHaveText([/^Month/, /^January 2026300/, /^December 20251,200/, /^February 2025500/, /^November 20237,000/])
})

test("someone who used nothing lately sees what there was before", async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12))
  await page.route(/\/v1\/tokens\?.*by=month/, (r) => r.fulfill({ json: { days: monthly({ "2025-06": 800 }) } }))
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/tokens" })
  await expect(page.getByText("800 tokens, since June 2025")).toBeVisible()
})

test("without any requests the page says what will be there", async ({ page, open }) => {
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/tokens" })
  await expect(page.getByText("No tokens yet.")).toBeVisible()
})

test("with two accounts of one name each row says what nobody counted for it, and a day without a count says which it is", { tag: "@tokens.every-request" }, async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 7, 12))
  const none = { input: 0, output: 0, cached: null }, made = { told: 0, thought: 0, split: 0, parts: {} }
  const spent = (account: string, totals: object) => ({ day: "2026-01-07", account, purpose: "chat", totals: { final: none, estimated: none, unknown: { requests: 0, input: 0 }, ...totals }, made })
  await page.route("**/v1/tokens?*", (r) => r.fulfill({ json: { days: [spent("gone-1", { estimated: { input: 90, output: 10, cached: null } }), spent("gone-2", { unknown: { requests: 2, input: 50 } })] } }))
  await open("tokens", there)
  const main = page.getByRole("main")
  await expect(main.locator("section").filter({ has: page.getByRole("heading", { name: "By account" }) }).getByRole("listitem")).toHaveText([/^An account that was removedNone countedAt least about 100 estimated$/, /^An account that was removedNone counted2 requests, about 50 sent, not known$/])
  await main.getByRole("slider", { name: "Tokens a day" }).press("ArrowLeft")
  await expect(main.getByText("None counted by a provider on Tuesday, January 6")).toBeVisible()
})
