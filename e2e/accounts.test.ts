import assert from "node:assert/strict"
import { test } from "node:test"
import { asked, expect, home, house } from "./house.ts"

test("Ana sets up Fenir, invites Ben, and each is signed in as themselves", { tags: ["account.sign-in"] }, async (t) => {
  const { base: url, setUpCode, browser } = await house(t)
  const ana = await browser(), ben = await browser("phone")
  await ana.goto(url)
  await ana.getByLabel("Set-up code").fill(setUpCode())
  await ana.getByRole("button", { name: "Continue" }).click()
  await ana.getByLabel("Name").fill("Ana")
  await ana.getByLabel("Choose a password").fill("Ana's own password")
  await ana.getByRole("button", { name: "Finish" }).click()
  await home(ana, "Ana")

  // The screen for invitations comes with the settings for people.
  const invited = await asked(ana, "POST", "/v1/invites", { name: "Ben", role: "member" })
  assert.equal(invited.status, 200)
  const link = `${url}/join#${invited.answer.code}`
  await ben.goto(link)
  await expect(ben.getByRole("heading", { name: "Ana invited you, Ben" })).toBeVisible()
  await ben.getByLabel("Choose a password").fill("Ben's own password")
  await ben.getByRole("button", { name: "Join", exact: true }).click()
  await home(ben, "Ben")

  // Both stay who they are, and the link is used up.
  await Promise.all([ana.reload(), ben.reload()])
  await Promise.all([home(ana, "Ana"), home(ben, "Ben")])
  assert.deepEqual([(await asked(ana, "GET", "/v1/me")).answer.name, (await asked(ben, "GET", "/v1/me")).answer.name], ["Ana", "Ben"])
  const other = await browser()
  await other.goto(link)
  await expect(other.getByRole("heading", { name: "This link doesn’t work" })).toBeVisible()

  // Ana comes in on it, but not with the wrong password.
  await other.getByRole("button", { name: "Sign in instead" }).click()
  await other.getByLabel("Name").fill("ana")
  await other.getByLabel("Password", { exact: true }).fill("Ben's own password")
  await other.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(other.getByRole("alert").filter({ visible: true })).toHaveText("The name or password is wrong.")
  await other.getByLabel("Password", { exact: true }).fill("Ana's own password")
  await other.getByRole("button", { name: "Sign in", exact: true }).click()
  await home(other, "Ana")

  // Leaving on one device leaves the others alone.
  await other.getByRole("link", { name: /Settings$/ }).click()
  await other.getByRole("button", { name: "Sign out", exact: true }).click()
  await expect(other.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  assert.equal((await asked(other, "GET", "/v1/me")).status, 401)
  await ana.reload()
  await home(ana, "Ana")
})
