// Connecting what happens outside of Fenir: what to enter there, whether it gets here, and ending it again.
import { button, expect, test } from "./app.ts"
import { full, outside, source } from "./outsiding.ts"

const none = { sources: [], waits: [], events: [] }
test("at home Fenir asks GitHub, and the other way says what to enter there and that nothing gets here", { tag: "@event.connect" }, async ({ page, open }) => {
  const { sent } = await outside(page, open, none)
  await button(page, "Connect something").click()
  // This address is one that nothing outside can reach.
  await expect(page.getByRole("radio", { name: "Fenir asks GitHub" })).toBeChecked()
  await expect(page.getByText("only while a bot waits")).toBeVisible()
  await button(page, "Add it").click()
  await expect(page.getByText("GitHub is added.")).toBeVisible()
  expect(sent.at(-1)).toMatchObject({ how: "POST", body: { name: "GitHub", kind: "github", asks: true } })
  await button(page, "Set up GitHub").click()
  await expect(page.getByText("/v1/events/in/")).toHaveCount(0)
  await page.getByRole("radio", { name: "GitHub tells Fenir" }).click()
  await expect(page.getByText(`/v1/events/in/${"a".repeat(43)}`)).toBeVisible()
  await expect(page.getByText("s".repeat(43))).toBeVisible()
  await expect(page.getByText("has no address that GitHub can reach")).toBeVisible()
  expect(sent.at(-1)).toMatchObject({ how: "PATCH", body: { asks: false } })
})
test("another service opens with its address, and has a secret only if it signs", { tag: "@event.connect" }, async ({ page, open }) => {
  const { sent } = await outside(page, open, none)
  await button(page, "Connect something").click()
  await page.getByRole("radio", { name: "Another service" }).click()
  await button(page, "Add it").click()
  await expect(page.getByLabel("Name, as you call it to your bots")).toBeFocused()
  await page.keyboard.type("Shop")
  await button(page, "Add it").click()
  await expect(page.getByText(`/v1/events/in/${"a".repeat(43)}`)).toBeVisible()
  await expect(page.getByText("s".repeat(43))).toHaveCount(0)
  expect(sent.at(-1)).toMatchObject({ body: { name: "Shop", kind: "other", signed: false, asks: false } })
})
test("what came, what is waited for, and ending both", { tag: "@event.connect" }, async ({ page, open }) => {
  const { sent } = await outside(page, open, full)
  await expect(page.getByText("Checks of kai/shop@1f1f1f1")).toBeVisible()
  await expect(page.getByText(/woke 1 chat/)).toBeVisible()
  await button(page, "Go on without The checks of PR 268").click()
  await expect(page.getByText("The checks of PR 268")).toHaveCount(0)
  await button(page, "Set up GitHub").click()
  await button(page, "Remove it from Fenir").click()
  await button(page, "Remove GitHub").click()
  await expect(page.getByText("GitHub is removed.")).toBeVisible()
  await expect(button(page, "Connect something")).toBeFocused()
  expect(sent.map((s) => [s.how, s.path])).toEqual([["DELETE", "/v1/events/waits/ID"], ["DELETE", "/v1/events/sources/ID"]])
})
test("no copy of an address or a secret stays on the device", { tag: "@event.connect" }, async ({ page, open }) => {
  await outside(page, open, { ...none, sources: [source()] })
  await expect(page.getByText("Nothing has come yet")).toBeVisible()
  const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }))
  expect(kept).toContain("GitHub")
  expect(kept).not.toMatch(/a{43}|s{43}/)
})
