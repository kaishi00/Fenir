// What someone writes while their bot works: it steers, interrupts or waits.
import { answers, box, button, chat, expect, listens, problem, says, test, write } from "./app.ts"

const story = "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.", there = { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" } as const
const waits = (page: Parameters<typeof box>[0]) => page.getByRole("list", { name: "Messages that wait" }).getByRole("listitem")

test("messages wait above the message box, one is taken back, and one interrupts", { tag: ["@chat.queue", "@chat.interrupt"] }, async ({ page, open }) => {
  const server = await open("while-working", there), other = page.getByRole("button", { name: "Other ways to send this" })
  await write(page, story)
  await expect(chat(page).getByText("Sending")).toHaveCount(0)
  await says(server)
  while (server.next());
  await expect(answers(page)).toContainText("Once there")
  await expect(other).toHaveCount(0) // there is nothing to send yet
  for (const [i, text] of ["say Then this", "say Never mind"].entries()) {
    await box(page).fill(text)
    await expect(button(page, "Send: Steer")).toBeVisible()
    await other.click()
    await page.getByRole("menuitem", { name: "Queue" }).click()
    await expect(waits(page).nth(i)).toContainText(text)
    await expect(box(page)).toHaveValue("")
    await says(server)
    while (server.next());
  }
  await expect(chat(page).getByText("say Then this")).toHaveCount(0) // it isn't in the chat yet
  await expect(page.getByText("Waiting until Fenir is done")).toBeVisible()
  await button(page, "Change “say Never mind”").click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  await expect(waits(page)).toHaveCount(1)
  await expect(box(page)).toHaveValue("say Never mind")
  await says(server)
  while (server.next());

  await box(page).fill("say This first")
  await button(page, "Send: Steer").click({ delay: 700 }) // holding it opens the same
  await page.getByRole("menuitem", { name: "Interrupt" }).click()
  await expect(chat(page).getByText("say This first")).toBeVisible()
  await says(server)
  while (server.next());
  await expect(answers(page).first()).toContainText("Stopped. What was written stays.")
  await expect(answers(page)).toHaveCount(3)
  await expect(answers(page).nth(1)).toContainText("This first")
  await expect(answers(page).nth(2)).toContainText("Then this")
  await expect(waits(page)).toHaveCount(0)
  expect(server.unknown).toEqual([])

  // After a stop it waits for the person.
  await write(page, story)
  await says(server)
  while (server.next());
  await expect(answers(page).last()).toContainText("Once there")
  await box(page).fill("say When you can")
  await other.click()
  await page.getByRole("menuitem", { name: "Queue" }).click()
  await expect(waits(page)).toHaveCount(1)
  await says(server)
  while (server.next());
  await button(page, "Stop").click()
  await says(server)
  while (server.next());
  await expect(page.getByText("Fenir didn’t get to this one. It goes when you send it.")).toBeVisible()
  await button(page, "Send “say When you can”").click()
  await says(server)
  while (server.next());
  await expect(waits(page)).toHaveCount(0)
  await expect(answers(page).last()).toContainText("When you can")
})

test("what Send does first is picked in the settings, and stays", { tag: "@chat.queue" }, async ({ page, open }) => {
  const server = await open("while-working", { ...there, path: "/settings/account" })
  await page.getByRole("radio", { name: "Queue" }).click()
  await expect(page.getByText("Waits until the answer is done.")).toBeVisible()
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  await write(page, story) // without anything that is being written, it just goes
  await says(server)
  while (server.next());
  await expect(answers(page)).toContainText("Once there")
  await box(page).fill("say Then this")
  await button(page, "Send: Queue").click()
  await expect(waits(page)).toContainText("say Then this")
  // A failure leaves it where it is, and says so.
  await expect(button(page, "Change “say Then this”")).toBeVisible()
  await page.route("**/waiting/*", (r) => r.fulfill({ status: 409, json: { error: "This message is in the chat already." } }))
  await button(page, "Change “say Then this”").click()
  await page.getByRole("menuitem", { name: "Remove" }).click()
  await expect(problem(page)).toHaveText("This message is in the chat already.")
  await expect(waits(page)).toHaveCount(1)
})

test("a steer says when it is read, and nothing looks like an ending between the two parts", { tag: "@chat.steer" }, async ({ page, open }) => {
  const server = await open("while-working", there), at = 1767700000000, base = { chat: "chat-2", from: "model" as const, model: { account: "stand-in", model: "stand-in" } }
  await listens(server)
  server.tell({ kind: "message", message: { id: "a", n: 900, created: at, text: "Let me look.", state: "writing", ...base } }, { kind: "message", message: { id: "b", chat: "chat-2", n: 901, created: at + 1, text: "Only the blue one", from: "person" } })
  const note = page.getByText("Fenir reads this at the next step, or right after this answer")
  await expect(note).toBeVisible()
  server.tell({ kind: "message", message: { id: "a", n: 902, created: at, text: "Let me look.", state: "steered", ...base } }, { kind: "message", message: { id: "c", n: 903, created: at + 2, text: "", state: "steered", ...base } }, { kind: "message", message: { id: "d", n: 904, created: at + 3, text: "The blue one it is.", state: "done", ...base } })
  await expect(answers(page)).toHaveCount(2) // one that wrote nothing isn't shown
  await expect(note).toHaveCount(0)
  await expect(answers(page).first()).toContainText("Let me look.")
  await expect(answers(page).getByText(/Stopped|cut off|no answer/)).toHaveCount(0)
})

test("a message that waits shows its files, and what won’t come of them", { tag: ["@chat.queue", "@chat.steer"] }, async ({ page, open }) => {
  const server = await open("while-working", there), list = page.getByRole("list", { name: "Messages that wait" })
  const milk = (state: string, o: object = {}) => ({ id: "11111111-1111-4111-8111-111111111111", name: "milk.txt", type: "text/plain", size: 38, state, ...o }), one = { id: "w1", text: "say Read it", how: "queue", held: false, created: 1767700000000 }
  let n = 900
  const tell = (doing: string, ...waiting: object[]) => server.tell({ kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: n++, title: "Milk", model: null, created: 1767603900000, active: 1767704620000, doing, ended: doing === "nothing" ? "done" : null, read: 0, answered: null, waiting } } as never)
  tell("writing", { ...one, how: "steer", files: [milk("arriving")] })
  await expect(page.getByText("Waiting for its file, while Fenir goes on")).toBeVisible()
  await expect(list).toContainText(/milk\.txt\s*On its way/)
  await button(page, "Change “say Read it”").click()
  await expect(page.getByRole("menuitem", { name: "Queue" })).toBeVisible() // it steers already
  await expect(page.getByRole("menuitem", { name: "Steer" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  tell("writing", { ...one, files: [milk("ready")] })
  await expect(page.getByText("Waiting until Fenir is done")).toBeVisible()
  tell("nothing", { ...one, held: true, files: [milk("failed", { problem: "Not all of it arrived." })] }, { ...one, id: "w2", text: "", held: true, files: [{ id: null, name: "eggs.txt", state: "gone" }] })
  await expect(list).toContainText("Not all of it arrived. The message goes without it")
  await expect(button(page, "Send “say Read it”")).toBeVisible()
  await expect(button(page, "Send “eggs.txt”")).toHaveCount(0) // nothing is left of it
  await button(page, "Change “eggs.txt”").click()
  await expect(page.getByRole("menuitem")).toHaveText(["Remove"])
  await page.keyboard.press("Escape")

  // Edit brings back its files too.
  await page.route("**/waiting/*", (r) => r.fulfill({ json: { chat: { id: "chat-2", bot: "bot-1", kind: "session", n: n++, title: "Milk", model: null, created: 1767603900000, active: 1767704620000, doing: "nothing", ended: "done", read: 0, answered: null } } }))
  tell("nothing", { ...one, held: true, files: [milk("ready")] })
  await button(page, "Change “say Read it”").click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  await expect(box(page)).toHaveValue("say Read it")
  await expect(page.getByRole("list", { name: "Files that go with it" })).toContainText("milk.txt")
  await expect(list).toHaveCount(0)
})

test("a long list of what waits leaves the message box in reach on a small screen", { tag: "@chat.queue" }, async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 480 })
  const server = await open("while-working", there)
  server.tell({ kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: 900, title: "Milk", model: null, created: 1767603900000, active: 1767704620000, doing: "writing", ended: null, read: 0, answered: null, waiting: Array.from({ length: 14 }, (_, i) => ({ id: `w${i}`, text: `say Number ${i}`, how: "queue", held: false, created: 1767700000000 + i })) } } as never)
  await button(page, "Show 10 more").click()
  await expect(waits(page)).toHaveCount(14)
  for (const it of [button(page, "Show fewer"), box(page)]) { await it.scrollIntoViewIfNeeded(); await expect(it).toBeInViewport({ ratio: 1 }) }
  await button(page, "Change “say Number 13”").click()
  await expect(page.getByRole("menuitem", { name: "Remove" })).toBeInViewport()
})

test("Edit brings the words back also when its answer got lost", { tag: "@chat.queue" }, async ({ page, open }) => {
  const server = await open("while-working", there), chatWith = (n: number, waiting: object[]) => ({ id: "chat-2", bot: "bot-1", kind: "session", n, title: "Milk", model: null, created: 1767603900000, active: 1767704620000, doing: "writing", ended: null, read: 0, answered: null, ...(waiting.length ? { waiting } : {}) })
  server.tell({ kind: "chat", chat: chatWith(900, [{ id: "w1", text: "say Read it", how: "queue", held: false, created: 1767700000000 }]) } as never)
  let asked = 0
  await page.route("**/waiting/*", async (r) => {
    if (asked++) return r.fulfill({ json: { chat: chatWith(901, []) } })
    server.tell({ kind: "chat", chat: chatWith(901, []) } as never) // the server did it, and says so before its answer is lost
    await expect(waits(page)).toHaveCount(0)
    await r.abort()
  })
  await button(page, "Change “say Read it”").click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  await expect(box(page)).toHaveValue("say Read it")
  expect(asked).toBe(2)
})

test("on Home, Send stops no answer, and a choice from another tab counts here", { tag: ["@chat.interrupt", "@chat.steer"] }, async ({ page, open, context }, info) => {
  const onPhone = info.project.name === "phone", server = await open("while-working", there), bodies: Record<string, unknown>[] = []
  const settings = await context.newPage()
  await settings.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "" }))
  await settings.goto(page.url())
  await settings.evaluate(() => localStorage.setItem("fenir.ways", JSON.stringify({ "person-1": "interrupt" })))
  const base = { from: "model" as const, model: { account: "stand-in", model: "stand-in" }, state: "writing" as const, created: 1767700000000, text: "Let me look." }
  server.tell({ kind: "chat", chat: { id: "chat-1", bot: "bot-1", kind: "bot-chat", n: 899, title: "", model: base.model, created: 1767603720000, active: 1767603720000, doing: "writing", ended: null, read: 0, answered: null } }, { kind: "message", message: { id: "a", chat: "chat-2", n: 900, ...base } }, { kind: "message", message: { id: "b", chat: "chat-1", n: 901, ...base } })
  await box(page).fill("say Hi")
  await expect(button(page, "Send: Interrupt")).toBeVisible()
  await box(page).fill("")
  await page.route("**/v1/chats/*/messages", (r) => { if (r.request().method() !== "POST") return r.fallback(); bodies.push(r.request().postDataJSON()); return r.abort() })
  if (onPhone) return // Home has no message box there
  await page.getByRole("link", { name: "Home" }).first().click()
  await write(page, "say Hello")
  await expect.poll(() => bodies.length).toBeGreaterThan(0)
  expect(bodies[0]).not.toHaveProperty("how")
})
