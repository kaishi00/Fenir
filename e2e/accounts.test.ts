import assert from "node:assert/strict"
import { test } from "node:test"
import { asked, expect, home, house } from "./house.ts"

test("Ana sets up Fenir, invites Ben, and each is signed in as themselves", { tags: ["account.sign-in", "account.start-link", "account.first-chat"] }, async (t) => {
  const { base: url, setUpCode, browser } = await house(t)
  const ana = await browser(), ben = await browser("phone")
  await ana.goto(`${url}/start#${setUpCode()}`)
  await ana.getByLabel("Name").fill("Ana")
  await ana.getByLabel("Choose a password").fill("Ana's own password")
  await ana.getByRole("button", { name: "Continue" }).click()
  await ana.getByRole("button", { name: "Later" }).click()
  await expect(ana.getByRole("heading", { name: "Hello, Ana" })).toBeVisible()
  await expect(ana.getByRole("link", { name: /^Add a model/ })).toBeVisible() // she left that for later
  // What is done goes from the first chat by itself, and the rest once she puts it away.
  await ana.getByRole("button", { name: /^Let Fenir look after its own settings/ }).click()
  await ana.getByRole("switch", { name: "Allow this bot to administer Fenir" }).click()
  await expect(ana.getByRole("button", { name: /^Let Fenir look after its own settings/ })).toHaveCount(0)
  await ana.reload()
  await expect(ana.getByRole("link", { name: /^Use Fenir away from home/ })).toBeVisible()
  await ana.getByRole("button", { name: "Put this away" }).click()
  await expect(ana.getByRole("heading", { name: "Hello, Ana" })).toHaveCount(0)
  await ana.reload()
  await expect(ana.getByRole("heading", { name: "Your Bot Chat with Fenir" })).toBeVisible()
  await expect(ana.getByRole("heading", { name: "Hello, Ana" })).toHaveCount(0)
  await ana.getByRole("link", { name: "Home", exact: true }).click()
  await home(ana, "Ana")

  await ana.getByRole("link", { name: /Settings$/ }).click()
  await ana.getByRole("link", { name: /^People/ }).click()
  await ana.getByRole("button", { name: "Invite someone" }).click()
  await ana.getByLabel("Their name").fill("Ben")
  await ana.getByRole("button", { name: "Make the link" }).click()
  const link = (await ana.getByLabel("The link for Ben", { exact: true }).textContent())!
  assert.ok(link.startsWith(`${url}/join#`))
  await ben.goto(link)
  await expect(ben.getByRole("heading", { name: "Ana invited you, Ben" })).toBeVisible()
  await ben.getByLabel("Choose a password").fill("Ben's own password")
  await ben.getByRole("button", { name: "Join", exact: true }).click()
  await home(ben, "Ben")

  // Ana sees at once that Ben is here now, and Ben sees no way to invite.
  await expect(ana.getByRole("listitem").filter({ hasText: "Ben" }).first()).toHaveText(/Member$/)
  await ben.goto(`${url}/settings/people`)
  await expect(ben.getByRole("listitem").filter({ hasText: "Ana" })).toBeVisible()
  await expect(ben.getByRole("button", { name: "Invite someone" })).toHaveCount(0)
  await Promise.all([ana.goto(url), ben.goto(url)])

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

test("a device that is signed out from another one is out at once, and a new password signs out the rest", { tags: ["account.end-session"] }, async (t) => {
  const { base, owner, browser } = await house(t)
  await owner("Ana")
  const [computer, phone, tablet] = await Promise.all([browser(), browser("phone"), browser()])
  const enter = async (page: typeof computer, password: string) => {
    await page.goto(base)
    if (await page.getByRole("button", { name: "Ana", exact: true }).isVisible()) await page.getByRole("button", { name: "Ana", exact: true }).click()
    else await page.getByLabel("Name").fill("Ana")
    await page.getByLabel("Password", { exact: true }).fill(password)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, "Ana")
  }
  for (const page of [computer, phone, tablet]) await enter(page, "Ana's own password")
  await computer.goto(`${base}/settings/account`)
  await expect(computer.getByRole("listitem").filter({ hasText: "Last used" })).toHaveCount(3) // with the script that set it up
  await computer.getByRole("button", { name: /^Sign out .* on Android$/ }).click()
  await expect(phone.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  assert.equal((await asked(phone, "GET", "/v1/me")).status, 401)
  assert.equal((await asked(tablet, "GET", "/v1/me")).status, 200)

  await computer.getByRole("button", { name: "Change your password" }).click()
  await computer.getByLabel("The one you use now").fill("Ana's own password")
  await computer.getByLabel("New password").fill("another password")
  await computer.getByRole("button", { name: "Save it" }).click()
  await expect(computer.getByText("Your password is changed")).toBeVisible()
  await expect(tablet.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  await expect(computer.getByRole("listitem").filter({ hasText: "Last used" })).toHaveCount(0)
  await enter(phone, "another password")
  await expect(computer.getByRole("listitem").filter({ hasText: "Last used" })).toHaveCount(1) // it heard of it by itself
})
