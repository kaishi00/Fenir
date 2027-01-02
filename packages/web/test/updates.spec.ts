import { expect, test } from "./app.ts"
import { awake, newer } from "./updates.ts"

const at = { signedIn: true, path: "/settings/updates" } as const
test.describe("updates", { tag: "@update.choose" }, () => {
  test("with tasks running, the owner chooses whether it waits for them", async ({ page, open }) => {
    const asked = await newer(page, { work: { tasks: 8, answers: 0, commands: 0, browsers: 0 } })
    await open("sign-in", at)
    await page.getByRole("button", { name: "Update", exact: true }).click()
    await expect(page.getByText("8 tasks are running")).toBeVisible()
    expect(asked).toEqual([])
    await page.getByRole("button", { name: "Install it when that is done" }).click()
    await expect(page.getByText("Fenir 1.4.0 waits")).toBeVisible()
    await page.getByRole("button", { name: "Don’t install it yet" }).click()
    await expect(page.getByText("Fenir 1.4.0 is ready")).toBeVisible()
    expect(asked).toEqual([{ update: "idle", version: "1.4.0" }, { update: "not" }])
  })
  test("after one that failed or couldn’t be downloaded, it says that and not that it is on its way", async ({ page, open }) => {
    await newer(page, { failed: "back" })
    await open("sign-in", at)
    await expect(page.getByText("It was tried and didn’t start")).toBeVisible()
    await expect(page.getByRole("button", { name: "Update", exact: true })).toBeVisible()
    await newer(page, { asked: true, problem: "answered 500" })
    await page.reload()
    await expect(page.getByText("It couldn’t be downloaded. Fenir tries again.")).toBeVisible()
    await expect(page.getByRole("button", { name: "Install it now" })).toBeVisible() // it can be a while until it does
    await page.getByRole("button", { name: "Don’t install it yet" }).click()
    await expect(page.getByText("Fenir 1.4.0 is ready")).toBeVisible()
  })
  test("hours that were chosen elsewhere stay as they are until other ones are chosen here", async ({ page, open }) => {
    const hours = { alone: true, from: "03:00", to: "05:00", zone: "Asia/Tokyo", soon: 15, copies: 7, aside: 30 }, asked = await newer(page, { hours })
    await open("sign-in", at)
    await expect(page.getByText("as the clocks are in Asia/Tokyo")).toBeVisible()
    const change = async (label: string, value: string) => {
      await page.getByRole("button", { name: "Change the hours and how long copies stay" }).click()
      await page.getByLabel(label).fill(value)
      await page.getByRole("button", { name: "Save", exact: true }).click()
      await expect(page.getByText("Saved")).toBeVisible()
    }
    await change("Days to keep the copy from before an update", "3")
    await change("It may begin from", "02:00")
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(asked).toEqual([{ hours: { ...hours, copies: 3 } }, { hours: { ...hours, copies: 3, from: "02:00", zone } }])
  })
  test("it updates by itself only after that was turned on, within hours of this place", async ({ page, open }) => {
    const asked = await newer(page)
    await open("sign-in", at)
    const turn = page.getByRole("switch", { name: "Update by itself" })
    await expect(turn).toHaveAttribute("aria-checked", "false")
    await turn.click()
    await expect(turn).toHaveAttribute("aria-checked", "true")
    await page.getByRole("button", { name: "Change the hours and how long copies stay" }).click()
    await page.getByLabel("It may begin from").fill("23:30")
    await page.getByLabel("Days to keep the copy from before an update").fill("")
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByText("Saved")).toBeVisible()
    const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(asked).toEqual([{ hours: { alone: true, from: "03:00", to: "05:00", zone, soon: 15, copies: 7, aside: 30 } }, { hours: { alone: true, from: "23:30", to: "05:00", zone, soon: 15, copies: null, aside: 30 } }])
  })
  test("everyone else only sees the version", async ({ page, open }) => {
    await newer(page, null)
    await open("sign-in", at)
    await expect(page.getByText("This is Fenir 1.3.0")).toBeVisible()
    await expect(page.getByRole("switch")).toHaveCount(0)
  })
})

test("the owner can let Fenir's computer go to sleep", { tag: "@computer.awake" }, async ({ page, open }) => {
  const asked = await awake(page)
  await open("sign-in", at)
  const turn = page.getByRole("switch", { name: "Keep this computer awake" })
  await expect(turn).toHaveAttribute("aria-checked", "true")
  await turn.click()
  await expect(turn).toHaveAttribute("aria-checked", "false")
  expect(asked).toEqual([{ on: false }])
  await page.reload()
  await expect(turn).toHaveAttribute("aria-checked", "false")
})
test("where Fenir can't keep it awake, or for anyone else, there is no switch for it", { tag: "@computer.awake" }, async ({ page, open }) => {
  await open("sign-in", at)
  await expect(page.getByText("This Fenir runs from its source")).toBeVisible()
  await expect(page.getByRole("switch")).toHaveCount(0)
})
