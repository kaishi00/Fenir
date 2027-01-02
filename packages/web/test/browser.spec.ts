// Watching a bot's browser, having it for a while, and what the bot asks before it does something there.
import { answers, button, expect, test } from "./app.ts"
import { question, switched, watched } from "./browsing.ts"

test("one takes the browser over, does something on the page in order, and gives it back", { tag: "@browser.takeover" }, async ({ page, open }, { project }) => {
  const s = await watched(page, open), its = s.panel, phone = project.name === "phone"
  await expect(its.getByText("Kiki has the browser.")).toBeVisible()
  // Until then the page is only to look at.
  await its.getByRole("img").click()
  expect(s.acts).toEqual([])
  await button(page, "Take over").click()
  await expect(its.getByText("You have the browser.")).toBeVisible()

  const box = (await its.getByRole("img").boundingBox())!, x = box.x + box.width / 4, y = box.y + box.height / 4
  if (phone) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
  await expect(page.getByLabel("Type into Kiki’s page")).toBeFocused()
  await page.keyboard.type("two words")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Enter")
  await expect.poll(() => s.acts.at(-1)).toEqual({ do: "key", key: "Enter" })
  const done = s.acts as { do?: string; text?: string; x?: number; y?: number; key?: string }[], at = done.find((a) => a.do === "down")!
  expect([Math.abs(at.x! - 320) <= 2, Math.abs(at.y! - 200) <= 2]).toEqual([true, true])
  expect(done.filter((a) => a.do === "text").map((a) => a.text).join("")).toBe("two words")
  expect(done.filter((a) => a.do !== "text" && a.do !== "move").map((a) => a.key ?? a.do ?? a)).toEqual(["person", "down", "up", "Backspace", "Shift+Tab", "Enter"])

  await its.getByLabel("Address").fill("other.test")
  await page.keyboard.press("Enter")
  await expect.poll(() => s.acts.at(-1)).toEqual({ do: "go", address: "other.test" })

  // Whoever closes it still has it, and hears so where they write.
  await button(page, "Close Kiki’s browser").click()
  await expect(page.getByText("You still have Kiki’s browser.")).toBeVisible()
  await page.getByRole("main").getByRole("button", { name: "Give it back" }).click()
  await expect(page.getByText("You still have Kiki’s browser.")).toHaveCount(0)
  expect(s.acts.at(-1)).toBe("bot")
})

test("a paste arrives as it is, before the browser goes back, and a picture that stays the same holds nothing up", { tag: "@browser.takeover" }, async ({ page, open }) => {
  const s = await watched(page, open), long = `one\ntwo ${"é".repeat(5000)}`, seen: number[] = []
  page.on("request", (r) => { if (r.url().endsWith("/browser/seen")) seen.push(r.postDataJSON().n) })
  for (const n of [2, 3]) s.show({ picture: { ...s.picture, n } })
  await expect.poll(() => seen.filter((n) => n > 1)).toEqual([2, 3])
  await button(page, "Take over").click()
  await expect(s.panel.getByText("You have the browser.")).toBeVisible()
  let go = () => {}
  const held = new Promise<void>((r) => { go = r })
  await page.route("**/browser/input", async (r) => { await held; await r.continue() })
  await page.getByLabel("Type into Kiki’s page").evaluate((e: HTMLTextAreaElement, text) => { e.value = text; e.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" })) }, long)
  await button(page, "Give it back").click()
  await expect(button(page, "Giving it back")).toBeVisible()
  go()
  await expect.poll(() => s.acts.at(-1)).toBe("bot")
  const typed = s.acts.slice(1, -1) as { do: string; text: string }[]
  expect([typed.every((a) => a.do === "text" && a.text.length <= 5000), typed.map((a) => a.text).join("")]).toEqual([true, long])
})

test("nothing goes to a page that was out of sight until its next picture is there", { tag: "@browser.takeover" }, async ({ page, open }) => {
  const s = await watched(page, open), field = page.getByLabel("Type into Kiki’s page")
  await button(page, "Take over").click()
  await expect(s.panel.getByText("You have the browser.")).toBeVisible()
  const sight = (state: string) => page.evaluate((state) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state }); document.dispatchEvent(new Event("visibilitychange")) }, state)
  await sight("hidden")
  await expect(s.panel.locator(".screen[data-lost]")).toBeVisible()
  await field.pressSequentially("a")
  // The browser was started again meanwhile, so what comes first has no picture yet.
  const { jpeg, ...bare } = { ...s.picture, turn: "person" as const }
  s.show({ picture: { ...bare, n: 2, title: "Again" } })
  await sight("visible")
  await expect(page.getByRole("img", { name: "Kiki’s page: Again" })).toBeVisible()
  await expect(s.panel.locator(".screen[data-lost]")).toBeVisible()
  await field.pressSequentially("b")
  // A question of the page's own can be answered all the same, and nothing else.
  s.show({ picture: { ...bare, n: 3, asks: "Leave the page?" } })
  await field.pressSequentially("b")
  await page.getByRole("group", { name: "The page asks" }).getByRole("button", { name: "OK" }).click()
  s.show({ picture: { ...bare, n: 4 } })
  await expect(s.panel.locator(".screen[data-lost]")).toBeVisible()
  await field.pressSequentially("b")
  s.show({ picture: { ...bare, jpeg: jpeg!, n: 5 } })
  await expect(s.panel.locator(".screen[data-lost]")).toHaveCount(0)
  await field.pressSequentially("c")
  await expect.poll(() => s.acts.at(-1)).toEqual({ do: "text", text: "c" })
  expect(s.acts.filter((x) => typeof x === "object")).toEqual([{ do: "answer", yes: true }, { do: "text", text: "c" }])
})

test("the page takes the size and the sharpness that it is shown in, and follows the panel", { tag: "@browser.sharp" }, async ({ page, open }, { project }) => {
  const sizes: { width: number; height: number; sharp: number }[] = []
  await page.route("**/browser/size", (r) => { sizes.push(r.request().postDataJSON()); return r.fulfill({ json: {} }) })
  const s = await watched(page, open), frame = s.panel.locator(".page-frame"), fits = async () => {
    const box = (await frame.boundingBox())!, sharp = await page.evaluate(() => devicePixelRatio)
    await expect.poll(() => sizes.at(-1)).toEqual({ width: Math.round(box.width), height: Math.round(box.height), sharp })
    return sizes.at(-1)!
  }
  const first = await fits()
  // All the room that the panel has is the page's.
  expect(first.height).toBeGreaterThan((await s.panel.boundingBox())!.height * 0.6)
  // A page of that shape fills it, and one of another shape is there whole.
  s.show({ picture: { ...s.picture, n: 2, title: "Fits", width: first.width, height: first.height } })
  await expect(page.getByRole("img", { name: "Fits" })).toBeVisible()
  const now = (await page.getByRole("img", { name: "Fits" }).boundingBox())!
  expect([Math.abs(now.width - first.width) < 2, Math.abs(now.height - first.height) < 2]).toEqual([true, true])
  s.show({ picture: { ...s.picture, n: 3, title: "Tall", width: 500, height: 3000 } })
  await expect(page.getByRole("img", { name: "Tall" })).toBeVisible()
  expect((await page.getByRole("img", { name: "Tall" }).boundingBox())!.height).toBeLessThan(first.height + 2)
  if (project.name === "phone") return
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width: width + 200, height: height + 100 })
  await expect.poll(() => sizes.at(-1)!.height).toBeGreaterThan(first.height)
  expect((await fits()).width).toBeGreaterThan(first.width)
})

test("a phone that is turned while one writes into the page gets a page of the new width, and its keyboard changes nothing", { tag: "@browser.sharp" }, async ({ page, open }, { project }) => {
  test.skip(project.name !== "phone", "only there the keyboard takes room")
  const sizes: { width: number; height: number }[] = []
  await page.route("**/browser/size", (r) => { sizes.push(r.request().postDataJSON()); return r.fulfill({ json: {} }) })
  const s = await watched(page, open), { width, height } = page.viewportSize()!
  s.show({ picture: { ...s.picture, n: 2, turn: "person" } })
  await s.panel.getByRole("textbox", { name: /page/i }).focus()
  await expect.poll(() => sizes.length).toBe(1)
  await page.setViewportSize({ width, height: height - 250 })
  await page.waitForTimeout(500)
  expect(sizes.length).toBe(1)
  await page.setViewportSize({ width: 700, height: 500 })
  await expect.poll(() => sizes.at(-1)!.width).toBeGreaterThan(sizes[0]!.width)
})

test("where everything is shown larger the page is too, and as sharp as before", { tag: ["@browser.sharp", "@app.size"] }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "nothing fits in less than it has")
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) { return key.startsWith("fenir.size") ? JSON.stringify({ all: 150 }) : get.call(this, key) }
  })
  await page.setViewportSize({ width: 1920, height: 1200 })
  const sizes: { width: number; height: number; sharp: number }[] = []
  await page.route("**/browser/size", (r) => { sizes.push(r.request().postDataJSON()); return r.fulfill({ json: {} }) })
  const s = await watched(page, open), sharp = await page.evaluate(() => devicePixelRatio * 1.5)
  await expect.poll(async () => { const box = (await s.panel.locator(".page-frame").boundingBox())!, at = sizes.at(-1); return at && [Math.abs(at.width * 1.5 - box.width) < 2, Math.abs(at.height * 1.5 - box.height) < 2, at.sharp === sharp] }).toEqual([true, true, true])
})

test("a press that ends beside the page ends at its edge", { tag: "@browser.takeover" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "a mouse")
  const s = await watched(page, open)
  await button(page, "Take over").click()
  await expect(s.panel.getByText("You have the browser.")).toBeVisible()
  const box = (await s.panel.getByRole("img").boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x - 30, box.y + box.height / 2)
  await page.mouse.up()
  await expect.poll(() => (s.acts.at(-1) as { do: string }).do).toBe("up")
  const { x, y } = s.acts.at(-1) as { x: number; y: number }
  expect([x < 5, Math.abs(y - 400) < 5]).toEqual([true, true])
})

test("a page's own question is answered, and a connection that breaks comes back by itself", { tag: "@browser.takeover" }, async ({ page, open }) => {
  const s = await watched(page, open)
  s.show({ picture: { ...s.picture, n: 2, turn: "person", asks: "Really pay?" } })
  const asks = page.getByRole("group", { name: "The page asks" })
  await expect(asks).toContainText("Really pay?")
  // Nothing else on the page goes on without an answer, and it says so.
  await button(page, "Back").click()
  await expect(s.panel.getByRole("alert")).toHaveText("Answer the page’s question first.")
  await asks.getByRole("button", { name: "Cancel" }).click()
  await expect.poll(() => s.acts).toEqual([{ do: "answer", yes: false }])
  await expect(s.panel.getByRole("alert")).toHaveCount(0)
  s.show({ picture: { ...s.picture, n: 3, turn: "person", asks: "Your name?", words: "Ana" } })
  await asks.getByLabel("Your answer").fill("Bea")
  await page.keyboard.press("Enter")
  await expect.poll(() => s.acts.at(-1)).toEqual({ do: "answer", yes: true, text: "Bea" })
  // One that didn't arrive is still open, so nothing else goes to the page.
  s.show({ picture: { ...s.picture, n: 4, turn: "person", asks: "Leave this page?" } })
  for (const [refused, says] of [[false, "It isn’t known whether that arrived."], [true, "The page didn’t take that."]] as const) {
    await page.route("**/browser/input", (r) => (refused ? r.fulfill({ json: { done: false } }) : r.abort()), { times: 1 })
    await asks.getByRole("button", { name: "Cancel" }).click()
    await expect(s.panel.getByRole("alert")).toContainText(says)
    await button(page, "Back").click()
    await expect(s.panel.getByRole("alert")).toHaveText("Answer the page’s question first.")
  }
  s.down = true
  await expect(s.panel.getByText("Connecting again")).toBeVisible()
  s.down = false
  await expect(s.panel.getByText("You have the browser.")).toBeVisible()
  s.show({ problem: "The browser on this computer ended." })
  await expect(s.panel.getByRole("alert").first()).toContainText("The browser on this computer ended.")
})

test("what a bot asks first waits for a press, and says afterwards what was answered", async ({ page, open }) => {
  const s = await switched(page, open), sent: unknown[] = []
  let lost = true
  await page.route("**/v1/approvals/approval-1", (r) => { sent.push(r.request().postDataJSON()); return lost ? r.abort() : r.fulfill({ json: { approval: { ...question, answer: "chat" } } }) })
  s.asks()
  const card = page.getByRole("group", { name: "Kiki asks first" })
  await expect(card.getByRole("button", { name: /^(For|Always|Don)/ })).toHaveText(["For this chat", "Always run exactly this", "Don’t run"])
  await expect(answers(page).last()).toContainText("Kiki is waiting for your answer")
  // Without an answer from Fenir, nothing is said to be allowed.
  await button(page, "For this chat").click()
  await expect(card.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible()
  lost = false
  await button(page, "For this chat").click()
  await expect(page.getByText("You allowed it for this chat.")).toBeVisible()
  await expect(card).toHaveCount(0)
  expect(sent).toEqual([{ answer: "chat" }, { answer: "chat" }])
})

test("before a site gets a file that the person didn't name, the card says which file and which site", { tag: "@browser.attach" }, async ({ page, open }) => {
  const s = await switched(page, open), file = { ...question, of: "file" as const, value: "forms.test 11111111-1111-4111-8111-111111111111 tax 2026.pdf", title: "Kiki wants to give forms.test the file “tax 2026.pdf”.", may: ["chat" as const] }
  s.did([file], true)
  const card = page.getByRole("group", { name: "Kiki asks first" })
  await expect(card).toContainText("forms.test the file “tax 2026.pdf”")
  await expect(card).toContainText("You didn’t send or name this file here, so it asks. Your yes counts for this file and this site, in this chat.")
  await expect(card.getByRole("button")).toHaveText(["Give it the file", "Don’t give it"])
  await expect(card.getByRole("link", { name: "Download it" })).toHaveAttribute("href", "/v1/files/11111111-1111-4111-8111-111111111111/content")
  s.did([{ ...file, answer: "declined" }], false)
  await expect(page.getByText("You said no, so the site didn’t get it.")).toBeVisible()
  await page.route("**/v1/bots/*/allowed", (r) => r.fulfill({ json: { browser: true, commands: ["off"], allowed: [{ of: "file", value: file.value, chat: true }, ...["22222222", "33333333"].map((code) => ({ of: "file", value: `forms.test ${code}-1111-4111-8111-111111111111 me.pdf`, chat: true }))] } }))
  await button(page, "Profile").click()
  await expect(button(page, "Ask again before “tax 2026.pdf” to forms.test")).toBeVisible()
  for (const code of ["22222222", "33333333"]) await expect(button(page, `Ask again before “me.pdf” (f-${code}) to forms.test`)).toBeVisible()
})

test("what a bot may always do is asked about again once that is taken back", async ({ page, open }) => {
  await switched(page, open, ["ls", "git status"])
  await button(page, "Profile").click()
  const taken = page.waitForRequest((r) => r.method() === "DELETE" && r.url().endsWith("/allowed"))
  await button(page, "Ask again before ls").click()
  expect((await taken).postDataJSON()).toEqual({ of: "command", value: "ls" })
  await expect(button(page, "Ask again before ls")).toHaveCount(0)
  await expect(button(page, "Ask again before git status")).toBeVisible()
})

test("whoever waits for a browser sees why, in the chat and where its page will be", { tag: "@browser.turns" }, async ({ page, open }) => {
  const s = await switched(page, open)
  s.did([{ kind: "browsed", queued: true }], true)
  await expect(page.getByText("Waiting for a browser to be free")).toBeVisible()
  await expect(page.getByText("As many are in use here as can run at once.")).toBeVisible()
  s.show({ picture: { n: 1, width: 1280, height: 800, address: "", title: "", tab: 1, tabs: 0, turn: "bot", queued: true } })
  await button(page, "Watch").click()
  await expect(page.getByText("Kiki’s opens when one is free.")).toBeVisible()
  s.show({ picture: { n: 2, width: 1280, height: 800, address: "", title: "", tab: 1, tabs: 0, turn: "bot" } })
  await expect(page.getByText("No page is open.")).toBeVisible()
  s.did([{ kind: "browsed" }], true)
  await expect(page.getByText("Waiting for a browser")).toHaveCount(0)
})

test("a bot that waits for its browser says so, and goes on without it when told to", { tag: "@browser.waits" }, async ({ page, open }) => {
  const s = await switched(page, open)
  s.did([{ kind: "browsed", yours: true }], true)
  const card = page.getByRole("group", { name: "Kiki waits for its browser" })
  await expect(card).toContainText("waits for as long as you need it")
  const told = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/browser/without"))
  await card.getByRole("button", { name: "Go on without it" }).click()
  await told
  s.did([{ kind: "browsed" }], true)
  await expect(card).toHaveCount(0)
})

test("a bot asks for what only its person can do in the browser", { tag: "@browser.waits" }, async ({ page, open }) => {
  const s = await switched(page, open)
  s.did([{ kind: "approval", id: "need-1", of: "at-browser", value: "chat-2", title: "Kiki needs you in its browser: Sign in to the shop", may: ["once"], answer: "open" }], true)
  const card = page.getByRole("group", { name: "Kiki asks first" })
  await expect(card).toContainText("Sign in to the shop")
  await expect(card.getByRole("button", { name: "Go on without it" })).toBeVisible()
  await expect(card.getByRole("button", { name: "It’s done" })).toBeVisible()
  await card.getByRole("button", { name: "Open the browser" }).click()
  await expect(page.getByRole("button", { name: "Open the browser" })).toBeVisible()
})

test("a bot asks before it changes how Fenir is reached", { tag: "@admin.access" }, async ({ page, open }) => {
  const s = await switched(page, open), is = { kind: "approval" as const, id: "need-1", of: "access" as const, value: "address https://fenir.example.com/", title: "Kiki wants Fenir to be reached at https://fenir.example.com/", may: ["once" as const] }
  s.did([{ ...is, answer: "open" }], true)
  const card = page.getByRole("group", { name: "Kiki asks first" })
  await expect(card).toContainText("https://fenir.example.com/")
  await expect(card).toContainText("It counts for everyone here")
  await expect(card.getByRole("button")).toHaveText(["Change it", "Leave it as it is"])
  s.did([{ ...is, answer: "once" }], true)
  await expect(page.getByText("You had it changed.")).toBeVisible()
})

test("from Home, what a bot needs in its browser opens that browser beside its chat", { tag: "@browser.waits" }, async ({ page, open }) => {
  const s = await switched(page, open)
  s.did([{ kind: "approval", id: "need-1", of: "at-browser", value: "chat-2", title: "Kiki needs you in its browser: Sign in to the shop", may: ["once"], answer: "open" }], true)
  const chat = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string }[])).find((c) => c.id === "chat-2")!
  s.tell({ kind: "chat", chat: { ...chat, n: 99_000, doing: "asks" } } as never)
  await page.evaluate(() => { history.pushState(null, "", "/"); dispatchEvent(new PopStateEvent("popstate")) })
  const card = page.getByRole("article", { name: /^Kiki needs you/ })
  await card.getByRole("button", { name: "Open the browser" }).click()
  await expect(page).toHaveURL(/chat-2/)
  await expect(page.getByRole("complementary", { name: "Kiki’s browser" })).toBeVisible()
})

test("Home shows a bot that waits for its browser, with the way to give it back", { tag: "@browser.waits" }, async ({ page, open }) => {
  const s = await switched(page, open)
  s.did([{ kind: "browsed", yours: true }], true)
  const chat = (await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string }[])).find((c) => c.id === "chat-2")!
  s.tell({ kind: "chat", chat: { ...chat, n: 99_000, doing: "asks" } } as never)
  await page.evaluate(() => { history.pushState(null, "", "/"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(page.getByRole("article", { name: /^Kiki needs you/ }).getByRole("button", { name: "Go on without it" })).toBeVisible()
})

test("a chat says when its bot goes on because it got its browser back", { tag: "@browser.takeover" }, async ({ page, open }) => {
  const s = await switched(page, open), last = await page.evaluate(async () => (await (await fetch("/v1/chats/chat-2/messages")).json()).messages.at(-1))
  s.tell({ kind: "message", message: { id: "back-1", chat: "chat-2", n: last.n + 2000, created: last.created + 1, text: "", from: "fenir", card: { kind: "back" } } })
  await expect(page.getByText("You gave the browser back")).toBeVisible()
})

test("the owner lets a bot administer Fenir, is told what that is, and sees what it changed", { tag: ["@admin.allow", "@admin.do"] }, async ({ page, open }) => {
  const s = await switched(page, open), it = page.getByRole("switch", { name: "Allow this bot to administer Fenir" })
  await button(page, "Profile").click()
  await expect(it).toHaveCount(0) // someone who isn't the owner
  await page.route("**/v1/bots/*/allowed", (r) => r.fulfill({ json: { browser: true, commands: ["off", "contained", "ask", "trusted"], administer: true, allowed: [] } }))
  s.tell({ kind: "bot", bot: { ...s.kiki, n: s.kiki.n + 2000, browser: true, commands: "trusted" } })
  await expect(it).not.toBeChecked()
  await expect(it).toHaveAccessibleDescription(/without asking.*stay yours/)
  await expect(page.getByText("also with this off")).toBeVisible()
  const sent: unknown[] = []
  await page.route("**/v1/bots/bot-2", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { bot: { ...s.kiki, n: s.kiki.n + 3000, browser: true, commands: "trusted", administers: true } } }) })
  await it.click()
  await expect(it).toBeChecked()
  expect(sent).toEqual([{ administers: true }])
  s.did([{ kind: "administered", id: "a", name: "task_tokens", was: "50000", now: "none" }, { kind: "administered", id: "b", name: "bot_instructions", bot: "Fern", was: "", now: "" }, { kind: "administered", id: "c", name: "bot_name", bot: "chat", was: "none", now: "chat" }], false)
  await expect(page.getByText("Changed how many tokens a task may use from 50000 to no limit.")).toBeVisible()
  await expect(page.getByText("Changed the instructions of Fern. The text before is in its profile.")).toBeVisible()
  await expect(page.getByText("Renamed the bot none to chat.")).toBeVisible()
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
})

test("what a bot may do is asked for again when it didn't come", async ({ page, open }) => {
  const s = await switched(page, open, ["ls"])
  let lost = true
  await page.route("**/v1/bots/*/allowed", (r) => (lost ? r.abort() : r.fallback()))
  await button(page, "Profile").click()
  const problem = page.getByRole("alert").filter({ hasText: "browser" })
  await expect(problem).toBeVisible()
  await expect(page.getByRole("switch", { name: "Its own browser" })).toHaveCount(0)
  lost = false
  await button(page, "Try again").click()
  await expect(page.getByRole("switch", { name: "Its own browser" })).toBeVisible()
  await expect(button(page, "Ask again before ls")).toBeVisible()
  await expect(problem).toHaveCount(0)
  // What stands there can be old once it doesn't come again.
  lost = true
  s.tell({ kind: "bot", bot: { ...s.kiki, n: s.kiki.n + 2000, browser: true, commands: "contained" } })
  await expect(problem).toContainText("can be old")
  lost = false
  await button(page, "Try again").click()
  await expect(problem).toHaveCount(0)
})

test("what a bot may do is what the last answer says, also when an older one comes after it", async ({ page, open }) => {
  const s = await switched(page, open), late = Promise.withResolvers<void>(), has = (values: string[]) => ({ json: { browser: true, commands: ["off", "contained"], allowed: values.map((value) => ({ of: "command", value })) } })
  let n = 0, came = false
  await page.route("**/v1/bots/*/allowed", async (r) => { if (++n > 1) return r.fulfill(has(["pwd"])); await late.promise; await r.fulfill(has(["ls"])); came = true })
  await button(page, "Profile").click()
  await expect.poll(() => n).toBe(1)
  s.tell({ kind: "bot", bot: { ...s.kiki, n: s.kiki.n + 2000, browser: true, commands: "contained" } })
  await expect(button(page, "Ask again before pwd")).toBeVisible()
  late.resolve()
  await expect.poll(() => came).toBe(true)
  await page.waitForTimeout(200)
  await expect(button(page, "Ask again before pwd")).toBeVisible()
})

test("a command is shown as it is, with how it went and what it printed, and one that runs can be stopped", { tag: "@commands.see" }, async ({ page, open }) => {
  const s = await switched(page, open), stops: string[] = []
  await page.route("**/commands/*/stop", (r) => { stops.push(new URL(r.request().url()).pathname); return r.fulfill({ json: {} }) })
  const one = { kind: "command" as const, boxed: true, sites: [], code: null, why: null, output: null }
  s.did([{ ...one, id: "c-1", text: "ls -la\necho two", state: "ended", code: 0, output: { head: "a.txt", tail: "", bytes: 5 } }, { ...one, id: "c-2", text: "make test", state: "ended", code: 2 }, { ...one, id: "c-3", text: "sleep 90", state: "running" }], true)
  const row = (name: string) => page.getByRole("button", { name, exact: true })
  await row("Ran ls -la").click()
  await expect(page.getByRole("region", { name: "Code, Command" })).toHaveText("ls -la\necho two")
  await expect(page.getByRole("region", { name: "Code, What it printed" })).toHaveText("a.txt")
  await expect(row("Ended with error 2 make test")).toBeVisible()
  await button(page, "Stop sleep 90").click()
  await expect.poll(() => stops).toEqual(["/v1/chats/chat-2/commands/c-3/stop"])
  s.did([{ ...one, id: "c-3", text: "sleep 90", state: "stopped" }], false)
  await expect(row("Stopped sleep 90")).toBeVisible()
  await expect(button(page, "Stop sleep 90")).toHaveCount(0)
  s.did([{ ...one, id: "c-3", text: "sleep 90", state: "ended", code: 0, rest: "lost" }, { ...one, id: "c-4", text: "make all", state: "ended", code: 0, rest: "lost", output: { head: "begins", tail: "ends", bytes: 5000 } }, { ...one, id: "c-5", text: "make docs", state: "ended", code: 0, rest: "saved", output: { head: "begins", tail: "ends", bytes: 5000 } }], false)
  await row("Ran sleep 90").click()
  await expect(page.getByText("What it printed isn’t kept anymore.")).toBeVisible()
  await row("Ran make all").click()
  await expect(page.getByRole("region", { name: "Code, What it printed" })).toContainText("4,990 more bytes, which weren’t kept")
  await row("Ran make docs").click()
  await expect(page.getByRole("link", { name: "Download all that make docs printed" })).toHaveAttribute("href", "/v1/chats/chat-2/commands/c-5/output")
})

test("a long command is shown whole before it is allowed", { tag: "@commands.ask" }, async ({ page, open }) => {
  const s = await switched(page, open), lines = Array.from({ length: 60 }, (_, i) => `echo ${i}`)
  s.did([{ ...question, value: lines.join("\n") }], true)
  await expect(page.getByRole("group", { name: "Kiki asks first" }).getByRole("region", { name: "Code, Command" })).toHaveText(lines.join("\n"))
})

test("a question about sites shows the command that wants them, and one about an unknown end asks what happened", async ({ page, open }) => {
  const s = await switched(page, open), card = page.getByRole("group", { name: "Kiki asks first" })
  s.did([{ ...question, of: "site", value: "a.test b.test", title: "Kiki wants to run a command that reaches 2 sites.", may: ["once", "chat", "always"], command: "curl https://a.test" }], true)
  await expect(card.getByRole("region", { name: "Code, Command" })).toHaveText("curl https://a.test")
  await expect(card).toContainText("It reaches a.test, b.test.")
  await expect(card.getByRole("button", { name: /^(Run|For|Always|Don)/ })).toHaveText(["Run once", "For this chat", "Always allow these sites", "Don’t run"])
  await expect(card).toContainText("Apart from these it reaches nothing")
  s.did([{ ...question, id: "approval-3", of: "site", value: "192.168.1.5", title: "Kiki wants to run a command that reaches 192.168.1.5 and can reach any public site.", may: ["once", "chat", "always"], command: "curl http://192.168.1.5", web: true }], true)
  await expect(card).toContainText("What it finds there can go out to any site.")
  s.did([{ ...question, id: "approval-2", of: "doubt", value: "x", title: "Nobody knows how this command ended.", may: ["happened", "again"], command: "git push" }], true)
  await expect(card.getByRole("button", { name: /^(It|Run|Leave)/ })).toHaveText(["It worked", "Run it again", "Leave it"])
})

test("a question in work from another bot says that a yes for good is for these two", { tag: "@bot.hand-over" }, async ({ page, open }) => {
  const s = await switched(page, open), card = page.getByRole("group", { name: "Kiki asks first" }), giver = "a-bot-that-is-not-here"
  s.did([{ ...question, of: "browser", value: giver, giver, title: "Kiki wants to use its own browser for work that Fenir gave it. Kiki may be signed in to sites there that Fenir isn’t.", may: ["always"] }], true)
  await expect(card).toContainText("You are asked only once for these two.")
  await expect(card.getByRole("button")).toHaveText(["Allow from now on", "Don’t allow"])
  s.did([{ ...question, id: "approval-2", giver }], true)
  await expect(card.getByRole("button", { name: /^(For|Always|Don)/ })).toHaveText(["For this chat", "Always run exactly this for the other bot", "Don’t run"])
  await expect(card).toContainText("whenever Kiki works for the other bot")
  await expect(card).toContainText("all that your own account")
  s.did([{ ...question, id: "approval-3", giver, command: "npm install", boxed: true }], true)
  await expect(card).toContainText("It changes only its own folder")
  await expect(card).not.toContainText("your own account")
  s.did([{ ...question, id: "approval-4", giver, command: "npm install", boxed: true, web: true }], true)
  await expect(card).toContainText("What it finds can go out to any site.")
  await expect(card).not.toContainText("only the sites above")
})

test("a stopped task goes on with a button that says what is passed on to it", { tag: "@task.steer" }, async ({ page, open }) => {
  const s = await switched(page, open), card = page.getByRole("group", { name: "Kiki asks first" }), it = { ...question, of: "resume" as const, value: "task-1", title: "“Ticket checks” was stopped. Let it go on?", may: ["once" as const], command: "Check NEW72 too" }
  s.did([it], true)
  await expect(card).toContainText("“Ticket checks” was stopped. Let it go on?")
  await expect(card.getByRole("region", { name: "Code, Passed on to it" })).toHaveText("Check NEW72 too")
  await expect(card).toContainText("Only you can let it go on. A message instead of an answer leaves it stopped.")
  await expect(card.getByRole("button", { name: /^(Go|Leave)/ })).toHaveText(["Go on", "Leave it stopped"])
  s.did([{ ...it, answer: "declined" }], false)
  await expect(page.getByText("You left it stopped.")).toBeVisible()
})

test("what a chat's commands left can be cleared, and a refusal is said", { tag: "@work.clear" }, async ({ page, open }) => {
  await switched(page, open)
  let answers = 0
  await page.route("**/v1/chats/chat-2", (r) => r.fulfill({ json: { memories: 0, ran: true } }))
  await page.route("**/v1/chats/chat-2/commands/files", (r) => (answers++ ? r.fulfill({ json: {} }) : r.fulfill({ status: 409, json: { error: "A command of this chat still runs. Stop it first" } })))
  await button(page, "Profile").click()
  await button(page, "Clear the files").click()
  await expect(button(page, "Keep them")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(button(page, "Clear the files")).toBeFocused()
  expect(answers).toBe(0)
  for (const said of ["A command of this chat still runs. Stop it first.", "They are cleared."]) {
    await button(page, "Clear the files").click()
    await page.getByRole("button", { name: "Clear the files" }).click()
    await expect(page.getByText(said, { exact: true })).toBeVisible()
  }
  // It goes on while the profile is closed, and is shown when that is open again.
  const hold = Promise.withResolvers<void>()
  await page.route("**/v1/chats/chat-2/commands/files", async (r) => { answers++; await hold.promise; await r.fulfill({ json: {} }) })
  const before = answers
  await button(page, "Clear the files").click()
  await page.getByRole("button", { name: "Clear the files" }).click()
  await expect(button(page, "Clearing")).toBeVisible()
  await page.getByLabel("About this chat").getByTitle("Close").click()
  await expect(button(page, "Clearing")).toHaveCount(0)
  await button(page, "Profile").click()
  await button(page, "Clearing").press("Enter")
  hold.resolve()
  await expect(page.getByText("They are cleared.", { exact: true })).toBeVisible()
  expect(answers - before).toBe(1)
})

test("what a bot may do with commands is chosen on its page", { tag: "@commands.choose" }, async ({ page, open }) => {
  await switched(page, open)
  await button(page, "Profile").click()
  const group = page.getByRole("radiogroup", { name: "Commands on Fenir’s computer" })
  await expect(group.getByRole("radio")).toHaveText(["Off", "In a box", "Ask first", "Never ask"])
  await expect(group.getByRole("radio", { name: "In a box" })).toBeChecked()
  await page.route("**/v1/bots/bot-2", (r) => r.request().method() === "PATCH" ? r.abort() : r.fallback())
  const sent = page.waitForRequest((r) => r.method() === "PATCH")
  await group.getByRole("radio", { name: "Ask first" }).click()
  expect((await sent).postDataJSON()).toEqual({ commands: "ask" })
  await expect(page.getByText("Kiki shows you each one before it runs.", { exact: false })).toBeVisible()
})

test("in Fenir's app the page gives way to a menu that opens over any part of it", { tag: "@browser.app" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "the app is for computers")
  await page.addInitScript(() => {
    const w = globalThis as any, hears: ((t: object) => void)[] = []
    w.places = []
    w.fenirApp = {
      browser: async (a: any) => { if (a.do === "at") w.places.push(a.at); if (a.do === "show") setTimeout(() => { for (const f of hears) f({ chat: a.chat, stand: { address: "http://shop.test/", title: "Shop", tab: 1, tabs: 1, all: [{ title: "Shop", address: "http://shop.test/" }], turn: "bot", waits: false, paused: false } }) }) },
      onBrowser: (f: (t: object) => void) => { hears.push(f); return () => {} },
    }
  })
  const s = await switched(page, open), at = () => page.evaluate(() => (globalThis as any).places.at(-1))
  s.did([{ kind: "browsed" }], true)
  await button(page, "Watch").click()
  await expect(page.getByText("Kiki has the browser.")).toBeVisible()
  await expect.poll(at).toMatchObject({ width: expect.any(Number) })
  // Between the places where something large would be noticed.
  await page.evaluate(({ x, y, width, height }) => { const m = document.body.appendChild(document.createElement("div")); m.setAttribute("role", "menu"); m.style.cssText = `position:fixed;z-index:30;left:${x + width * 0.2}px;top:${y + height * 0.2}px;width:60px;height:40px` }, await at())
  await expect.poll(at).toBe(null)
  await page.evaluate(() => document.body.lastElementChild!.remove())
  await expect.poll(at).toMatchObject({ width: expect.any(Number) })
})
