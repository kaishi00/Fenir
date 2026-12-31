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
  await asks.getByRole("button", { name: "Cancel" }).click()
  await expect.poll(() => s.acts).toEqual([{ do: "answer", yes: false }])
  s.show({ picture: { ...s.picture, n: 3, turn: "person", asks: "Your name?", words: "Ana" } })
  await asks.getByLabel("Your answer").fill("Bea")
  await page.keyboard.press("Enter")
  await expect.poll(() => s.acts.at(-1)).toEqual({ do: "answer", yes: true, text: "Bea" })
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
  await expect(card.getByRole("button")).toHaveText(["Allow in this chat", "Always allow", "No"])
  await expect(answers(page).last()).toContainText("is waiting for your answer")
  // Without an answer from Fenir, nothing is said to be allowed.
  await button(page, "Allow in this chat").click()
  await expect(card.getByRole("alert").filter({ hasText: "Try again" })).toBeVisible()
  lost = false
  await button(page, "Allow in this chat").click()
  await expect(page.getByText("You allowed it in this chat.")).toBeVisible()
  await expect(card).toHaveCount(0)
  expect(sent).toEqual([{ answer: "chat" }, { answer: "chat" }])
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
