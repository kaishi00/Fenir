import { button, expect, password, problem, secret, settings, signIn, test, signOut } from "./app.ts"

test("a new server is set up with its code, and then its owner is in", { tag: "@account.sign-in" }, async ({ page, open }) => {
  const server = await open("set-up")
  await expect(page.getByRole("heading", { name: "This Fenir is new" })).toBeVisible()
  await button(page, "Continue").click()
  expect(server.asked.filter((a) => a.startsWith("POST"))).toEqual([]) // there is nothing to send yet

  await page.getByLabel("Set-up code").fill("WRONG-CODE")
  await button(page, "Continue").click()
  await page.getByLabel("Name").fill("Ana")
  await secret(page, "Choose a password").fill("short")
  await expect(page.getByText("5 of 10 characters")).toBeVisible()
  await button(page, "Continue").click()
  await expect(problem(page)).toContainText("a little longer")
  await expect(secret(page, "Choose a password")).toBeFocused()
  await secret(page, "Choose a password").fill(password)
  await expect(page.getByText("Long enough")).toBeVisible()
  await button(page, "Continue").click()

  // It was the code, so that is where it goes back to. What was typed is still there.
  await expect(problem(page)).toContainText("This code is wrong or was used")
  await page.getByLabel("Set-up code").fill(" code-1 ")
  await button(page, "Continue").click()
  await expect(page.getByLabel("Name")).toHaveValue("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()

  // The first model can wait, also while one looks something up elsewhere.
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeFocused()
  // What needs nothing copied comes first. Who has a key finds the rest behind one button, and where to make one.
  await expect(page.getByRole("button", { name: /^OpenAI/ })).toHaveCount(0)
  await page.getByRole("button", { name: /^An API key, or a model/ }).click()
  await page.getByRole("button", { name: /^OpenAI/ }).click()
  await expect(page.getByRole("link", { name: "their website" })).toHaveAttribute("href", "https://platform.openai.com/api-keys")
  await button(page, "Pick another").click()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await page.waitForTimeout(100)
  await button(page, "Later").click()

  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await expect(page.getByRole("link", { name: /^Invite someone/ })).toBeVisible()
})

test("the installer's link has the code already, and an old one asks for the new code", { tag: "@account.start-link" }, async ({ page, open }) => {
  const choose = async () => { await page.getByLabel("Name").fill("Ana"); await secret(page, "Choose a password").fill(password); await button(page, "Continue").click() }
  await open("set-up", { path: "/start#WRONG-CODE" })
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeVisible()
  await expect(page.getByText("Step 1 of 2")).toBeVisible()
  await choose()
  // The server makes a new code each time it starts. The old one is gone from the page and its address.
  await expect(problem(page)).toContainText("This code is wrong or was used")
  await expect(page.getByLabel("Set-up code")).toHaveValue("")
  await expect(page.getByText("Step 1 of 3")).toBeVisible()
  expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/")

  await page.goto(new URL("/start#code-1", page.url()).href)
  await choose()
  await expect(page.getByText("Step 2 of 2")).toBeVisible()
  await button(page, "Later").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/")
})

test("a page that is loaded anew goes on with the set-up, and the used code is gone at the end", { tag: "@account.start-link" }, async ({ page, open }) => {
  await open("set-up", { path: "/start#WRONG-CODE" })
  await page.getByLabel("Name").fill("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await page.goto(new URL("/start#code-1", page.url()).href)
  await page.getByLabel("Name").fill("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await expect(page.getByText("Step 2 of 2")).toBeVisible()
  await page.reload()
  await expect(page.getByText("Step 2 of 2")).toBeVisible()
  await button(page, "Later").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/")
})

test("a page that is loaded anew once the first model is there goes on to the first chat", { tag: "@account.first-chat" }, async ({ page, open }) => {
  await open("set-up", { path: "/start#code-1" })
  await page.getByLabel("Name").fill("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await page.route("**/v1/accounts", async (r) => { if (r.request().method() === "POST") await r.fulfill({ json: { account: { id: "a", kind: "key", provider: "openrouter", name: "OpenRouter", address: null, key: "...1234", models: null, pending: null, share: null } } }); else await r.fallback() })
  let answers = false
  const asked: string[] = []
  await page.route("**/v1/welcome", async (r) => { asked.push(r.request().url()); if (answers) await r.fulfill({ json: { chat: "chat-1", left: ["web"] } }) })
  await page.getByRole("button", { name: /^An API key, or a model/ }).click()
  await page.getByRole("button", { name: /^OpenRouter/ }).click()
  await secret(page, "Key").fill("sk-or-1234")
  await button(page, "Try this key").click()
  await expect.poll(() => asked.length).toBe(1)
  answers = true
  await page.reload()
  await expect(page).toHaveURL(/\/chat\/chat-1$/)
})

test("who doesn't want to wait for a slow first chat goes on without it", { tag: "@account.first-chat" }, async ({ page, open }) => {
  await open("set-up", { path: "/start#code-1" })
  await page.getByLabel("Name").fill("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await page.route("**/v1/welcome", () => {})
  await button(page, "Later").click()
  await button(page, "Go to all chats").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
})

test("the installer's link works where someone was signed in to the Fenir before", { tag: "@account.start-link" }, async ({ page, open }) => {
  await page.addInitScript(() => { localStorage.setItem("fenir.names", '["Ana"]'); localStorage.setItem("fenir.me", '{"person":"p","name":"Ana","role":"owner","session":"s"}') })
  await open("set-up", { path: `/start#code-1.${"ab".repeat(32)}.8420` }) // the one to scan, with what Fenir's app needs
  await expect(page.getByRole("heading", { name: "Who are you?" })).toBeVisible()
})

test("the installer's newer link counts in a page that has the older one open", { tag: "@account.start-link" }, async ({ page, open }) => {
  await open("set-up", { path: "/start#OLD" })
  await page.getByLabel("Name").fill("Ann")
  await page.evaluate(() => { document.title = "before"; location.hash = "#WRONG-CODE" })
  await expect(page).not.toHaveTitle("before") // it began anew
  await expect(page.getByLabel("Name")).toHaveValue("Ann")
  await page.evaluate(() => { location.hash = "#code-1" })
  await page.waitForLoadState()
  await expect(page.getByLabel("Name")).toBeVisible()
  expect(new URL(page.url()).hash).toBe("#code-1")
})

test("the installer's link only leads to signing in once Fenir is set up", { tag: "@account.start-link" }, async ({ page, open }) => {
  await open("sign-in", { path: "/start#code-1" })
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible()
  expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe("/")
})

test("loading the page again during the set-up goes on at the same step, with what was typed", { tag: "@account.sign-in" }, async ({ page, open }) => {
  const server = await open("set-up")
  await page.getByLabel("Set-up code").fill("WRONG-CODE")
  await button(page, "Continue").click()
  await page.getByLabel("Name").fill("Ana")
  await page.reload()
  await expect(page.getByLabel("Name")).toHaveValue("Ana")
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click() // the code came along, or it couldn't be refused
  await expect(problem(page)).toContainText("This code is wrong or was used")
  await page.reload()
  await expect(page.getByLabel("Set-up code")).toHaveValue("WRONG-CODE")
  await page.getByLabel("Set-up code").fill("code-1")
  await button(page, "Continue").click()
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
  await expect(page.getByText("Do you have a Claude plan?")).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem("fenir.set-up"))).toBeNull()
  await page.reload()
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
  await button(page, "Later").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  expect(server.asked.filter((a) => a === "POST /v1/set-up")).toHaveLength(2)
})

test("a name from before doesn’t cost what was typed, and a session that ended leads to signing in", { tag: "@account.end-session" }, async ({ page, open }) => {
  const server = await open("set-up")
  await page.getByLabel("Set-up code").fill("WRONG-CODE")
  await button(page, "Continue").click()
  await page.getByLabel("Name").fill("Ana")
  await page.evaluate(() => localStorage.setItem("fenir.names", '["Ben"]'))
  server.slowMs = 400 // until it answers, this looks like a Fenir that is set up
  await page.reload()
  await expect(page.getByText("Who’s here?")).toBeVisible()
  await expect(page.getByLabel("Name")).toHaveValue("Ana")
  server.slowMs = 0
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await page.getByLabel("Set-up code").fill("code-1")
  await button(page, "Continue").click()
  await secret(page, "Choose a password").fill(password)
  await button(page, "Continue").click()
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
  server.end()
  await button(page, "Later").click()
  await expect(page.getByText("This device was signed out. Your chats are safe in Fenir.")).toBeVisible()
})

test("wrong passwords say so, too many make one wait, and the right one is in", { tag: "@account.sign-in" }, async ({ page, open }) => {
  await open("sign-in")
  await page.getByLabel("Name").fill("Ana")
  for (let i = 0; i < 5; i++) {
    await secret(page).fill("not the password")
    await page.keyboard.press("Enter")
    await expect(problem(page)).toHaveText("The name or password is wrong.")
    await expect(button(page, "Sign in")).toBeVisible()
    await expect(secret(page)).toBeFocused()
  }
  await secret(page).fill(password)
  await page.keyboard.press("Enter")
  await expect(problem(page)).toContainText("Too many wrong passwords")
  await expect(page.getByRole("button", { name: "Try again in 1 s" })).toBeVisible()
  await expect(button(page, "Sign in")).toBeVisible()
  await button(page, "Sign in").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await expect(page.locator(".leaving")).toHaveCount(0) // the copy that flew away is gone
})

test("who was here is in the first picture when Fenir opens again, however slow the server is", async ({ page, open }) => {
  const server = await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  server.slowMs = 3000
  await page.reload({ waitUntil: "domcontentloaded" })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible({ timeout: 1000 })
  // Nobody answering doesn't sign anyone out.
  server.down = true
  await page.reload({ waitUntil: "domcontentloaded" })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
})

test("signing out leaves only the name behind", { tag: "@account.end-session" }, async ({ page, open }) => {
  await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await settings(page).click()
  await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  expect(await page.evaluate(() => Object.entries(localStorage))).toEqual([["fenir.names", '["Ana"]']])
  expect(new URL(page.url()).pathname).toBe("/")
  await button(page, "Ana").click()
  await expect(secret(page)).toBeVisible()
  await button(page, "Not you?").click()
  await button(page, "Someone else").click()
  await expect(page.getByLabel("Name")).toBeVisible()
})

test("signing out without a connection doesn't claim that it happened", async ({ page, open }) => {
  const server = await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await settings(page).click()
  server.down = true
  await signOut(page)
  await expect(problem(page)).toContainText("Whether you’re signed out isn’t known yet")
})

test("a device that was signed out from another one says so when it is looked at", { tag: "@account.end-session" }, async ({ page, open }) => {
  const server = await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  server.end()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByText("This device was signed out.")).toBeVisible()
  await expect(page.getByText("on your mind")).toHaveCount(0)
})

test("another tab of the same browser follows when someone else comes in", async ({ page, open, context }) => {
  const server = await open("invite-and-join")
  await signIn(page)
  const other = await context.newPage()
  await other.goto(server.url)
  await expect(other.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  // What someone typed in that tab to set Fenir up goes once another one is in.
  await other.evaluate(() => sessionStorage.setItem("fenir.set-up", JSON.stringify({ code: "1", name: "Ben", on: true })))
  await other.reload()
  await expect(other.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  expect(await other.evaluate(() => sessionStorage.getItem("fenir.set-up"))).toBeNull()
  // An invitation that is open there stays.
  const invited = await context.newPage()
  await invited.goto(`${server.url}/join#code-1`)
  await expect(invited.getByRole("heading", { level: 1 }).or(invited.getByRole("button")).first()).toBeVisible()
  await settings(page).click()
  await signOut(page)
  await expect(other.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  await expect(invited).toHaveURL(/\/join#code-1$/)
})

test("an invitation greets by name and brings that person in", { tag: "@account.sign-in" }, async ({ page, open }) => {
  await open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" })
  await expect(page.getByRole("heading", { name: "Ana invited you, Ben" })).toBeVisible()
  await button(page, "Join").click()
  await expect(problem(page)).toHaveText("Choose a password first.")
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
  expect(page.url()).not.toContain("code-1") // it is of no more use, and nobody finds it in the address
})

test("a link that no longer works says so before anyone types", { tag: "@account.sign-in" }, async ({ page, open }) => {
  await open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-3" })
  await expect(page.getByRole("heading", { name: "This link doesn’t work" })).toBeVisible()
  await button(page, "Sign in instead").click()
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible()
})

test("an invitation opened where someone else is signed in says who, and then only the new one is there", async ({ page, open }) => {
  await open("invite-and-join", { signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await page.goto(`${page.url()}join#code-1`)
  await expect(page.getByText("Ana is signed in here now")).toBeVisible()
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
})

test("the button says at once that Fenir is checking, and a second press sends nothing", async ({ page, open }) => {
  const server = await open("invite-and-join")
  await page.getByLabel("Name").fill("Ana")
  await secret(page).fill(password)
  server.slowMs = 700
  await button(page, "Sign in").click()
  await expect(button(page, "Checking")).toBeVisible({ timeout: 300 })
  await button(page, "Checking").click({ force: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  expect(server.asked.filter((a) => a === "POST /v1/sign-in")).toHaveLength(1)
})

test("without a server the page says so, and goes on when it is back", async ({ page, open }) => {
  const server = await open("sign-in")
  server.down = true
  await page.reload()
  await expect(page.getByText("No connection to Fenir.")).toBeVisible()
  server.down = false
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible({ timeout: 8000 })
})

test("someone let in whose name got lost on the way isn't asked for the code again", async ({ page, open }) => {
  const server = await open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" })
  server.lost = ["GET /v1/me"]
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(problem(page)).toContainText("no connection")
  server.lost = []
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
  expect(server.asked.filter((a) => a === "POST /v1/join")).toHaveLength(1)
})

test("a code that worked counts when only the answer to it was lost", async ({ page, open }) => {
  const server = await open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" })
  server.lost = ["POST /v1/join"]
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
  expect(server.asked.filter((a) => a === "POST /v1/join")).toHaveLength(1)
})

test("a code that worked counts, also when nothing could be asked right after", async ({ page, open }) => {
  const server = await open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" })
  server.lost = ["POST /v1/join"]
  let off = true
  await page.route("**/v1/me", (r) => (off ? r.abort() : r.fallback()))
  await secret(page, "Choose a password").fill("Ben's own password")
  await button(page, "Join").click()
  await expect(problem(page)).not.toBeEmpty()
  off = false
  await page.route("**/v1/join", (r) => r.fulfill({ status: 403, json: { error: "This link doesn't work any more." } }))
  await button(page, "Join").click()
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ben?" })).toBeVisible()
})

test("an invitation stays open when whoever was signed in here no longer is", async ({ page, open }) => {
  const server = await open("invite-and-join", { signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  server.end()
  await page.goto(`${page.url()}join#code-1`)
  await expect(page.getByRole("heading", { name: "Ana invited you, Ben" })).toBeVisible()
  await expect(page.getByText("is signed in here now")).toHaveCount(0)
  expect(page.url()).toContain("/join#code-1")
})

test("signing out counts when only the answer to it was lost", async ({ page, open }) => {
  const server = await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await settings(page).click()
  server.lost = ["DELETE /v1/sign-in"]
  await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
})

test("what the server prints for a new password can be pasted as it is", { tag: "@account.sign-in" }, async ({ page, open }) => {
  await open("invite-and-join", { after: "DELETE /v1/sign-in" })
  await button(page, "Forgot your password?").click()
  await button(page, "I have a code").click()
  await page.getByLabel("Code").fill("/join#code-1")
  await button(page, "Continue").click()
  await expect(page.getByRole("heading", { name: "Ana invited you, Ben" })).toBeVisible()
})

test("a server that was set up anew asks for its code, also where someone was signed in before", async ({ page, open }) => {
  const server = await open("sign-in", { after: "PUT /v1/me/password", signedIn: true })
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
  await page.route("**/v1/house", (r) => r.fulfill({ json: { setUp: false } }))
  server.end()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByRole("heading", { name: "This Fenir is new" })).toBeVisible()
})
