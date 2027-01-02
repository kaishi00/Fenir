// A browser without HTTPS, at the address of a computer in the home. Browsers keep much from such a page, so the whole way in is tried there.
import assert from "node:assert/strict"
import os from "node:os"
import { test } from "node:test"
import { fromHome } from "../packages/server/src/at-home.ts"
import { expect, home, house } from "./house.ts"

const mine = Object.values(os.networkInterfaces()).flatMap((x) => x!).find((x) => !x.internal && x.family === "IPv4" && fromHome(x.address))?.address

test("Ana sets up Fenir at its address in the home, and is still there when she comes back", { tags: ["home.open"], skip: !mine && "this computer has no network" }, async (t) => {
  const { base, setUpCode, browser } = await house(t), page = await browser("phone"), wrong: string[] = [], url = base.replace("127.0.0.1", mine!)
  page.on("pageerror", (e) => wrong.push(e.message))
  await page.goto(url)
  assert.equal(await page.evaluate(() => isSecureContext), false)
  await page.getByLabel("Set-up code").fill(setUpCode())
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Choose a password").fill("Ana's own password")
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByRole("button", { name: "Later" }).click()
  await expect(page.getByRole("heading", { name: "May bots search the web?" })).toBeVisible()
  await page.getByRole("button", { name: "Later" }).click()
  await home(page, "Ana")
  for (const to of ["notify", "people", "away"]) { await page.goto(`${url}/settings/${to}`); await expect(page.locator("main h1, h1").first()).toBeVisible() }
  await expect(page.getByText(url, { exact: true })).toBeVisible()
  await expect(page.getByRole("switch", { name: "Only over HTTPS" })).toHaveAttribute("aria-disabled", "true")
  await page.goto(url)
  await page.reload()
  await home(page, "Ana")
  assert.deepEqual(wrong, [])
})
