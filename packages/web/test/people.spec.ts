// Who is here, who is invited, and each person's own devices and password.
import { button, expect, invite, password, problem, secret, test } from "./app.ts"

test("the owner invites someone, copies the link once, and withdraws one", { tag: "@account.sign-in" }, async ({ page, open, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.clock.setFixedTime(1767603900000) // the recording's
  const server = await open("invite-and-join", { signedIn: true, path: "/settings/people" })
  await expect(page.getByRole("listitem").filter({ hasText: "Looks after this Fenir, you" })).toContainText("Ana")
  await invite(page, "Ben")
  const ben = page.getByRole("listitem").filter({ hasText: "Ben" })
  await expect(ben).toContainText("Member, invited. The link works once, until Monday, January 12")
  await expect(button(page, "Copy link for Ben")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByText("The link for Ben is copied.")).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${server.url}/join#code-1`)
  await invite(page, "Cleo", "Guest")
  await invite(page, "Dan", "Guest")
  await expect(page.getByText(/invited\. The link/)).toHaveCount(2) // in the recording, Cleo has joined already

  // A name that is taken stays in the box.
  await invite(page, "ben", "Guest")
  await expect(problem(page)).toHaveText("There is already an invite for ben.")
  await expect(page.getByLabel("Their name")).toHaveValue("ben")
  await expect(page.getByLabel("Their name")).toBeFocused()
  await button(page, "Cancel").click()
  await expect(button(page, "Invite someone")).toBeFocused()

  await button(page, "Withdraw the invitation for Dan").click()
  await expect(page.getByText("The link for Dan no longer works.")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "Dan" })).toHaveCount(0)

  // The server says a code only once. Nothing on this device keeps it.
  await page.reload()
  await expect(page.getByRole("listitem").filter({ hasText: "Cleo" })).toHaveCount(1) // who has joined isn't invited as well
  await expect(page.getByRole("button", { name: /^Copy link/ })).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("code-")
})

test("someone who isn't the owner sees who is here, and nothing to invite with", async ({ page, open }) => {
  const server = await open("invite-and-join", { signedIn: true, after: "POST /v1/join #2", path: "/settings/people" })
  await expect(page.getByRole("listitem").filter({ hasText: "Ana" })).toBeVisible()
  await expect(button(page, "Invite someone")).toHaveCount(0)
  await expect(page.getByText("Someone forgot their password")).toHaveCount(0)
  expect(server.asked).not.toContain("GET /v1/invites")
})

test("a device is signed out from another one, and a new password signs out the rest", { tag: "@account.end-session" }, async ({ page, open }) => {
  await open("sign-in", { signedIn: true, after: "POST /v1/sign-in #7", path: "/settings/account" })
  await expect(page.getByRole("listitem").filter({ hasText: "This device" })).toContainText("Browser")
  await button(page, "Sign out Ana's PC").click()
  await expect(page.getByText("Ana's PC is signed out.")).toBeVisible()
  await expect(page.getByRole("heading", { name: "Where you’re signed in" })).toBeFocused()
  await expect(page.getByRole("listitem").filter({ hasText: "Ana's PC" })).toHaveCount(0)

  await button(page, "Change your password").click()
  await expect(secret(page, "The one you use now")).toBeFocused()
  await secret(page, "The one you use now").fill("not the password")
  await secret(page, "New password").fill("short")
  await button(page, "Save it").click()
  await expect(problem(page)).toHaveText("The new one needs at least 10 characters.")
  await secret(page, "New password").fill("a new password")
  await button(page, "Save it").click()
  await expect(problem(page)).toHaveText("Your current password is wrong.")
  await expect(secret(page, "New password")).toHaveValue("a new password")
  await expect(secret(page, "The one you use now")).toBeFocused()
  await page.keyboard.type(password)
  await page.keyboard.press("Enter")
  await expect(page.getByText("Your password is changed, and your other devices are signed out.")).toBeVisible()
  await expect(button(page, "Change your password")).toBeFocused()
})

test("without a connection the lists stay, and a change says that it isn't known", async ({ page, open }) => {
  const server = await open("sign-in", { signedIn: true, after: "POST /v1/sign-in #7", path: "/settings/account" })
  await expect(page.getByRole("listitem").filter({ hasText: "Ana's PC" })).toBeVisible()
  server.down = true
  await button(page, "Sign out Ana's PC").click()
  await expect(problem(page)).toHaveText("There’s no connection to Fenir. Whether it’s signed out isn’t known yet.")
  await page.reload()
  await expect(page.getByRole("listitem").filter({ hasText: "Ana's PC" })).toBeVisible()
})

test("the next person on this browser sees nothing of these lists", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/account" })
  await expect(page.getByRole("listitem").filter({ hasText: "This device" })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem("fenir.lists"))).toContain("session-1")
  await button(page, "Sign out").click()
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem("fenir.lists"))).toBeNull()
})

test("a list that changes while it is on its way is there at once, and is asked for again", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("sign-in", { signedIn: true, after: "POST /v1/sign-in #7" })
  await expect.poll(() => server.asked).toContain("GET /v1/updates")
  server.slowMs = 400
  await page.goto(`${server.url}/settings/account`)
  await expect.poll(() => server.asked.filter((a) => a === "GET /v1/updates").length).toBe(2)
  server.tell({ kind: "changed", what: "devices" })
  await expect(page.getByRole("listitem").filter({ hasText: "Ana's PC" })).toBeVisible({ timeout: 900 })
  await expect.poll(() => server.asked.filter((a) => a === "GET /v1/devices").length).toBe(2)
})
