// Who is here, who is invited, and each person's own devices and password.
import { button, expect, invite, password, problem, secret, test, signOut } from "./app.ts"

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

test("signing out all the others also takes one that isn't in the list yet", { tag: "@account.end-session" }, async ({ page, open }) => {
  const one = (n: number, device: string) => ({ id: `session-${n}`, device, created: 0, seen: 0 })
  let there = [one(8, "Ana's PC"), one(9, "Old phone")]
  await page.route("**/v1/devices", async (r) => { const res = await r.fetch(), mine = (await page.evaluate(() => JSON.parse(localStorage.getItem("fenir.me")!).session)) as string; await r.fulfill({ response: res, json: { devices: [{ ...one(1, "Browser"), id: mine }, ...there] } }) })
  await page.route("**/v1/devices/*", (r) => { const id = r.request().url().split("/").at(-1); there = there.filter((d) => d.id !== id); return r.fulfill({ json: {} }) })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/account" })
  await expect(page.getByRole("listitem").filter({ hasText: "Old phone" })).toBeVisible()
  there.push(one(10, "New tablet"))
  await button(page, "Sign out all the others").click()
  await expect(page.getByText("The others are signed out.")).toBeVisible()
  expect(there).toEqual([])
})

test("a list that the server fails to give comes by itself", async ({ page, open }) => {
  let fails = 1
  await page.route("**/v1/devices", (r) => (fails-- > 0 ? r.fulfill({ status: 500, json: { error: "broken" } }) : r.continue()))
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/account" })
  await expect(page.getByRole("listitem").filter({ hasText: "This device" })).toBeVisible()
})

test("a link that has expired isn't offered any more", async ({ page, open }) => {
  await page.clock.install({ time: 1767603900000 }) // the recording's
  await open("invite-and-join", { signedIn: true, path: "/settings/people" })
  await invite(page, "Ben")
  await expect(button(page, "Copy link for Ben")).toBeVisible()
  await page.clock.fastForward(170 * 3_600_000)
  await expect(page.getByText("The link has expired. Withdraw it to invite them again.")).toBeVisible()
  await expect(button(page, "Copy link for Ben")).toHaveCount(0)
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
  await signOut(page)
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

test("the owner sees what others' commands may take, changes it, and takes a limit away", async ({ page, open }) => {
  const server = await open("invite-and-join", { signedIn: true, path: "/settings/people" })
  await page.route("**/v1/people", (r) => r.fulfill({ json: { people: [{ id: "person-1", name: "Ana", role: "owner" }, { id: "person-2", name: "Ben", role: "member" }] } }))
  await page.reload()
  const sent: unknown[] = []
  await page.route("**/v1/portion", (r) => r.request().method() === "PUT" ? (sent.push(r.request().postDataJSON()), r.fulfill({ json: r.request().postDataJSON() })) : r.fallback())
  await expect(page.getByText("Files of commands: at most 10 GB")).toBeVisible()
  await button(page, "Change these limits").click()
  const memory = page.getByLabel("Memory, in % of what all of them may use")
  await expect(memory).toBeFocused()
  await memory.fill("200")
  await button(page, "Save these limits").click()
  await expect(problem(page)).toHaveText("These are whole numbers from 1 on, and memory goes up to 100%.")
  await memory.fill("25")
  await page.getByLabel("GB for files of commands").fill("")
  // Changed in another window meanwhile. What wasn't typed here is saved as it is now.
  const other = { memory: 40, processes: 300, disk: 10, hours: 5 }
  await page.route("**/v1/portion", (r) => r.request().method() === "GET" ? r.fulfill({ json: other }) : r.fallback())
  server.tell({ kind: "changed", what: "people" })
  await expect(page.getByLabel("Programs at once")).toHaveValue("300")
  await button(page, "Save these limits").click()
  await expect(page.getByText("Files of commands: no limit")).toBeVisible()
  await expect(button(page, "Change these limits")).toBeFocused()
  expect(sent).toEqual([{ memory: 25, processes: 300, disk: null, hours: 5 }])
})

test("the owner changes how large skills can be, and importing one says it", { tag: "@skill.library" }, async ({ page, open }) => {
  const server = await open("skills", { signedIn: true })
  await page.route("**/v1/invites", (r) => r.fulfill({ json: { invites: [] } }))
  let now = { files: 200, mb: 5, versions: 20 } as Record<string, number | null>
  await page.route("**/v1/skill-limits", (r) => { if (r.request().method() === "PUT") now = r.request().postDataJSON(); return r.fulfill({ json: now }) })
  await page.goto(`${server.url}/settings/people`) // only now, so that it asks nothing before there are answers
  await expect(page.getByText("Versions of a skill: the last 20 are kept")).toBeVisible()
  await button(page, "Change the limits for skills").click()
  await expect(page.getByLabel("Files in a skill")).toBeFocused()
  await page.getByLabel("MB for a skill").fill("51")
  await button(page, "Save these limits").click()
  await expect(problem(page)).toHaveText("These are whole numbers: files from 1 on, MB from 1 to 50, and versions from 2 on.")
  await page.getByLabel("MB for a skill").fill("12")
  await page.getByLabel("Versions of a skill that are kept").fill("")
  await button(page, "Save these limits").click()
  await expect(page.getByText("Versions of a skill: all are kept")).toBeVisible()
  await expect(button(page, "Change the limits for skills")).toBeFocused()
  expect(now).toEqual({ files: 200, mb: 12, versions: null })
  await page.goto(`${server.url}/skills/import`)
  await expect(page.getByText("up to 12 MB")).toBeVisible()
  // Changed by the owner while someone is about to import one.
  now = { files: 1, mb: 1, versions: null }
  server.tell({ kind: "changed", what: "skills" })
  await expect(page.getByText("up to 1 MB")).toBeVisible()
  await page.locator("input[type=file]").first().setInputFiles({ name: "large.zip", mimeType: "application/zip", buffer: Buffer.alloc(2 ** 20 + 1) })
  await expect(problem(page)).toHaveText("A skill has at most 1 MB. This is larger.")
})
