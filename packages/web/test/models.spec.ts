// Where models come from: keys, addresses and a ChatGPT plan, what is in use and what still waits.
import type { Recording } from "../../../contract/recording.ts"
import type { Page } from "@playwright/test"
import { button, expect, problem, recording, signOut, test } from "./app.ts"

test("a new key takes over only once it works, and one that is refused changes nothing", { tag: "@models.keys" }, async ({ page, open }) => {
  await page.clock.setFixedTime(1767603960000) // the recording's
  const server = await open("key-pending", { signedIn: true, after: "GET /v1/bots", path: "/settings/models", byHand: true })
  await expect(page.getByText("None of your own yet.")).toBeVisible()
  await page.getByRole("button", { name: /^Anthropic/ }).click()
  await expect(page.getByLabel("Key", { exact: true })).toBeFocused()
  await page.keyboard.type("a-key-of-the-home-server")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Anthropic works.")).toBeVisible()
  const line = page.locator(".set-page").getByRole("listitem").filter({ hasText: "Anthropic" })
  await expect(line).toContainText("Your key, ending rver")
  await expect(button(page, "Add a model account")).toBeFocused()

  await button(page, "Change Anthropic").click()
  await page.getByLabel("New key").fill("another-key-of-hers")
  await button(page, "Try this key").click()
  await expect(line).toContainText(/Your key, ending rver\. The new one, ending hers, is tried again at \d/)
  await expect(line).toContainText("Down for repairs")
  while (server.next());
  await expect(line).toContainText("Your key, ending hers")
  await expect(line).not.toContainText("rver")

  await page.getByLabel("New key").fill("a-key-with-a-typo-in-it")
  await button(page, "Try this key").click()
  await expect(line).toContainText("Waits")
  while (server.next());
  await expect(line).toContainText("Your key, ending hers, is still in use. The new one, ending n-it, was refused.")
  await expect(line.getByText("Refused", { exact: true })).toHaveClass(/broken/)
  await button(page, "Fine, keep the old one").click()
  await expect(line).not.toContainText("n-it")
  await expect(page.getByText("Your key, ending hers, stays in use.")).toBeVisible()
  await expect(page.getByText("The new key works.")).toHaveCount(0)
  // No key is kept on this device, whole or in part of an error.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/another-key|typo|of-the-home/)
})

test("an address says why it can't be used, and then its models are there", { tag: "@models.custom" }, async ({ page, open }) => {
  await open("address", { signedIn: true, after: "GET /v1/bots", path: "/settings/models" })
  await page.getByRole("button", { name: /^An address of your own/ }).click()
  await page.getByLabel("Address", { exact: true }).fill("not an address")
  await page.getByLabel("What to call it").fill("Home server")
  await button(page, "Try this address").click()
  await expect(problem(page)).toHaveText("That isn't an address. It looks like http://homeserver:11434.")
  await page.getByLabel("Address", { exact: true }).fill("http://homeserver:11434/v1")
  await page.getByLabel("Key, if it needs one").fill("not-the-key-at-all")
  await button(page, "Try this address").click()
  await expect(problem(page)).toHaveText("Home server answered with an error (401): Incorrect API key provided: [key]")
  await expect(page.getByLabel("Address", { exact: true })).toHaveValue("http://homeserver:11434/v1")
  await page.getByLabel("Key, if it needs one").fill("a-key-of-the-home-server")
  await button(page, "Try this address").click()
  await expect(page.getByText("Home server works.")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "Home server" })).toContainText("Models at http://homeserver:11434/v1, with a key ending rver")
})

test("only what was changed of an address is sent, and removing it asks first", { tag: "@models.custom" }, async ({ page, open }) => {
  const server = await open("address", { signedIn: true, after: "PATCH /v1/bots/bot-1", path: "/settings/models" })
  await button(page, "Change Home server").click()
  await page.getByLabel("What to call it").fill("Cellar")
  await page.getByLabel(/^Its models/).fill("large")
  // The recording holds just these two, so anything more would be unknown to it.
  server.skipTo("POST /v1/chats/chat-1/messages")
  await button(page, "Try and save").click()
  await expect(page.getByText("Cellar works, and is saved.")).toBeVisible()
  await expect(button(page, "Change Cellar")).toBeFocused()
  await expect(page.getByRole("listitem").filter({ hasText: "Cellar" })).toContainText("large at http://homeserver:11434/v1")
  await button(page, "Change Cellar").click()
  await button(page, "Remove Cellar").click()
  await expect(button(page, "Keep it")).toBeFocused()
  await button(page, "Remove").click()
  await expect(page.getByText("Cellar is removed.")).toBeVisible()
  await expect(page.getByText("None of your own yet.")).toBeVisible()
})

test("a key sent again after a lost answer is the one that was typed last", { tag: "@models.keys" }, async ({ page, open }) => {
  const asked: { method: string; path: string; body: Record<string, unknown> }[] = []
  await page.route("**/v1/accounts**", (r) => {
    const q = r.request()
    if (q.method() === "GET") return r.fallback()
    asked.push({ method: q.method(), path: new URL(q.url()).pathname, body: q.postDataJSON() })
    if (asked.length === 1) return r.abort()
    return r.fulfill({ json: { account: { id: asked[0]!.body.id, kind: "key", provider: "anthropic", name: "Anthropic", key: q.method() === "PUT" ? "cond" : "irst", address: null, models: null, pending: null, share: null } } })
  })
  await open("first-chat", { signedIn: true, after: "GET /v1/bots", path: "/settings/models" })
  await page.getByRole("button", { name: /^Anthropic/ }).click()
  await page.getByLabel("Key", { exact: true }).fill("the-first")
  await button(page, "Try this key").click()
  await expect(problem(page)).toContainText("isn’t known yet")
  await page.getByLabel("Key", { exact: true }).fill("the-second")
  await button(page, "Try this key").click()
  await expect(page.getByText("Anthropic works.")).toBeVisible()
  expect(asked.at(-1)).toEqual({ method: "PUT", path: `/v1/accounts/${asked[0]!.body.id}`, body: { key: "the-second" } })
})

test("an address can be used without its key from now on", { tag: "@models.custom" }, async ({ page, open }) => {
  let sent: unknown
  await page.route("**/v1/accounts/*", (r) => { sent = r.request().postDataJSON(); return r.abort() })
  await open("address", { signedIn: true, after: "PATCH /v1/bots/bot-1", path: "/settings/models" })
  await button(page, "Change Home server").click()
  await button(page, "Use it without a key").click()
  await button(page, "Try and save").click()
  await expect(problem(page)).not.toBeEmpty()
  expect(sent).toEqual({ key: null })
})

test("a ChatGPT plan is signed in to on OpenAI's own page, and its address brought back", async ({ page, open }) => {
  const first = recording("sign-in"), ask = (method: string, path: string, body: unknown, answer: unknown) => ({ ask: { method, path, body }, status: 200, answer })
  await open({ ...first, steps: [...first.steps.slice(0, -2), ask("POST", "/v1/chatgpt/sign-in", undefined, { url: "https://auth.openai.com/authorize?x=1" }), ask("POST", "/v1/chatgpt/sign-in/finish", { address: "http://localhost:1455/auth/callback?code=1" }, {})] } as Recording, { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await button(page, "Sign in at OpenAI").click()
  await expect(page.getByRole("link", { name: "Open OpenAI’s page" })).toHaveAttribute("href", "https://auth.openai.com/authorize?x=1")
  await expect(page.getByRole("link", { name: "Open OpenAI’s page" })).toHaveAttribute("rel", "noopener noreferrer")
  await button(page, "Did you end up on a page that can’t be reached?").click()
  await page.getByLabel("The address you ended up at").fill("http://localhost:1455/auth/callback?code=1")
  await button(page, "Finish").click()
  await expect(page.getByText("Your ChatGPT plan works.")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "ChatGPT plan" })).toContainText("Only your own chats can use it.")
})

test("in Fenir's app a ChatGPT plan is signed in to without copying an address", { tag: "@chatgpt.by-itself" }, async ({ page, open }) => {
  let sent: unknown
  await page.addInitScript(() => { const w = globalThis as any; w.opened = []; w.fenirApp = { marks() {}, browser: async () => undefined, onBrowser: () => () => {}, signIn: (url: string) => { w.opened.push(url); return new Promise((done) => { w.ends = done }) } } })
  await page.route("**/v1/chatgpt", (r) => r.fulfill({ json: { allowed: true, signedIn: false, others: false, note: "" } }))
  await page.route("**/v1/chatgpt/sign-in", (r) => r.fulfill({ json: { url: "https://auth.openai.com/authorize?x=1" } }))
  await page.route("**/v1/chatgpt/sign-in/finish", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: {} }) })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await button(page, "Sign in at OpenAI").click()
  await expect(page.getByText("OpenAI’s page is open in your browser. Sign in there.")).toBeVisible()
  await expect(page.getByLabel("The address you ended up at")).toHaveCount(0)
  await page.getByRole("link", { name: "Open OpenAI’s page" }).click() // closed by mistake
  expect(await page.evaluate(() => (globalThis as any).opened)).toEqual(["https://auth.openai.com/authorize?x=1", "https://auth.openai.com/authorize?x=1"])
  await page.evaluate(() => (globalThis as any).ends("http://127.0.0.1:1455/auth/callback?code=1"))
  await expect(page.getByText("Your ChatGPT plan works.")).toBeVisible()
  expect(sent).toEqual({ address: "http://127.0.0.1:1455/auth/callback?code=1" })
})

/** Fenir's app, whose sign-ins end when the test says so. */
const inApp = (page: Page) => page.addInitScript(() => { const w = globalThis as any; w.fenirApp = { marks() {}, browser: async () => undefined, onBrowser: () => () => {}, signIn: () => new Promise((done) => { w.ends = done }) } })

test("what Fenir's app caught is brought again by itself until Fenir has it, also after a lost answer", { tag: "@chatgpt.by-itself" }, async ({ page, open }) => {
  const sent: unknown[] = []
  let signedIn = false
  await inApp(page)
  await page.route("**/v1/chatgpt", (r) => r.fulfill({ json: { allowed: true, signedIn, others: false, note: "" } }))
  await page.route("**/v1/chatgpt/sign-in", (r) => r.fulfill({ json: { url: "https://auth.openai.com/authorize?x=1" } }))
  await page.route("**/v1/chatgpt/sign-in/finish", (r) => { sent.push(r.request().postDataJSON().address); signedIn = sent.length === 3; return r.abort() })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await button(page, "Sign in at OpenAI").click()
  await expect(page.getByText("OpenAI’s page is open in your browser. Sign in there.")).toBeVisible()
  await page.evaluate(() => (globalThis as any).ends("http://127.0.0.1:1455/auth/callback?code=1"))
  await expect(page.getByText("It goes on by itself once that is back.")).toBeVisible()
  await expect(button(page, "Start again")).toBeVisible()
  await expect(page.getByText("Your ChatGPT plan works.")).toBeVisible({ timeout: 10_000 })
  expect(sent).toEqual(Array(3).fill("http://127.0.0.1:1455/auth/callback?code=1"))
})

test("a sign-in that someone left isn't brought to whoever is there when it ends", { tag: "@chatgpt.by-itself" }, async ({ page, open }) => {
  let sent = 0
  await inApp(page)
  await page.route("**/v1/chatgpt", (r) => r.fulfill({ json: { allowed: true, signedIn: false, others: false, note: "" } }))
  await page.route("**/v1/chatgpt/sign-in", (r) => r.fulfill({ json: { url: "https://auth.openai.com/authorize?x=1" } }))
  await page.route("**/v1/chatgpt/sign-in/finish", (r) => { sent++; return r.fulfill({ json: {} }) })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await button(page, "Sign in at OpenAI").click()
  await expect(page.getByText("OpenAI’s page is open in your browser. Sign in there.")).toBeVisible()
  await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  await page.evaluate(() => (globalThis as any).ends("http://127.0.0.1:1455/auth/callback?code=1"))
  await page.waitForTimeout(500)
  expect(sent).toBe(0)
})

test("finishing a sign-in again after a lost answer says that it worked", async ({ page, open }) => {
  let tries = 0
  const plan = (signedIn: boolean) => ({ json: { allowed: true, signedIn, others: false, note: "Each person signs in to their own." } })
  await page.route("**/v1/chatgpt", (r) => r.fulfill(plan(tries > 0)))
  await page.route("**/v1/chatgpt/sign-in", (r) => r.fulfill({ json: { url: "https://auth.openai.com/authorize?x=1" } }))
  await page.route("**/v1/chatgpt/sign-in/finish", (r) => (tries++ ? r.fulfill({ status: 409, json: { error: "No sign-in is running. Start again." } }) : r.abort()))
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await button(page, "Sign in at OpenAI").click()
  await button(page, "Did you end up on a page that can’t be reached?").click()
  await page.getByLabel("The address you ended up at").fill("http://localhost:1455/auth/callback?code=1")
  await button(page, "Finish").click()
  await expect(problem(page).first()).toContainText("isn’t known yet")
  await button(page, "Finish").click()
  await expect(page.getByText("Your ChatGPT plan works.")).toBeVisible()
})

test("when the owner turns plans off, an open sign-in closes and claims nothing", async ({ page, open }) => {
  let allowed = true
  await page.route("**/v1/chatgpt", (r) => r.fulfill({ json: { allowed, signedIn: false, others: false, note: "Each person signs in to their own." } }))
  const server = await open("invite-and-join", { signedIn: true, after: "POST /v1/join #2", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  allowed = false
  server.tell({ kind: "changed", what: "models" })
  await expect(page.getByRole("button", { name: /^OpenRouter/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /^ChatGPT plan/ })).toHaveCount(0)
  await expect(page.getByText("Your ChatGPT plan works.")).toHaveCount(0)
})

test("the first sign-in that ends by itself says that it worked", async ({ page, open }) => {
  let signedIn = false
  await page.route("**/v1/chatgpt", (r) => r.fulfill({ json: { allowed: true, signedIn, others: false, note: "Each person signs in to their own." } }))
  const server = await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^ChatGPT plan/ }).click()
  signedIn = true
  server.tell({ kind: "changed", what: "models" })
  await expect(page.getByText("Your ChatGPT plan works.")).toBeVisible()
  await expect(button(page, "Add a model account")).toBeFocused()
})

test("the owner decides whether others may use plans of their own", async ({ page, open }) => {
  const asked: unknown[] = []
  let answers = false
  await page.route("**/v1/chatgpt/others", (r) => { asked.push(r.request().postDataJSON()); return answers ? r.fulfill({ json: {} }) : r.abort() })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  const others = page.getByRole("switch", { name: "ChatGPT", exact: true })
  await others.click()
  await expect(page.getByText("Whether it changed isn’t known yet.")).toBeVisible()
  await expect(others).not.toBeChecked()
  answers = true
  await others.click()
  await expect(others).toBeChecked()
  expect(asked).toEqual([{ on: true }, { on: true }])
})

test("a Claude plan is signed in to in Claude Code's own words, once the owner allows it", async ({ page, open }) => {
  const now = { on: false, signedIn: false, note: "Anthropic's rules: https://code.claude.com/docs/en/legal-and-compliance" }
  await page.route("**/v1/claude", (r) => { if (r.request().method() === "DELETE") { now.signedIn = false; return r.fulfill({ json: { signedOut: true } }) } return r.fulfill({ json: now }) })
  await page.route("**/v1/claude/plans", (r) => { now.on = r.request().postDataJSON().on; return r.fulfill({ json: { on: now.on, note: now.note } }) })
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  const offers = page.getByRole("button", { name: /^Claude plan/ })
  await expect(page.getByRole("button", { name: /^ChatGPT plan/ })).toBeVisible()
  await expect(offers).toHaveCount(0)
  await button(page, "More about “Claude”").click()
  await expect(page.getByRole("link", { name: "code.claude.com" })).toHaveAttribute("href", "https://code.claude.com/docs/en/legal-and-compliance")
  await page.getByRole("switch", { name: "Claude", exact: true }).click()
  await offers.click()
  const first = "If the browser didn't open, visit:\nhttps://claude.example/authorize?state=1\nPaste code here if prompted > ", typed: string[] = []
  await page.route("**/v1/claude/sign-in", (r) => r.fulfill({ json: { id: "s1", said: r.request().method() === "GET" ? `${first}\nOne more line.` : first, open: true, signedIn: false } }))
  await page.route("**/v1/claude/sign-in/type", (r) => {
    const { text } = r.request().postDataJSON()
    typed.push(text)
    now.signedIn = text === "good#1"
    return r.fulfill({ json: { id: "s1", said: `${first}That code wasn't accepted.\n`, open: false, signedIn: now.signedIn } })
  })
  await button(page, "Start Claude Code’s sign-in").click()
  const link = page.getByRole("link", { name: /claude\.example/ })
  await expect(link).toHaveAttribute("href", "https://claude.example/authorize?state=1")
  await expect(link).toHaveAttribute("rel", "noopener noreferrer")
  await expect(link).toBeFocused()
  await expect(page.getByLabel("What Claude Code says")).toContainText("One more line.")
  await expect(button(page, "Pick another")).toBeVisible()
  await page.getByLabel("Type to Claude Code").fill("bad#1")
  await button(page, "Send").click()
  await expect(page.getByLabel("What Claude Code says")).toContainText("That code wasn't accepted.")
  await button(page, "Start again").click()
  await page.getByLabel("Type to Claude Code").fill(" good#1 ")
  await button(page, "Send").click()
  expect(typed).toEqual(["bad#1", "good#1"])
  await expect(page.getByText("You’re signed in to your Claude plan.")).toBeVisible()
  await button(page, "Change Claude plan").click()
  await button(page, "Sign out of your Claude plan").click()
  await button(page, "Sign out").last().click()
  await expect(page.getByText("You’re signed out of Claude.")).toBeVisible()
})

test("someone who isn't the owner can't add an address, or decide for others", async ({ page, open }) => {
  await open("invite-and-join", { signedIn: true, after: "POST /v1/join #2", path: "/settings/models" })
  await expect(page.getByRole("button", { name: /^OpenRouter/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /^An address/ })).toHaveCount(0)
  await expect(page.getByRole("switch")).toHaveCount(0)
})

test("a key can be added on a page without HTTPS, as in most homes", async ({ page, open }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }))
  const asked: unknown[] = []
  await page.route("**/v1/accounts", (r) => (r.request().method() === "POST" ? (asked.push(r.request().postDataJSON()), r.abort()) : r.fallback()))
  await open("first-chat", { signedIn: true, after: "GET /v1/bots", path: "/settings/models" })
  await page.getByRole("button", { name: /^Anthropic/ }).click()
  await page.getByLabel("Key", { exact: true }).fill("a-key")
  await button(page, "Try this key").click()
  await expect(problem(page)).toContainText("Whether it was saved isn’t known yet.")
  expect(asked).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/), kind: "key", provider: "anthropic", key: "a-key" }])
})

test("a Claude plan can be reached while ChatGPT's part doesn't answer", async ({ page, open }) => {
  await page.route("**/v1/claude", (r) => r.fulfill({ json: { on: true, signedIn: true, note: "Rules" } }))
  await page.route("**/v1/chatgpt", () => {})
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await button(page, "Change Claude plan").click()
  await expect(button(page, "Sign out of your Claude plan")).toBeVisible()
  await expect(button(page, "Add a model account")).toBeVisible()
})

test("search by meaning says how large it is, how far it is, and why it isn't there", { tag: "@memory.meaning" }, async ({ page, open }) => {
  let now: object = { on: false, ready: false, size: 173_325_567, got: 0 }
  const asked: unknown[] = []
  await page.route("**/v1/meaning", (r) => {
    if (r.request().method() === "PUT") { const { on } = r.request().postDataJSON(); asked.push(on); now = { ...now, on, got: on ? 12_000_000 : 0, problem: undefined } }
    return r.fulfill({ json: now })
  })
  await open("sign-in", { signedIn: true, after: "GET /v1/bots", path: "/settings/models" })
  const meaning = page.getByRole("switch", { name: "Find memories by meaning" })
  await expect(meaning).not.toBeChecked()
  await expect(page.getByText("A download of 173 MB")).toBeVisible()
  await meaning.click()
  await expect(meaning).toBeChecked()
  await expect(page.getByText("Downloading, 12 of 173 MB.")).toBeVisible()
  now = { ...now, problem: "The download didn't finish. Fenir tries again by itself." }
  await expect(problem(page)).toContainText("The download didn't finish.")
  await meaning.click()
  await expect(problem(page)).toHaveCount(0)
  await meaning.click()
  await expect.poll(() => asked).toEqual([true, false, true])
  await expect(page.getByText(/Downloading/)).toBeVisible()
  now = { ...now, ready: true, got: 173_325_567 }
  await expect(page.getByText(/Downloading/)).toHaveCount(0)
  await expect(meaning).toBeChecked()
})

test("the work beside the chats gets a model of its own, and goes back to each chat's", async ({ page, open }) => {
  const server = await open("reader", { signedIn: true, after: "POST /v1/accounts", path: "/settings/models" })
  const part = page.locator("section").filter({ has: page.getByRole("heading", { name: "Model for summaries and memory" }) }), again = button(page, "Use each chat’s own model again")
  await part.getByRole("button", { name: "Each chat’s own model, model" }).click()
  const picker = page.getByRole("dialog", { name: "Model" })
  await picker.getByRole("textbox").fill("gpt-5.5")
  server.slowMs = 300
  await picker.getByRole("button", { name: /^GPT-5\.5/ }).click()
  await expect(part).toContainText("Saving")
  await expect(picker.getByRole("radiogroup")).toHaveCount(0) // how much it thinks isn't chosen here
  await page.keyboard.press("Escape")
  await expect(part.getByRole("button", { name: "GPT-5.5, model" })).toBeVisible()
  await expect(part).not.toContainText("Saving")
  await page.reload()
  await expect(part.getByRole("button", { name: "GPT-5.5, model" })).toBeVisible()
  await again.click()
  await expect(part.getByRole("button", { name: "Each chat’s own model, model" })).toBeFocused()
  await expect(again).toHaveCount(0)
  await expect(part).not.toContainText("Saving")

  // One that another device picked, and whose account goes.
  server.skipTo("PUT /v1/reader #3")
  server.tell({ kind: "changed", what: "models" })
  await expect(part.getByRole("button", { name: "GPT-4.1, model" })).toBeVisible()
  server.skipTo("DELETE /v1/accounts/account-1")
  server.tell({ kind: "changed", what: "models" })
  await expect(part.getByRole("button", { name: "Each chat’s own model, model" })).toBeVisible()
})

test("the last model that was picked for that work counts, also if one before it failed or an answer is lost", async ({ page, open }) => {
  const server = await open("reader", { signedIn: true, after: "POST /v1/accounts", path: "/settings/models" }), go = Promise.withResolvers<void>()
  const part = page.locator("section").filter({ has: page.getByRole("heading", { name: "Model for summaries and memory" }) }), picker = page.getByRole("dialog", { name: "Model" })
  let failed = 0
  const pick = async (model: string) => {
    await part.getByRole("button", { name: "Each chat’s own model, model" }).click()
    await picker.getByRole("textbox").fill(model)
    await picker.getByRole("button", { name: new RegExp(`^${model}`, "i") }).first().click()
    await page.keyboard.press("Escape") // empties the search
    await page.keyboard.press("Escape")
    await expect(picker).toHaveCount(0)
  }
  await page.route("**/v1/reader", async (route) => { if (route.request().method() !== "PUT" || failed++) return route.continue(); await go.promise; await route.fulfill({ status: 409, json: { error: "That model isn’t there." } }) })
  await pick("GPT-5.5")
  await expect(part).toContainText("Saving")
  await button(page, "Use each chat’s own model again").click()
  go.resolve()
  await expect(part).not.toContainText("Saving")
  await expect(part.getByRole("alert")).toHaveCount(0)
  expect(server.asked.filter((a) => a === "PUT /v1/reader")).toHaveLength(1)

  server.lost = ["PUT /v1/reader"]
  await pick("GPT-4.1")
  await expect(part.getByRole("alert")).toContainText("It may not be saved")
  await expect(part.getByRole("button", { name: "GPT-4.1, model" })).toBeVisible() // it was
})

test("a Grok plan is signed in to with a code on xAI's page, and goes on by itself", { tag: "@grok.sign-in" }, async ({ page, open }) => {
  let now: object = { id: "s1", worked: false, problem: null }, signedIn = false, n = 0, down = true
  await page.route("**/v1/grok", (r) => r.fulfill({ json: { allowed: true, signedIn, others: true, note: "Each person signs in to their own." } }))
  await page.route("**/v1/grok/sign-in", (r) => r.fulfill({ json: r.request().method() === "POST" ? down ? { later: "Grok doesn't answer right now." } : { id: `s${++n}`, url: `https://accounts.x.ai/oauth2/device?user_code=CODE-${n}`, code: `CODE-${n}` } : { signedIn, now } }))
  await open("sign-in", { signedIn: true, after: "PUT /v1/me/password", path: "/settings/models" })
  await page.getByRole("button", { name: /^Grok plan/ }).click()
  await button(page, "Sign in at xAI").click()
  await expect(page.getByText("Grok doesn't answer right now. Fenir keeps trying.")).toBeVisible()
  await expect(button(page, "Pick another")).toBeVisible()
  down = false
  const link = page.getByRole("link", { name: "Open xAI’s page" })
  await expect(link).toBeFocused()
  await expect(link).toHaveAttribute("href", "https://accounts.x.ai/oauth2/device?user_code=CODE-1")
  await expect(page.getByText("CODE-1")).toBeVisible()
  // It was refused there, so it starts again with another code.
  now = { id: "s1", worked: false, problem: "The sign-in didn't work: it was refused on Grok's page. Start again." }
  await expect(problem(page).first()).toContainText("refused on Grok's page")
  await expect(button(page, "Sign in at xAI")).toBeFocused()
  now = { id: "s2", worked: false, problem: null }
  await button(page, "Sign in at xAI").click()
  await expect(page.getByText("CODE-2")).toBeVisible()
  // Another tab's sign-in saved one. This one is still waiting.
  signedIn = true
  await page.waitForResponse("**/v1/grok/sign-in")
  await page.waitForResponse("**/v1/grok/sign-in")
  await expect(page.getByText("CODE-2")).toBeVisible()
  now = { id: "s2", worked: true, problem: null }
  await expect(page.getByText("You’re signed in to your Grok plan.")).toBeVisible()
  await expect(page.getByRole("listitem").filter({ hasText: "Grok plan" })).toContainText("Only your own chats can use it.")
  await expect(page.getByRole("switch", { name: "Grok", exact: true })).toBeChecked()
})
