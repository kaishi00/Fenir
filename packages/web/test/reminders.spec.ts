// Reminders on screen, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { answers, button, chat, expect, test } from "./app.ts"
import { kitchen } from "./coding.ts"

/** Monday, January 5, 2026, 9:30 in the morning in London. */
const on = (page: Page) => page.clock.setFixedTime(Date.UTC(2026, 0, 5, 9, 30))
const first = "POST /v1/chats/chat-2/messages", asked = { signedIn: true, after: `${first} #2`, path: "/chat/chat-2" }
/** The one block on Home that this window shows. */
const soon = (page: Page) => page.locator(".soon:visible")

test("what a bot set stands under its answer with the day, the time and the time zone, and what happens if Fenir is off", { tag: "@remind.zone" }, async ({ page, open }) => {
  await on(page)
  await open("reminders", asked)
  const one = answers(page).first()
  await expect(one).toContainText("Water the tomatoes")
  await expect(one).toContainText("Tuesday, January 6 at 9:00 AM, New York time. Every day. If Fenir is off then, it comes once when it’s back.")
})

test("what a bot would like to set waits for the person's yes, and is there once they say it", { tag: "@remind.consent" }, async ({ page, open }) => {
  await on(page)
  const server = await open("reminders", asked), card = page.getByRole("group", { name: "Fenir would set this reminder: Call the dentist" })
  await expect(card).toContainText("Wednesday, January 7 at 3:00 PM, New York time.")
  server.slowMs = 300
  await button(page, "Set it").click()
  await expect(button(page, "Setting")).toBeVisible() // nothing is claimed before it is done
  await expect(card).toHaveCount(0)
  await expect(answers(page).last()).toContainText("Call the dentist")
  expect(server.asked.filter((a) => a.endsWith("/answer"))).toEqual(["POST /v1/schedules/schedule-2/answer"])
})

test("a yes to work in repositories can't be given before the card names them", { tag: ["@remind.consent", "@schedule.code"] }, async ({ page, open }) => {
  await on(page)
  const garden = { ...kitchen, id: "00000000-0000-4000-8000-000000000002", name: "garden" }, job = { title: "Kitchen updates", to: "inbox", act: "Update garden too", tell: "always", model: null, repository: kitchen.id, also: [garden.id] }
  let come = () => {}
  const late = new Promise<void>((done) => { come = done })
  await page.route("**/v1/repositories", async (r) => { await late; await r.fulfill({ json: { repositories: [kitchen, garden] } }) })
  await page.route("**/v1/chats/chat-2/messages*", async (r) => {
    if (r.request().method() !== "GET") return r.fallback()
    const came = await r.fetch(), body = await came.json() as { messages: { did?: { kind: string; schedule?: { state: string } }[] }[] }
    await r.fulfill({ response: came, json: { ...body, messages: body.messages.map((m) => (m.did ? { ...m, did: m.did.map((d) => (d.schedule?.state === "proposed" ? { ...d, schedule: { ...d.schedule, job } } : d)) } : m)) } })
  })
  const server = await open("reminders", asked), card = page.getByRole("group", { name: "Fenir would set this scheduled task: Kitchen updates" }), yes = card.getByRole("button", { name: "Set it" }), said = () => server.asked.filter((a) => a.endsWith("/answer"))
  await expect(card).toContainText("What follows may also work in ….")
  await expect(yes).toHaveAttribute("aria-disabled", "true")
  await yes.click({ force: true })
  expect(said()).toEqual([])
  come()
  await expect(card).toContainText("It works in kitchen, each time in a new copy.")
  await expect(card).toContainText("What follows may also work in garden.")
  await yes.click()
  await expect(card).toHaveCount(0)
  expect(said()).toHaveLength(1)
})

test("what a bot would like to change after it looked by itself has its card at what it says", { tag: "@remind.consent" }, async ({ page, open }) => {
  await on(page)
  // The same, in a message that no one asked for.
  let others = 0
  await page.route("**/v1/chats/chat-2/messages*", async (r) => {
    if (r.request().method() !== "GET") return r.fallback()
    const came = await r.fetch(), body = await came.json() as { messages: { from: string; did?: unknown }[] }
    await r.fulfill({ response: came, json: { ...body, messages: body.messages.map((m) => (m.from === "model" && m.did && ++others ? { ...m, from: "fenir", card: { kind: "followed", wake: "chat-9" } } : m)) } })
  })
  await open("reminders", asked)
  await expect(page.getByRole("article").filter({ hasText: "Water the tomatoes" }).last()).toContainText("Every day.")
  expect(others).toBeGreaterThan(1)
  await expect(page.getByRole("group", { name: "Fenir would set this reminder: Call the dentist" })).toBeVisible()
  await button(page, "Set it").click()
  await expect(button(page, "Set it")).toHaveCount(0)
})

/** It asks that while it looks by itself, which stands in the Bot Chat. */
async function asks(page: Page, question: object) {
  await page.route("**/v1/chats/chat-2/messages*", async (r) => {
    if (r.request().method() !== "GET") return r.fallback()
    const came = await r.fetch(), body = await came.json() as { messages: { from: string; did?: unknown }[] }, last = body.messages.findLastIndex((m) => m.from === "model")
    await r.fulfill({ response: came, json: { ...body, messages: body.messages.map((m, i) => (i === last ? { ...m, from: "fenir", text: "It needs your answer.", did: [question], card: { kind: "task", task: "chat-9", title: "Follow-up", state: "waiting", why: "approval" } } : m)) } })
  })
}
const question = { kind: "approval", id: "approval-1", of: "command", value: "echo one", title: "Run a command on this computer?", may: ["once"], answer: "open" }
test("what a bot asks while it looks by itself stands in the Bot Chat with the answers, and says afterwards what was answered", { tag: "@commands.ask" }, async ({ page, open }) => {
  await on(page)
  const sent: unknown[] = []
  await asks(page, question)
  await page.route("**/v1/approvals/approval-1", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { approval: { ...question, answer: "once" } } }) })
  await open("reminders", asked)
  await expect(page.getByRole("article").filter({ hasText: "It needs your answer." })).toContainText("Follow-up·Needs approval")
  await expect(page.getByRole("group", { name: "Fenir asks first" })).toContainText(/echo one.*Only a button here answers it/s)
  await button(page, "Run once").click()
  await expect(page.getByText("You allowed it once.")).toBeVisible()
  expect(sent).toEqual([{ answer: "once" }])
})
test("once that is answered, nothing says any more that it waits", { tag: "@commands.ask" }, async ({ page, open }) => {
  await on(page)
  await asks(page, { ...question, answer: "once" })
  await open("reminders", asked)
  await expect(page.getByText("You allowed it once.")).toBeVisible()
  await expect(page.getByText("Needs approval")).toHaveCount(0)
})

test("without a connection the yes isn't taken for given, and can be said again", { tag: "@remind.consent" }, async ({ page, open }) => {
  await on(page)
  const server = await open("reminders", asked)
  await expect(button(page, "Set it")).toBeVisible()
  server.down = true
  await button(page, "Set it").click()
  await expect(page.getByRole("alert").filter({ hasText: "Try again when it’s back." })).toBeVisible()
  server.down = false
  await button(page, "Set it").click()
  await expect(button(page, "Set it")).toHaveCount(0)
})

test("Home says what comes next and leads to all of them, where one is canceled only after a second press", { tag: "@remind.change" }, async ({ page, open }) => {
  await on(page)
  const server = await open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer" })
  await expect(soon(page)).toContainText(/Tomorrow\s*9:00\sAM\s*Water the tomatoes\s*Wednesday, January 7\s*3:00\sPM\s*Call the dentist/)
  await soon(page).getByRole("link", { name: "See all" }).click()
  await expect(page.getByRole("heading", { name: "Coming up", level: 1 })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Wednesday, January 7" })).toBeVisible()
  const cancel = button(page, "Cancel: Call the dentist")
  await cancel.click()
  await button(page, "Keep it").click()
  expect(server.asked.some((a) => a.endsWith("/turn"))).toBe(false)
  await cancel.click()
  await expect(button(page, "Cancel this reminder: Call the dentist")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByText("Canceled: Call the dentist")).toBeVisible()
  await expect(cancel).toHaveCount(0)
  await expect(button(page, "Cancel: Water the tomatoes")).toBeVisible()
})

test("one that came says that it is late, and is done with one press", { tag: "@remind.on-time" }, async ({ page, open }) => {
  await page.clock.setFixedTime(Date.UTC(2026, 0, 5, 9, 50))
  await open("reminders", { signedIn: true, after: "POST /v1/schedules", path: "/chat/chat-1" })
  const one = chat(page).getByRole("article", { name: "Reminder: Take the bread out" })
  await expect(one).toContainText("It was meant for Monday, January 5 at 9:30 AM, UTC, but Fenir was off.")
  await expect(one.getByRole("button")).toHaveText(["Done", "In 10 minutes", "In an hour", "Tomorrow"])
  await one.getByRole("button", { name: "Done" }).click()
  await expect(one.getByRole("button")).toHaveCount(0)
  await expect(one.getByText("Done")).toBeVisible()
})

test("a device somewhere else moves nothing before the person says so", { tag: "@remind.zone" }, async ({ page, open }) => {
  await on(page)
  const sent: unknown[] = []
  let here: string | null = "Asia/Tokyo"
  await page.route("**/v1/schedules", (r) => r.fulfill({ json: { schedules: [], zone: { own: "America/New_York", here } } }))
  await page.route("**/v1/zone", (r) => { sent.push(r.request().postDataJSON()); here = null; return r.fulfill({ json: { zone: { own: "America/New_York", here } } }) })
  await open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer", path: "/coming-up" })
  const question = page.getByRole("group", { name: "Your time zone" })
  await expect(question).toContainText("Your device is on Tokyo time now.")
  await question.getByRole("button", { name: "Keep New York time" }).click()
  await expect(question).toHaveCount(0)
  expect(sent).toEqual([{}])
})

test("one that is added says what it needs, and is sent with the time zone it is meant in", { tag: "@remind.zone" }, async ({ page, open }) => {
  // As on a busy machine: the page is drawn late, after the next frame.
  await page.addInitScript(() => { const post = MessagePort.prototype.postMessage; MessagePort.prototype.postMessage = function (this: MessagePort, ...a: any) { setTimeout(() => post.apply(this, a), 60) } as any })
  await on(page)
  const sent: any[] = []
  await page.route("**/v1/schedules", async (r) => {
    if (r.request().method() === "GET") return r.fallback()
    const b = r.request().postDataJSON()
    sent.push(b)
    await r.fulfill({ json: { schedule: { ...b, chat: b.bot, own: b.zone === null, zone: b.zone ?? "America/New_York", state: "on", version: 1, next: Date.UTC(2026, 0, 9, 15), undo: false, wants: null, last: null } } })
  })
  await open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer", path: "/coming-up" })
  await button(page, "Add a reminder").click()
  await button(page, "Set it").click()
  await expect(page.getByText("Write what it is about.")).toBeVisible()
  await page.getByLabel("What to remind you of").fill("锅炉维修")
  await page.getByLabel("When").fill("2026-01-09T15:00")
  await expect(page.locator("form.reminds")).toContainText("Friday, January 9 at 3:00 PM, ")
  await page.getByLabel("How often").selectOption("Every weekday")
  await expect(page.locator("form.reminds")).toContainText("New York time")
  await button(page, "Set it").click()
  await expect(page.getByText("Set: 锅炉维修")).toBeVisible()
  await expect(button(page, "Add a reminder")).toBeFocused()
  expect(sent.map(({ id: _, bot: __, ...b }) => b)).toEqual([{ words: "锅炉维修", at: "2026-01-09T15:00", zone: null, repeat: { unit: "week", every: 1, days: [1, 2, 3, 4, 5] }, missed: "once" }])
})
