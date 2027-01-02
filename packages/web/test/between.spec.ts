// What a bot may do in work from another one, in the settings, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { button, expect, test } from "./app.ts"
import { between, kiki, old, rex } from "./between.ts"

const pair = (page: Page, name: string) => page.locator("section").filter({ has: page.getByRole("heading", { name, level: 2 }) }).last()

test("everything allowed for work between two bots is on one page, by pair, and is taken back there", { tag: "@bot.exceptions" }, async ({ page, open }) => {
  const s = await between(page, open), names = await page.evaluate(async () => Object.fromEntries((await (await fetch("/v1/bots")).json()).bots.map((b: { id: string; name: string }) => [b.id, b.name]))) as Record<string, string>
  const one = pair(page, `${names[rex!]}, in work from ${names[kiki!]}`), other = pair(page, `${names[kiki!]}, in work from ${names[rex!]}`)
  await expect(one.getByRole("listitem")).toContainText(["Search the web and open pages", "Use its own browser, without asking"])
  await expect(other.getByRole("listitem")).toContainText(["Run git status --short, without asking"])
  await one.getByRole("button", { name: /^Take back: Search the web/ }).click()
  await expect(one.getByRole("listitem")).toHaveCount(1)
  await expect(page.getByRole("status").filter({ hasText: "Taken back." })).toBeVisible()
  await one.getByRole("button", { name: /^Take back: Use its own browser/ }).click()
  await expect(one).toHaveCount(0)
  // No answer: it says that it may still be so, and then shows how it is.
  s.next.lost = true
  await other.getByRole("button").click()
  await expect(page.getByRole("alert").filter({ hasText: "It may still be allowed." })).toBeVisible()
  await expect(page.getByText("You haven’t allowed anything extra.")).toBeVisible()
  expect(s.sent).toEqual([`/v1/handing/${old}`, { of: "browser", value: kiki, giver: kiki }, { of: "command", value: "git status --short", giver: rex }])
})

test("more is allowed for two bots at a time, after it says what that covers, and shows on another device", { tag: "@bot.exceptions" }, async ({ page, open }) => {
  const s = await between(page, open, { handing: [], always: [] })
  await button(page, "Allow more").click()
  const from = page.getByLabel("Bot that hands work over"), to = page.getByLabel("Bot that does it")
  await expect(from).toBeFocused()
  const [a, b] = [await from.inputValue(), await to.inputValue()]
  await to.selectOption(a) // the one that is on the other side: they turn round
  await expect(from).toHaveValue(b)
  await page.getByRole("radio", { name: "Its browser" }).click()
  await expect(page.getByRole("status").filter({ hasText: "That includes every site where" })).toBeVisible()
  await button(page, "Allow it").click()
  await expect(page.getByRole("listitem").filter({ hasText: "Use its own browser" })).toBeVisible()
  await expect(button(page, "Allow more")).toBeFocused()
  expect(s.sent).toEqual([{ giver: b, doer: a, of: "browser" }])
  s.has.handing.push({ id: "made-9", giver: b, doer: a, of: "commands", at: 3 })
  s.server.tell({ kind: "changed", what: "handing" })
  await expect(page.getByRole("listitem").filter({ hasText: "Run commands" })).toBeVisible()
})
