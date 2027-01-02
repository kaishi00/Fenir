// Bots, sessions and answers, against what a real server was recorded saying.
import { answers, atHome, box, button, chat, expect, lists, pick, pickModel, says, sent, test, write } from "./app.ts"

test("each bot has its one Bot Chat and any number of sessions, and says which is which", { tag: "@bot.conversations" }, async ({ page, open }) => {
  await open("bots", { signedIn: true })
  await expect(page.getByRole("heading", { name: atHome })).toBeVisible()
  await write(page, "say Not yet")
  await expect(page.getByRole("alert").filter({ visible: true })).toHaveText("Choose a model for Fenir first.")
  await expect(box(page)).toHaveValue("say Not yet") // nothing that was written goes away
  await pickModel(page, /^Stand-in/)
  await expect(page.getByRole("button", { name: /^Stand-in, .*model$/ })).toBeVisible()
  await pick(page, /, bot$/, /^Kiko/)
  await pickModel(page, /^Stand-in/)
  await expect(page.getByRole("button", { name: /^Stand-in, .*model$/ })).toBeVisible()

  await pick(page, /, bot$/, /^Fenir/)
  await write(page, "say This is Fenir's Bot Chat")
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
  await expect(answers(page)).toContainText("This is Fenir's Bot Chat")

  await page.goto(new URL("/", page.url()).href)
  await page.getByRole("radio", { name: "New session" }).click()
  await write(page, "say This is a session with Fenir")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/This is a session with Fenir/)
  await expect(page.getByText("with Fenir", { exact: true })).toBeVisible()
  await expect(answers(page)).toHaveCount(1) // it starts empty
  await expect(answers(page)).toContainText("This is a session with Fenir")

  await (await lists(page)).getByRole("link", { name: /^Kiko/ }).click()
  await write(page, "say This is Kiko's Bot Chat")
  await expect(answers(page)).toContainText("This is Kiko's Bot Chat")
  await expect(answers(page).getByText("Kiko", { exact: true })).toBeVisible()
  const list = await lists(page)
  await expect(list.getByRole("link", { name: /^With Fenir: .*session with Fenir/ })).toBeVisible()
  await list.getByRole("link", { name: /^Fenir/ }).click()
  await expect(answers(page)).toHaveCount(1)
  await expect(answers(page)).toContainText("This is Fenir's Bot Chat")
})

test("an answer is there as it is written, with what Fenir is doing beside it and in the list", { tag: "@chat.activity" }, async ({ page, open }, { project }) => {
  const server = await open("answer-in-pieces", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" })
  await write(page, "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await expect(chat(page).getByText("slow Once there was a wolf")).toBeVisible()
  await says(server)
  await expect(button(page, "Stop")).toBeVisible()
  await expect(answers(page)).toContainText("Once")
  await expect(answers(page)).toContainText("Fenir is writing")
  const said = page.locator("[data-finished]")
  await expect(said).toHaveText("")
  if (project.name === "computer") await expect((await lists(page)).getByRole("link", { name: /Writing$/ })).toBeVisible()
  server.next()
  await expect(answers(page)).toContainText("Once there was a wol")
  // One can go on writing meanwhile, and send it.
  await write(page, "say And then?")
  await expect(chat(page).getByText("say And then?")).toBeVisible()
  await sent(server, 2)
  while (server.next());
  await expect(answers(page).first()).toContainText("counted to ten, slowly: é, 😀, three.")
  await expect(answers(page).last()).toContainText("And then?")
  await expect(answers(page).getByText("is writing")).toHaveCount(0)
  await expect(said).toHaveText("Fenir: And then?")
  await expect(button(page, "Stop")).toHaveCount(0)
})

test("an answer that failed, broke off or wasn't counted says what happened and what is safe", async ({ page, open }) => {
  await open("failed-answer", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" })
  await write(page, "fail")
  await expect(answers(page).last()).toContainText("There’s no answer.")
  await expect(answers(page).last()).toContainText("The stand-in failed, as it was asked to. Your message is saved.")
  await expect(answers(page).last()).toContainText("tokens not known")
  await write(page, "end early This is as far as it")
  await expect(answers(page).last()).toContainText("This is as far as it")
  await expect(answers(page).last()).toContainText("The answer was cut off.")
  await expect(answers(page).last()).toContainText(/at least about \d+ tokens/)
  await write(page, "limit")
  await expect(answers(page).last()).toContainText("has reached its limit")
  await write(page, "no count Nobody counted this")
  await expect(answers(page).last()).toContainText(/at least about \d+ tokens/)
  await write(page, "say It works again")
  await expect(answers(page).last()).toContainText("It works again")
  await expect(answers(page).last()).toContainText("24 tokens")
  await expect(button(page, "Ask again")).toHaveCount(0) // only the last one can be asked again
})

test("an answer stops when one says so, keeps what is there, and the next question is still answered", { tag: "@chat.reply" }, async ({ page, open }) => {
  const server = await open("stop", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" })
  await write(page, "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  while (server.next());
  await expect(answers(page)).toContainText("Once there")
  await write(page, "say The next one")
  await sent(server, 2)
  await button(page, "Stop").click()
  await expect(answers(page).first()).toContainText("Stopped. What was written stays.")
  await expect(answers(page).first()).toContainText("Once there")
  await says(server)
  while (server.next());
  await expect(answers(page)).toHaveCount(2)
  await expect(answers(page).last()).toContainText("The next one")
  await expect(button(page, "Stop")).toHaveCount(0)
  await expect(button(page, "Ask again")).toHaveCount(0) // the chat has gone on
  expect(server.asked.filter((a) => a.endsWith("/stop"))).toHaveLength(1)
})

test("Stop also counts before there is an answer to stop", { tag: "@chat.reply" }, async ({ page, open }) => {
  const stops: unknown[] = []
  await page.route("**/stop", (r) => { stops.push(r.request().postDataJSON()); return r.abort() })
  const server = await open("stop", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" })
  server.slowMs = 1600
  await write(page, "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await expect(chat(page).getByText("Sending")).toBeVisible()
  await button(page, "Stop").click()
  await expect(button(page, "Stop")).toHaveAttribute("aria-disabled", "true")
  expect(stops).toEqual([])
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  while (server.next());
  await expect.poll(() => stops).toEqual([{ message: expect.any(String) }])
})

test("on Home, another model for the Bot Chat shows once it is saved", async ({ page, open }) => {
  await open("bots", { signedIn: true, after: "DELETE /v1/chats/chat-2" })
  const chats = await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats as { id: string }[])
  await page.route("**/v1/chats/*", (r) => (r.request().method() === "PATCH" ? r.fulfill({ json: { chat: { ...chats.find((c) => r.request().url().endsWith(c.id)), ...r.request().postDataJSON(), n: 9000 } } }) : r.fallback()))
  await pickModel(page, /^Another stand-in/)
  await expect(page.getByRole("button", { name: "Another stand-in, model" })).toBeVisible()
})

test("an answer that broke off stays, and is asked for again only when one says so", { tag: "@chat.recover" }, async ({ page, open }) => {
  await page.clock.setFixedTime(1767604400000) // the recording's
  const server = await open("interrupted", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" })
  await write(page, "break once The canoe story, from the start to the end")
  await expect(answers(page)).toContainText("The answer was cut off.")
  await expect(answers(page)).toContainText("The canoe story, from")
  expect(server.asked.filter((a) => a.endsWith("/again"))).toHaveLength(0)
  await button(page, "Ask again").click()
  await expect(answers(page)).toHaveCount(2)
  await expect(answers(page).first()).toContainText("The answer was cut off.")
  await expect(answers(page).last()).toContainText("The canoe story, from the start to the end")
  await expect(button(page, "Ask again")).toHaveCount(0)
  await write(page, "limit 1767615060000")
  await expect(answers(page).last()).toContainText("Your ChatGPT plan has reached its limit.")
  await expect(answers(page).last()).toContainText(/It can work again at \d+:\d\d [AP]M\./)
  expect(server.asked.filter((a) => a.endsWith("/again"))).toHaveLength(1)
})

test("an answer whose model can't be asked says why and when it tries again, and goes on by itself", { tag: "@chat.retry" }, async ({ page, open }) => {
  const at = 1767604400000, server = await open("interrupted", { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" })
  await page.clock.setFixedTime(at)
  const tell = (n: number, more: object) => server.tell({ kind: "message", message: { id: "a", chat: "chat-2", n, created: at, text: "", from: "model", model: { account: "stand-in", model: "stand-in" }, state: "writing", ...more } } as never)
  tell(900, { problem: "Home server answered with an error (503).", until: at + 8000 })
  await expect(answers(page)).toContainText("Home server answered with an error (503). It tries again in a moment.")
  tell(901, { problem: "Home server answered with an error (503).", until: at + 512_000 })
  await expect(answers(page)).toContainText(/\(503\)\. It tries again at \d+:\d\d [AP]M\./)
  await expect(button(page, "Ask again")).toHaveCount(0)
  const pressed: unknown[] = []
  await page.route("**/v1/chats/chat-2/now", async (r) => {
    pressed.push(r.request().postDataJSON())
    await r.fulfill(pressed.length === 1 ? { status: 500, json: { error: "Something went wrong on the server." } } : { json: { message: { id: "a", chat: "chat-2", n: 902, created: at, text: "", from: "model", model: { account: "stand-in", model: "stand-in" }, state: "writing" } } })
  })
  await button(page, "Try now").click()
  await expect(answers(page)).toContainText("Something went wrong on the server.")
  await button(page, "Try now").click()
  await expect(button(page, "Try now")).toHaveCount(0)
  expect(pressed).toEqual([{ message: "a" }, { message: "a" }])
  await expect(answers(page)).not.toContainText("tries again")
  tell(903, { state: "done", text: "Here it is" })
  await expect(answers(page)).toContainText("Here it is")
})

test("a Bot Chat that is too long for its model says from where it is read, and a message that is too long for it isn't sent", async ({ page, open }) => {
  const server = await open("chat-full", { signedIn: true, after: "POST /v1/chats/chat-1/messages #4", path: "/chat/chat-1" })
  await expect(answers(page)).toHaveCount(4)
  await expect(chat(page).getByText("This chat is longer than the model can read. Fenir answers from the messages below, and you still see everything.")).toHaveCount(1)
  const order = await chat(page).evaluate((e) => [...e.querySelectorAll(".note, .said")].map((x) => (x.classList.contains("note") ? "note" : /Part (\d)/.exec(x.textContent!)![1])))
  expect(order).toEqual(["1", "2", "note", "3", "4"])
  await page.route("**/v1/chats/chat-2/messages", (r) => (r.request().method() === "POST" ? r.fulfill({ status: 409, json: { error: "This message is too long for Small stand-in. Make it shorter, or choose a model with more room." } }) : r.fallback()))
  await page.goto(`${server.url}/chat/chat-2`)
  await write(page, "And the end?")
  await expect(chat(page).getByRole("alert")).toContainText("Not sent. This message is too long for Small stand-in.")
})

test("a model that is too small for a chat waits for its summary, says so, and then takes over", { tag: "@chat.switch-model" }, async ({ page, open }) => {
  await open("chat-summary", { signedIn: true, after: "POST /v1/chats/chat-2/messages #8", path: "/chat/chat-2" })
  const says = page.getByRole("status").filter({ hasText: "takes over" }), model = (name: RegExp) => page.getByRole("button", { name })
  await expect(model(/^Stand-in, .*model$/)).toBeVisible()
  await pickModel(page, /^Small stand-in/)
  await expect(says).toHaveText("Small stand-in takes over once the older part of this chat is summarized. Stand-in answers until then.")
  await model(/^Small stand-in, waiting to take over, model$/).click()
  await expect(page.getByRole("dialog").getByText("This chat is longer than it can read. Stand-in answers until the older part is summarized.")).toBeVisible()
  await page.keyboard.press("Escape")
  await write(page, "say Not yet")
  await expect(answers(page).last()).toContainText("Not yet")
  await expect(says).toHaveCount(0)
  await expect(model(/^Small stand-in, model$/)).toBeVisible()
  // Nothing of the chat is gone, and nothing says that some of it isn't read.
  await write(page, "say And now?")
  await expect(answers(page)).toHaveCount(10)
  await expect(chat(page).locator(".note")).toHaveCount(0)
})

test("where the summary of a long chat ends, a line says so and opens it", { tag: "@chat.long" }, async ({ page, open }) => {
  const server = await open("chat-summary", { signedIn: true, after: "POST /v1/chats/chat-2/messages #10", path: "/chat/chat-2" })
  const line = page.getByRole("button", { name: "Fenir reads a summary of what is above" }), told = chat(page).getByText("The story has eight parts.")
  // It stands before the first message that the model still gets as it was.
  await expect(line).toHaveCount(1)
  const { upto } = (await page.evaluate(async () => (await (await fetch("/v1/chats/chat-2")).json()).chat.summary)) as { upto: number }
  const { messages } = (await page.evaluate(async () => (await fetch("/v1/chats/chat-2/messages")).json())) as { messages: { id: string; created: number }[] }
  expect(await line.evaluate((e) => (e.closest(".recap")!.nextElementSibling as HTMLElement).dataset.row)).toBe(messages.find((m) => m.created > upto)!.id)
  server.lost = ["GET /v1/chats/chat-2/summary"]
  await line.press("Enter")
  await expect(chat(page).getByRole("alert")).not.toHaveText("")
  server.lost = []
  await chat(page).getByRole("button", { name: "Try again" }).click()
  await expect(told).toBeVisible()
  await line.click()
  await expect(told).toHaveCount(0)
})

test("a long Bot Chat says that it is read from further up, until that message is there too", async ({ page, open }) => {
  let go = () => {}
  const held = new Promise<void>((done) => { go = done }) // a short page asks for them by itself
  await page.route("**/messages?before=*", async (r) => { await held; await r.fallback() })
  await open("chat-full", { signedIn: true, after: "POST /v1/chats/chat-1/messages #4", path: "/chat/chat-1", most: 3 })
  const note = chat(page).locator(".note")
  await expect(note).toHaveText("This chat is longer than the model can read. Fenir answers from a message further up, and you still see everything.")
  go()
  await page.getByRole("button", { name: /earlier messages$/i }).click({ timeout: 1000 }).catch(() => {}) // unless it did
  await expect(note).toHaveText("This chat is longer than the model can read. Fenir answers from the messages below, and you still see everything.")
})

test("a list says that an answer failed until one has looked", { tag: "@chat.activity" }, async ({ page, open }) => {
  const server = await open("failed-answer", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" })
  await write(page, "fail")
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  await (await lists(page)).getByRole("link", { name: /^Fenir/ }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
  while (server.next());
  // Amber says that it went wrong. Violet would say that the bot waits for the person.
  const failed = (await lists(page)).getByRole("link", { name: /No answer$/ })
  await expect(failed.locator(".status")).toHaveCSS("color", await page.evaluate(() => matchMedia("(prefers-color-scheme: light)").matches) ? "rgb(143, 82, 0)" : "rgb(255, 180, 84)")
  await failed.click()
  await expect(answers(page)).toContainText("There’s no answer.")
  await expect((await lists(page)).getByRole("link", { name: /^With Fenir/ })).toBeVisible()
  await expect(page.getByRole("link", { name: /No answer$/ })).toHaveCount(0)
})

test("a session gets another name, and one that is deleted is gone everywhere", async ({ page, open }) => {
  await open("first-chat", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" })
  await button(page, "Profile").click()
  await page.getByLabel("Title").fill("Saying hello")
  await button(page, "Save").click()
  await expect(page.getByRole("heading", { level: 1, name: "Saying hello" })).toBeAttached()

  const later = await open("first-chat", { signedIn: true, after: "POST /v1/chats #2", path: "/chat/chat-3" })
  await button(page, "Profile").click()
  await button(page, "Delete this session").click()
  await expect(page.getByText("can’t be brought back")).toBeVisible()
  expect(later.asked).not.toContain("DELETE /v1/chats/chat-3")
  await button(page, "Delete").click()
  await expect(page.getByRole("heading", { name: atHome })).toBeVisible()
  await page.goto(`${later.url}/chat/chat-3`)
  await expect(page.getByText("This chat isn’t here")).toBeVisible()
})

test("nothing in an answer runs, and no address in it is opened by itself", async ({ page, open }) => {
  const server = await open("first-chat", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }), asked: string[] = []
  page.on("request", (r) => { if (!r.url().startsWith(server.url)) asked.push(r.url()) })
  const text = "![a cat](https://example.com/cat.png) <img src=x onerror=alert(1)><script>alert(2)</script>\n\n[bad](javascript:alert(3)) and [good](https://example.com/) [https://example.com/a](https://example.com/b)"
  server.tell({ kind: "message", message: { id: "message-90", chat: "chat-2", n: 90, created: 1767604500000, text, from: "model", model: { account: "stand-in", model: "stand-in" }, state: "done" } })
  const last = answers(page).last()
  await expect(last).toContainText("<script>alert(2)</script>")
  await expect(last.getByRole("link", { name: "Picture: a cat" })).toHaveAttribute("rel", "noopener noreferrer")
  await expect(last.getByRole("link", { name: "bad" })).toHaveCount(0)
  await expect(last.locator('a[href*="example.com/a"], a a')).toHaveCount(0)
  await expect(last.getByRole("link", { name: "https://example.com/a" })).toHaveAttribute("href", "https://example.com/b")
  await expect(last.locator("img:not(.reply-name img), script")).toHaveCount(0)
  expect(asked).toEqual([])
})

test("an answer that came while one was elsewhere is marked until it was seen", { tag: "@chat.activity" }, async ({ page, open }) => {
  const server = await open("first-chat", { signedIn: true, after: "PATCH /v1/chats/chat-2", byHand: true, path: "/chat/chat-2" })
  await write(page, "And again?")
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  await (await lists(page)).getByRole("link", { name: /^Fenir/ }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
  while (server.next());
  await (await lists(page)).getByRole("link", { name: /New answer$/ }).click()
  await expect(answers(page)).toHaveCount(2)
  await expect((await lists(page)).getByRole("link", { name: /^With Fenir/ })).toBeVisible()
  await expect(page.getByRole("link", { name: /New answer$/ })).toHaveCount(0)
})
