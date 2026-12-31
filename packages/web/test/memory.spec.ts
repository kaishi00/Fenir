// What a bot remembers, in its chats and on its page, against what a real server was recorded saying.
import fs from "node:fs/promises"
import type { Page } from "@playwright/test"
import { answers, button, expect, recording, test } from "./app.ts"

/** The bots in the saved copy. It is written up to a second after they came. */
const savedBots = (page: Page) => page.evaluate(() => new Promise<string[]>((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { const head = r.result.transaction("saved").objectStore("saved").get("head"); head.onsuccess = () => { r.result.close(); done(Object.keys(head.result?.bots ?? {})) } } }))

const known = { signedIn: true, path: "/bot/bot-1/memory" }
const all = (page: Page) => page.getByRole("list", { name: "What Fenir remembers" }).locator(":scope > li")
const more = (page: Page, what: RegExp | string) => page.getByRole("button", { name: what })
const item = (page: Page, name: string) => page.getByRole("menuitem", { name })

test("what a bot remembered stands under its answer, and one press takes it back", { tag: "@memory.remember" }, async ({ page, open }) => {
  const server = await open("memory", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/chat/chat-2" })
  await expect(answers(page).first()).toContainText("Remembered: Lives in Boston")
  await expect(answers(page).last()).toContainText("Remembered: Teaches maths")
  server.slowMs = 300
  await button(page, "Undo: Teaches maths").click()
  await expect(button(page, "Undo: Teaches maths")).toHaveText("Undoing")
  await expect(answers(page).last()).toContainText("Not remembered: Teaches maths")
  await expect(answers(page).last().getByRole("button", { name: /^Undo/ })).toHaveCount(0)
  expect(server.unknown).toEqual([])
})

test("a fact from a page says so at the answer and among the memories, and is put right there", { tag: "@memory.source" }, async ({ page, open }) => {
  const source = { kind: "page", name: "Schools in Boston", address: "https://boston.example/schools" }
  const of = JSON.parse(JSON.stringify(recording("memory")), (_, v) => ((v?.kind === "remembered" || v?.basis) && v.text === "Teaches maths" ? { ...v, source } : v))
  const right = { id: "memory-right", text: "Teaches physics" }, memory = { ...right, basis: "said", chat: null, message: null, created: Date.now(), about: null, applies: null, history: [] }
  of.steps.push({ ask: { method: "PATCH", path: "/v1/bots/bot-1/memory/memory-2", body: right }, status: 200, answer: { memory } })
  const server = await open(of, { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/chat/chat-2" }), last = answers(page).last()
  await expect(last).toContainText("Remembered: Teaches maths, from boston.example")
  await expect(last.getByRole("link", { name: "boston.example" })).toHaveAttribute("href", source.address)
  await expect(answers(page).first()).not.toContainText("from")
  await button(page, "Correct: Teaches maths").click()
  await expect(page.getByLabel("What is right")).toHaveValue("Teaches maths")
  await page.getByLabel("What is right").fill("Teaches physics")
  await button(page, "Save").click()
  await expect.poll(() => server.asked.filter((a) => a.startsWith("PATCH")).length).toBe(1)
  await expect(last).toContainText("Teaches physics")
  await expect(button(page, "Correct: Teaches maths")).toHaveCount(0)
})

test("restrictions that had no room beside a message are counted under the answer, with the way to all of them", { tag: "@memory.limits" }, async ({ page, open }) => {
  const of = JSON.parse(JSON.stringify(recording("memory")), (_, v) => (v?.kind === "remembered" && v.text === "Teaches maths" ? { kind: "left-out", count: 3 } : v))
  await open(of, { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/chat/chat-2" })
  await expect(answers(page).last()).toContainText("3 important restrictions of yours didn’t fit beside this message, so Fenir may not have kept to them.")
  await answers(page).last().getByRole("link", { name: "See what it remembers" }).click()
  await expect(all(page).first()).toBeVisible()
})

test("what someone wrote is remembered from its menu, as they put it", { tag: "@memory.remember" }, async ({ page, open }) => {
  const server = await open("memory", { signedIn: true, after: "POST /v1/chats/chat-2/messages #3", path: "/chat/chat-2" })
  const last = page.locator(".row").filter({ hasText: "You: I’m allergic to walnuts" })
  await last.hover()
  await last.getByRole("button", { name: "More for your message" }).click()
  await item(page, "Remember this").click()
  const box = page.getByRole("textbox", { name: "What to remember" })
  await expect(box).toBeFocused()
  await expect(box).toHaveValue("I’m allergic to walnuts")
  server.slowMs = 300
  await box.press("Enter")
  await expect(last).toContainText("Remembering: I’m allergic to walnuts")
  await expect(last).toContainText("Remembered: I’m allergic to walnuts")
  await expect(button(page, "Undo: I’m allergic to walnuts")).toBeVisible()
  expect(server.unknown).toEqual([])
})

test("what is written without a connection stays, and is saved once when it is back", { tag: "@memory.remember" }, async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory" })
  await expect(all(page)).toHaveCount(2)
  server.down = true
  await button(page, "Add").click()
  await page.getByRole("textbox", { name: "What Fenir should remember" }).fill("The bins go out on Thursday")
  await button(page, "Remember it").click()
  await expect(all(page).first()).toContainText("Not saved yet")
  await expect(button(page, "Add")).toBeFocused()
  server.down = false
  await page.reload()
  await expect(all(page).first()).toContainText("The bins go out on Thursday")
  await expect(all(page).first()).not.toContainText(/Saving|saved yet/)
  await expect(all(page)).toHaveCount(3)
  expect(server.unknown).toEqual([])
})

test("a list that was asked for before one was saved, and comes after it, doesn't take that away", { tag: "@memory.remember" }, async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory" })
  await expect(all(page)).toHaveCount(2)
  server.down = true
  await button(page, "Add").click()
  await page.getByRole("textbox", { name: "What Fenir should remember" }).fill("The bins go out on Thursday")
  await button(page, "Remember it").click()
  await expect(all(page).first()).toContainText("Not saved yet")
  const saved = Promise.withResolvers<void>(), read = Promise.withResolvers<void>()
  let lists = 0, fresh = false
  page.on("framenavigated", () => { fresh = true })
  page.on("response", (r) => { if (r.request().method() === "POST" && r.url().endsWith("/memory")) saved.resolve() })
  await page.route("**/v1/bots/bot-1/memory", async (route) => {
    if (!fresh) return route.abort() // The page before the reload tries again by itself, and its answer would be lost with it.
    if (route.request().method() === "POST") await read.promise
    if (route.request().method() !== "GET" || lists++) return route.continue()
    const old = await route.fetch()
    read.resolve()
    await saved.promise
    await new Promise((go) => setTimeout(go, 100))
    await route.fulfill({ response: old })
  })
  server.down = false
  await page.reload()
  await saved.promise
  await page.waitForTimeout(500) // until the old list is there too
  await expect(all(page)).toHaveCount(3)
  await expect(all(page).first()).toContainText("The bins go out on Thursday")
  expect(server.unknown).toEqual([])
})

test("one is corrected in place, and what it was before can be put back", { tag: "@memory.correct" }, async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory #2" })
  await more(page, /^More for “The bins/).click()
  await item(page, "Correct it").click()
  const box = page.getByRole("textbox", { name: "What is right" })
  await box.fill("The bins go out on Friday")
  server.slowMs = 200
  await box.press("Enter")
  await expect(all(page).first()).toContainText("The bins go out on Friday")
  await expect(all(page).first()).toContainText("Saving")
  await more(page, "More for “The bins go out on Friday”").click()
  await item(page, "See what it was before").click()
  await expect(all(page).first()).toContainText("The bins go out on Thursday")
  server.skipTo("POST /v1/bots/bot-1/memory #3")
  await button(page, "Put it back: The bins go out on Thursday").click()
  await expect(all(page).filter({ hasText: "Friday" })).toHaveCount(0)
  await expect(all(page).first()).toContainText("The bins go out on Thursday")
  await expect(all(page)).toHaveCount(3)
  expect(server.unknown).toEqual([])
})

test("the menu of one is used with the arrow keys", { tag: "@memory.correct" }, async ({ page, open }) => {
  await open("memory", { ...known, after: "PATCH /v1/bots/bot-1/memory/memory-4" })
  await more(page, /^More for “Lives in Boston/).press("Enter")
  await expect(item(page, "Correct it")).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(item(page, "See where it’s from")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
})

test("where one comes from opens in a tab of its own too", { tag: "@memory.remember" }, async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "PATCH /v1/bots/bot-1/memory/memory-4" })
  await more(page, /^More for “Lives in Boston/).click()
  const to = await item(page, "See where it’s from").getAttribute("href")
  await page.goto(server.url + to)
  await expect(page.locator('.row[data-row="message-1"]')).toBeFocused()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
})

test("only the words that are marked are remembered, and what waits shows again after a reload", { tag: "@memory.remember" }, async ({ page, open }) => {
  await open("memory", { signedIn: true, after: "POST /v1/chats/chat-2/messages #3", path: "/chat/chat-2" })
  const last = page.locator(".row").filter({ hasText: "You: I’m allergic to walnuts" })
  await last.hover()
  await last.evaluate((row) => {
    const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.textContent!.indexOf("walnuts")
      if (at >= 0) return getSelection()!.setBaseAndExtent(n, at, n, at + 7)
    }
  })
  await last.getByRole("button", { name: "More for your message" }).click()
  await item(page, "Remember this").click()
  const box = page.getByRole("textbox", { name: "What to remember" })
  await expect(box).toHaveValue("walnuts")
  await page.route("**/v1/bots/bot-1/memory", (r) => r.abort()) // it never gets there
  await box.press("Enter")
  await expect(last).toContainText("walnuts")
  await expect.poll(() => page.evaluate(() => localStorage.getItem("fenir.memories") ?? "")).toContain("walnuts")
  await page.reload()
  await expect(last).toContainText("To remember when the connection is back: walnuts")
})

test("what a deleted bot remembered leaves this device, also when it was away for long", { tag: "@bot.make" }, async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory" })
  await expect(all(page)).toHaveCount(2)
  const saved = () => page.evaluate(() => localStorage.getItem("fenir.memories") ?? "")
  await expect.poll(saved).toContain("Boston")
  server.tell({ kind: "far-behind", gone: [], bots: ["bot-1"] })
  await expect.poll(saved).not.toContain("Boston")
})

test("they are searched, and a link leads to the message that one comes from", { tag: "@memory.remember" }, async ({ page, open }) => {
  await open("memory", { ...known, after: "PATCH /v1/bots/bot-1/memory/memory-4" })
  await page.getByRole("searchbox", { name: "Search what Fenir remembers" }).fill("bins")
  await expect(all(page)).toHaveCount(1)
  await page.getByRole("searchbox").fill("")
  await more(page, /^More for “Lives in Boston/).click()
  await item(page, "See where it’s from").click()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
  await expect(page.locator('.row[data-row="message-1"]')).toBeFocused()
  await expect(page.locator('.row[data-row="message-1"]')).toBeInViewport()
})

test("a secret isn't saved, and what was written stays to be changed", { tag: "@memory.remember" }, async ({ page, open }) => {
  await open("memory", { ...known, after: "PATCH /v1/bots/bot-1/memory/memory-4" })
  await button(page, "Add").click()
  await page.getByRole("textbox", { name: "What Fenir should remember" }).fill("My password is hunter2!")
  await button(page, "Remember it").click()
  await expect(all(page).first()).toContainText("This looks like a password")
  await button(page, "Let go of it").click()
  await expect(all(page)).toHaveCount(3)
})

test("all of it can be taken along as a file", async ({ page, open }) => {
  await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory #3" })
  const file = page.waitForEvent("download")
  await button(page, "Download to read").click()
  expect((await file).suggestedFilename()).toBe("fenir-memory.md")
  expect(await fs.readFile(await (await file).path(), "utf8")).toContain("- The bins go out on Friday")
})

test("the page is there at once from its saved copy, follows other devices, and leaves with its person", async ({ page, open }) => {
  const server = await open("memory", { ...known, after: "POST /v1/bots/bot-1/memory" })
  await expect(all(page)).toHaveCount(2)
  await expect.poll(() => savedBots(page)).toEqual(["bot-1"])
  server.slowMs = 5000
  await page.reload()
  await expect(all(page)).toHaveCount(2, { timeout: 2500 })
  server.slowMs = 0
  server.skipTo("POST /v1/bots/bot-1/memory #2")
  server.tell({ kind: "changed", what: "memory" })
  await expect(all(page)).toHaveCount(3, { timeout: 12_000 })
  server.end()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByText("This device was signed out.")).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Boston")
})

const forgets = { signedIn: true, path: "/bot/bot-1/memory", after: "PUT /v1/profile" }
const place = (page: Page, text: RegExp) => page.getByRole("checkbox", { name: text })

test("before one is forgotten, the other places that say it are shown to look over", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { ...forgets })
  await more(page, /^More for “I’m allergic/).click()
  server.slowMs = 300
  await item(page, "Forget it").click()
  const one = all(page).filter({ hasText: "I’m allergic" }).first()
  await expect(one).toContainText("Looking for where else it was said")
  await expect(one).toContainText("5 other places say this too")
  await expect(one).toContainText("completely different words can be missed")
  await expect(one).toContainText("You also wrote it in About you")
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(5)
  for (const p of await place(page, /neighbours/).all()) await p.uncheck()
  await page.getByRole("link", { name: "About you", exact: true }).click()
  await expect(page).toHaveURL(/settings/)
  await page.goBack()
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(3)
  // One goes to look at a place, and finds everything as it was.
  await page.getByRole("link", { name: /^See it in its chat: So no walnuts/ }).click()
  await expect(page.locator('.row[data-row="message-4"]')).toBeFocused()
  await page.goBack()
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(3)
  await button(page, "Forget it").click()
  await expect(button(page, "Forgetting")).toBeVisible()
  await expect(one).toContainText("Forgotten: I’m allergic to walnuts")
  await expect(one.getByRole("checkbox")).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem("fenir.memories"))).not.toContain("walnuts")
  await button(page, "Undo: I’m allergic to walnuts").click()
  await expect(more(page, /^More for “I’m allergic/)).toBeVisible()
  await expect(all(page)).toHaveCount(2)
})

test("one that was said nowhere else is forgotten without another question, and goes for good after ten minutes", { tag: "@memory.forget" }, async ({ page, open }) => {
  await page.clock.install()
  await open("forget", { ...forgets, after: "POST /v1/bots/bot-1/forgets/forget-1/undo" })
  await more(page, /^More for “Plays chess/).click()
  await item(page, "Forget it").click()
  await expect(all(page).first()).toContainText("Forgotten: Plays chess on Sundays")
  await expect(all(page).first().locator(".remembered")).toBeFocused()
  await page.clock.fastForward("11:00")
  await expect(all(page)).toHaveCount(1)
  await expect(page.getByText("chess")).toHaveCount(0)
})

test("closed before its other places are found, one isn't forgotten", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { ...forgets, after: "POST /v1/bots/bot-1/forgets/forget-1/undo" }), go = Promise.withResolvers<void>()
  await page.route("**/places", async (route) => { await go.promise; await route.continue() })
  await more(page, /^More for “Plays chess/).click()
  await item(page, "Forget it").click()
  await expect(all(page).first()).toContainText("Looking for where else it was said")
  const came = page.waitForResponse("**/places")
  await button(page, "Keep it").click()
  go.resolve()
  await came
  await expect(all(page).first()).not.toContainText("Looking for")
  expect(server.asked.filter((a) => a.startsWith("DELETE"))).toEqual([])
})

test("when the answer is lost, asking again finds out, and it can still be taken back", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { ...forgets, after: "POST /v1/bots/bot-1/forgets/forget-1/undo" })
  server.lost = ["DELETE .*"]
  await more(page, /^More for “Plays chess/).click()
  await item(page, "Forget it").click()
  await expect(all(page).first()).toContainText("It may be forgotten already")
  server.tell({ kind: "changed", what: "memory" })
  await page.waitForTimeout(300) // the list comes without it
  await expect(button(page, "Keep it")).toHaveCount(0)
  server.lost = []
  await button(page, "Try again").click()
  await expect(all(page).first()).toContainText("Forgotten: Plays chess on Sundays")
  await expect(button(page, "Undo: Plays chess on Sundays")).toBeVisible()
  expect(server.unknown).toEqual([])
})

test("who comes back to a question is asked, also if no other place is left", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { ...forgets })
  await page.route("**/memory?words=*", (route) => route.abort()) // what is here is looked through
  await page.getByRole("searchbox").fill("walnut")
  await more(page, /^More for “I’m allergic/).click()
  await item(page, "Forget it").click()
  await page.getByRole("link", { name: /^See it in its chat: So no walnuts/ }).click()
  await expect(page).toHaveURL(/\/chat\//)
  await page.route("**/places", (route) => route.fulfill({ json: { places: [], texts: [] } }))
  await page.goBack()
  await expect(page.getByRole("searchbox")).toHaveValue("walnut")
  await expect(all(page).first()).toContainText("Forget this?")
  expect(server.asked.filter((a) => a.startsWith("DELETE"))).toEqual([])
})

test("without a connection nothing is forgotten, and it says so", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { ...forgets })
  await expect(all(page)).toHaveCount(2)
  server.down = true
  await more(page, /^More for “I’m allergic/).click()
  await item(page, "Forget it").click()
  await expect(all(page).last()).toContainText("Nothing was forgotten yet")
  server.down = false
  await button(page, "Try again").click()
  await expect(page.getByRole("checkbox")).toHaveCount(5)
  await button(page, "Keep it").click()
  await expect(more(page, /^More for “I’m allergic/)).toBeFocused()
  await expect(page.getByRole("checkbox")).toHaveCount(0)
})

test("what a bot forgot stands under its answer, and one press takes it back", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { signedIn: true, after: "POST /v1/chats/chat-2/messages #5", path: "/chat/chat-2" })
  await expect(answers(page).last()).toContainText("Forgotten. 4 places in your chats that said it are hidden from Fenir.")
  server.slowMs = 300
  await button(page, "Undo: forgetting this").click()
  await expect(button(page, "Undo: forgetting this")).toHaveText("Undoing")
  await expect(answers(page).last()).toContainText("You took back forgetting this.")
  await expect(button(page, "Undo: forgetting this")).toHaveCount(0)
})

test("a session can be deleted with what its bot remembers from it", { tag: "@memory.forget" }, async ({ page, open }) => {
  const server = await open("forget", { signedIn: true, after: "POST /v1/chats/chat-3/messages", path: "/chat/chat-3" })
  await button(page, "Profile").click()
  await button(page, "Delete this session").click()
  const also = page.getByRole("checkbox", { name: "Also forget the one thing Fenir remembered from it" })
  await expect(also).not.toBeChecked()
  await also.check()
  // Who changes their mind is asked anew.
  await button(page, "Keep it").click()
  await page.route("**/v1/chats/chat-3", (route) => (route.request().method() === "GET" ? route.abort() : route.continue()), { times: 1 })
  await button(page, "Delete this session").click()
  await expect(page.getByText("couldn’t be looked up")).toBeVisible()
  await button(page, "Keep it").click()
  await button(page, "Delete this session").click()
  await expect(also).not.toBeChecked()
  await also.check()
  await button(page, "Delete").click()
  await expect(page).toHaveURL(/\/$/)
  expect(server.asked).toContain("DELETE /v1/chats/chat-3?forget=true")
})
