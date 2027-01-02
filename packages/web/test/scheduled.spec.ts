// Scheduled tasks and Inbox on screen, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { button, chat, expect, test } from "./app.ts"
import { checks, command } from "./checking.ts"
import { kitchen } from "./coding.ts"

/** Monday, January 5, 2026, after both of them ran. */
const on = (page: Page) => page.clock.setFixedTime(Date.UTC(2026, 0, 5, 12, 30))
const ran = { signedIn: true, after: "POST /v1/chats/chat-2/messages" }
const item = (page: Page, name: string) => page.locator(".inbox").getByRole("link", { name })

const menu = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true })

test("Home shows what came and nobody has read, and one opens as a conversation", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  const server = await open("scheduled", ran), fresh = page.locator("section").filter({ has: page.getByRole("heading", { name: "New", exact: true }) })
  await expect(menu(page, "Inbox, 1 new").locator(".count")).toBeVisible()
  const prices = fresh.getByRole("link", { name: "Kettle prices" })
  await expect(prices).toContainText("Two shops have it for less.")
  await expect(prices.locator('[data-s="unread"]').first()).toBeVisible()
  await expect(fresh.getByRole("link", { name: "Morning weather" })).toHaveCount(0) // it was read
  await prices.click()
  await expect(page).toHaveURL(/\/chat\/chat-4$/)
  await expect(chat(page)).toContainText("Two shops have it for less.")
  await expect(page.locator("#message")).toBeVisible() // it can be gone on with
  await expect.poll(() => server.asked).toContain("PUT /v1/chats/chat-4/read")
  await page.goBack()
  await expect(menu(page, "Inbox")).toBeVisible()
  await expect(prices).toHaveCount(0)
  await menu(page, "Inbox").click()
  await expect(item(page, "Morning weather")).toContainText("It stays dry until Thursday.")
  await expect(item(page, "Kettle prices")).toContainText("Two shops have it for less.")
  await expect(item(page, "New: Kettle prices")).toHaveCount(0)
})

test("a scheduled task that is written before the bots are known is still set", { tag: ["@schedule.run", "@app.slow-connection"] }, async ({ page, open }) => {
  const bots = Promise.withResolvers<void>()
  await page.route("**/v1/bots", async (r) => { await bots.promise; await r.continue() })
  const sent: { bot?: string }[] = []
  await page.route("**/v1/schedules", async (r) => { if (r.request().method() !== "POST") return r.continue(); sent.push(r.request().postDataJSON()); await r.fulfill({ status: 400, json: { error: "Not now." } }) })
  await open("scheduled", { ...ran, path: "/coming-up" })
  await button(page, "Add a scheduled task").click()
  bots.resolve()
  await page.getByLabel("Name").fill("Weather")
  await page.getByLabel("What it should do").fill("Look up the weather")
  await expect(page.getByLabel(/^Let Fenir act/)).toBeVisible()
  await button(page, "Set it").click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]!.bot).toBe("bot-1")
})

test("Inbox shows its saved copy without a connection, and leads from a run to its schedule and back to each run", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  const server = await open("scheduled", { ...ran, path: "/inbox" })
  await expect(item(page, "Morning weather")).toBeVisible()
  server.down = true
  await menu(page, "Home").click()
  await menu(page, "Inbox, 1 new").click()
  await expect(item(page, "Morning weather")).toBeVisible()
  server.down = false
  await item(page, "Morning weather").click()
  await page.getByRole("link", { name: "Its schedule" }).click()
  await expect(page).toHaveURL(/\/coming-up\/schedule-1$/)
  await expect(page.locator("main")).toContainText("What comes of it goes to Inbox. Nothing else happens with it.")
  await expect(page.locator("main")).toContainText("Tuesday, January 6 at 9:30 AM, UTC. Every day. If Fenir is off or still at the last one then, it’s done once afterwards.")
  await page.getByRole("link", { name: "Monday, January 5 at 9:30 AM" }).click()
  await expect(page).toHaveURL(/\/chat\/chat-3$/)
})

test("what Inbox says of a conversation counts when it is opened, also if this device had an older copy of it", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  await page.route("**/v1/inbox", async (r) => {
    const x = await (await r.fetch()).json()
    Object.assign(x.runs.find((o: { chat: { id: string } }) => o.chat.id === "chat-4").chat, { n: 9999, title: "Kettles, by price" })
    await r.fulfill({ json: x })
  })
  const server = await open("scheduled", { ...ran, path: "/chat/chat-4" })
  await expect(chat(page)).toContainText("Two shops have it for less.")
  await page.goto(`${server.url}/inbox`)
  await item(page, "Kettles, by price").click()
  await expect(page.getByRole("heading", { name: "Kettles, by price", level: 1 })).toBeVisible()
})

test("none is left out of Inbox when more came after one had looked further back", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  let count = 4
  await page.route("**/v1/inbox*", async (r) => {
    const { runs: [one] } = await (await r.fetch({ url: r.request().url().replace(/\?.*/, "") })).json(), before = Number(new URL(r.request().url()).searchParams.get("before") ?? count + 1)
    const ns = [before - 1, before - 2].filter((n) => n > 0) // two on a page
    await r.fulfill({ json: { runs: ns.map((n) => ({ ...one, chat: { ...one.chat, id: `chat-9${n}`, title: `Run ${n}` } })), next: ns.at(-1)! > 1 ? String(ns.at(-1)) : null } })
  })
  const server = await open("scheduled", { ...ran, path: "/inbox" }), rows = page.locator("main .inbox > li")
  await button(page, "Earlier ones").click()
  await expect(rows).toHaveCount(4)
  count = 8
  server.tell({ kind: "changed", what: "schedules" })
  await expect(item(page, "Run 8")).toBeVisible()
  await button(page, "Earlier ones").click()
  await expect(rows).toHaveCount(6)
  await button(page, "Earlier ones").click()
  await expect(rows).toHaveCount(8)
})

test("a schedule whose bot was deleted on another device can't be tried or changed any more", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  const server = await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  await expect(page.getByRole("button", { name: /^Try/ })).toBeVisible()
  await page.route("**/v1/schedules", async (r) => { const x = await (await r.fetch()).json(); await r.fulfill({ json: { ...x, schedules: [] } }) })
  await page.route("**/v1/schedules/schedule-1", (r) => r.fulfill({ status: 404, json: { error: "There is no such schedule." } }))
  server.tell({ kind: "bot-gone", bot: "bot-9" })
  await expect(page.locator("main")).toContainText("This isn’t there any more.")
  await expect(page.getByRole("button", { name: /^Try/ })).toHaveCount(0)
})

test("a result that failed or needs the person says so in Inbox", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  await page.route("**/v1/inbox", async (r) => {
    const x = await (await r.fetch()).json(), [one, two] = x.runs
    Object.assign(one.chat, { n: 9999 }); Object.assign(one.chat.task, { state: "waiting", why: "person", ended: null })
    Object.assign(two.chat, { n: 9999 }); Object.assign(two.chat.task, { state: "failed" })
    await r.fulfill({ json: x })
  })
  await open("scheduled", { ...ran, path: "/inbox" })
  await expect(item(page, "Kettle prices")).toContainText("Needs you")
  await expect(item(page, "Morning weather").locator(".broken")).toHaveText("Failed · ")
})

test("what a bot does with a result says that the person wanted it, and leads to the run and its schedule", { tag: "@schedule.act" }, async ({ page, open }, { project }) => {
  await on(page)
  await open("scheduled", { ...ran, path: "/chat/chat-1" })
  const card = page.getByRole("article").filter({ hasText: "Kettle prices" })
  await expect(card).toContainText("You wanted Fenir to act on it: say I would take the second one.")
  await expect(card.getByRole("link", { name: "Its schedule" })).toBeVisible()
  await card.getByRole("link", { name: /^Kettle prices/ }).click()
  if (project.name === "phone") await expect(page).toHaveURL(/\/chat\/chat-4$/)
  else await expect(page.getByRole("complementary", { name: "Task" }).getByRole("link", { name: "Open it in a tab" })).toHaveAttribute("href", "/chat/chat-4")
})

test("a failed answer can still be asked for again after a reminder, but not once Fenir has asked the bot something", { tag: "@schedule.act" }, async ({ page, open }) => {
  await on(page)
  let last: "reminder" | "result" = "reminder"
  await page.route("**/v1/chats/chat-1/messages*", async (r) => {
    const x = await (await r.fetch()).json(), result = x.messages.find((m: { card?: { kind: string } }) => m.card?.kind === "result"), answer = x.messages.find((m: { from: string }) => m.from === "model")
    const reminder = { ...result, text: "Water the plants", card: { kind: "reminder", schedule: null, due: result.created, zone: "UTC", more: 0, done: null, again: false } }
    await r.fulfill({ json: { ...x, messages: [{ ...answer, state: "failed", created: result.created - 1 }, last === "reminder" ? reminder : result] } })
  })
  const server = await open("scheduled", { ...ran, path: "/chat/chat-1" })
  await expect(chat(page)).toContainText("Water the plants")
  await expect(button(page, "Ask again")).toBeVisible()
  last = "result"
  await page.evaluate(() => { localStorage.clear(); indexedDB.deleteDatabase("fenir") })
  await page.goto(`${server.url}/chat/chat-1`)
  await expect(chat(page)).toContainText("You wanted Fenir to act on it")
  await expect(button(page, "Ask again")).toHaveCount(0)
})

test("one that is set only reports, unless the person says what the bot does with it, and says which model it may use", { tag: ["@schedule.act", "@schedule.run"] }, async ({ page, open }) => {
  await on(page)
  const sent: any[] = []
  await page.route("**/v1/schedules", async (r) => {
    if (r.request().method() === "GET") return r.fallback()
    const b = r.request().postDataJSON()
    sent.push(b)
    await r.fulfill({ json: { schedule: { ...b, chat: b.bot, own: b.zone === null, zone: b.zone ?? "America/New_York", state: "on", version: 1, next: Date.UTC(2026, 0, 9, 15), undo: false, wants: null, last: null } } })
  })
  await open("scheduled", { ...ran, path: "/coming-up" })
  const add = button(page, "Add a scheduled task")
  await add.click()
  await expect(page.getByLabel("Name")).toBeFocused()
  await button(page, "Set it").click()
  await expect(page.getByText("Give it a name.")).toBeVisible()
  await page.getByLabel("Name").fill("Backups")
  await button(page, "Set it").click()
  await expect(page.getByText("Write what it should do.")).toBeVisible()
  await page.getByLabel("What it should do").fill("Look whether last night’s backup is there")
  await page.getByLabel("When").fill("2026-01-09T15:00")
  await expect(page.getByText("Nothing is done with it, and no further model is asked.")).toBeVisible()
  await button(page, "Set it").click()
  await expect(page.getByText("Set: Backups")).toBeVisible()
  await expect(add).toBeFocused()

  await add.click()
  await page.getByLabel("Name").fill("Backups 2")
  await page.getByLabel("What it should do").fill("Look again")
  await page.getByLabel("What comes of it goes to").selectOption("The Bot Chat")
  await expect(page.getByLabel("You hear of it")).toHaveCount(0) // it comes once
  await page.getByLabel("How often").selectOption("Every day")
  await page.getByLabel("You hear of it").selectOption("Only when there is something to tell")
  await page.getByLabel("Let Fenir act").check()
  await button(page, "Set it").click()
  await expect(page.getByText("Write what Fenir should do with it.")).toBeVisible()
  await page.getByLabel("What Fenir should do with it").fill("Tell me only if it is missing")
  await page.getByRole("button", { name: /^The one Fenir uses/ }).click()
  await page.getByRole("dialog").getByRole("button", { name: /^Stand-in/ }).last().click()
  await page.keyboard.press("Escape")
  await button(page, "Set it").click()
  await expect(page.getByText("Set: Backups 2")).toBeVisible()
  expect(sent.map((b) => b.job)).toEqual([{ title: "Backups", to: "inbox", act: null, tell: "always", model: null }, { title: "Backups 2", to: "bot-chat", act: "Tell me only if it is missing", tell: "news", model: { account: "stand-in", model: expect.any(String) } }])
})

test("the form says that a schedule uses a plan, also where that is its bot's model or the one for its tasks, as long as it can be used", { tag: ["@schedule.run", "@models.tasks"] }, async ({ page, open }) => {
  await on(page)
  const ref = { account: "chatgpt", model: "gpt-5.4" }, uses = page.getByText("Each time uses some of what your ChatGPT plan allows.")
  let there = true, as: object = { taskModel: ref }
  await page.route("**/v1/bots", async (r) => { const res = await r.fetch(), b = await res.json(); await r.fulfill({ response: res, json: { ...b, bots: b.bots.map((x: object) => ({ ...x, ...as })) } }) })
  await page.route("**/v1/models", async (r) => { const res = await r.fetch(), b = await res.json(); await r.fulfill({ response: res, json: there ? { ...b, models: [...b.models, { ...b.models[0], ref, name: "GPT-5.4" }] } : b }) })
  await open("scheduled", { ...ran, path: "/coming-up" })
  await button(page, "Add a scheduled task").click()
  await expect(uses).toBeVisible()
  await page.getByRole("button", { name: /^The one Fenir uses/ }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Stand-in", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(uses).toHaveCount(0)
  there = false
  await page.reload()
  await button(page, "Add a scheduled task").click()
  await expect(page.getByLabel("What it should do")).toBeVisible()
  await expect(uses).toHaveCount(0)
  there = true
  as = { model: ref }
  await page.reload()
  await button(page, "Add a scheduled task").click()
  await expect(uses).toBeVisible()
})

test("one can be tried at once, and its page says how each time came out and what it took", { tag: ["@schedule.run", "@schedule.quiet"] }, async ({ page, open }) => {
  await on(page)
  let tried = 0, schedule: unknown
  const run = (more: object) => ({ task: null, to: "inbox", inbox: false, delivered: 1, acted: null, how: "done", used: 0, old: false, tried: false, checking: null, asked: 1, began: null, took: null, ...more })
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    const x = await (await r.fetch()).json(), one = x.comings[0]
    x.schedule.job.tell = "news"
    schedule = x.schedule
    await r.fulfill({ json: { ...x, used: 12345, comings: [{ ...one, run: { ...one.run, how: "nothing", used: 2345, tried: true } }, { ...one, due: one.due - 86_400_000, run: run({ old: true, how: "failed" }) }, { ...one, due: one.due - 2 * 86_400_000, state: "skipped", run: null }, { ...one, due: one.due - 3 * 86_400_000, run: run({ task: "goes", how: null }) }] } })
  })
  await page.route("**/v1/schedules/schedule-1/turn", async (r) => {
    expect(r.request().postDataJSON()).toMatchObject({ what: "try" })
    if (!tried++) return r.fulfill({ status: 409, json: { error: "It is being done already, or waits for you." } })
    await r.fulfill({ json: { schedule } })
  })
  await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  const all = page.locator(".runs li")
  await expect(all.nth(0)).toContainText("You tried it · Nothing to tell · About 2,345 tokens")
  await expect(all.nth(1)).toContainText("Failed · As it was set before you changed it · Deleted")
  await expect(all.nth(2)).toContainText("Left out")
  await expect(all.nth(3)).toContainText("Running")
  await expect(all.nth(3)).not.toContainText("=>")
  await expect(page.getByText("About 12,345 tokens in the last 30 days.")).toBeVisible()
  const now = page.getByRole("button", { name: "Try now: Morning weather" })
  await now.click()
  await expect(page.getByText("It is being done already, or waits for you.")).toBeVisible()
  await now.click()
  await expect(page.getByText("Started: Morning weather")).toBeVisible()
})

test("after how many failures one is paused can be chosen, also never, and shows at once", { tag: "@schedule.run" }, async ({ page, open }) => {
  await on(page)
  await open("scheduled", { ...ran, path: "/coming-up" })
  const asked: unknown[] = [], choice = page.getByLabel("It is paused, and you are told")
  let fails: number | null = 3
  await page.route("**/v1/schedules/fails", async (r) => { fails = (r.request().postDataJSON() as { fails: number | null }).fails; asked.push(fails); await r.fulfill({ json: { fails } }) })
  await page.route("**/v1/schedules", async (r) => { const x = await (await r.fetch()).json(); await r.fulfill({ json: { ...x, fails } }) })
  await expect(choice).toHaveValue("3")
  await choice.selectOption("Never, it goes on trying")
  await expect(choice).toHaveValue("")
  await expect.poll(() => asked).toEqual([null])
  await choice.selectOption("After a failure")
  await expect.poll(() => asked).toEqual([null, 1])
  await expect(choice).toHaveValue("1")
})

test("a check is set with its command, asks no model unless the person wants that, and leaves out what isn't on the form any more", { tag: "@schedule.check" }, async ({ page, open }) => {
  await on(page)
  const sent: any[] = []
  await page.route("**/v1/schedules", async (r) => {
    if (r.request().method() === "GET") { const x = await (await r.fetch()).json(); return r.fulfill({ json: { ...x, checks: x.schedules.map((s: { bot: string }) => s.bot) } }) }
    const b = r.request().postDataJSON()
    sent.push(b)
    await r.fulfill({ json: { schedule: { ...b, chat: b.bot, own: b.zone === null, zone: b.zone ?? "America/New_York", state: "on", version: 1, next: Date.UTC(2026, 0, 9, 15), undo: false, wants: null, last: null } } })
  })
  await open("scheduled", { ...ran, path: "/coming-up" })
  const add = button(page, "Add a check"), set = button(page, "Set it")
  await add.click()
  await expect(page.getByLabel("How often")).toHaveValue("day")
  await page.getByLabel("Name").fill("Disk")
  await set.click()
  await expect(page.getByText("Write which command to run.")).toBeVisible()
  await page.getByLabel("Command to run").fill(command)
  await page.getByLabel("First time").fill("2026-01-09T15:00")
  await page.getByLabel("How often").selectOption("Every hour")
  await expect(page.getByText("You are only told what it found. No model is asked.")).toBeVisible()
  await expect(page.getByText("Model", { exact: true })).toHaveCount(0)
  await page.getByLabel("Stop it after so many minutes").fill("0")
  await set.click()
  await expect(page.getByText("Write a whole number of minutes, or leave it empty.")).toBeVisible()
  await page.getByLabel("Stop it after so many minutes").fill("100000")
  await set.click()
  await expect(page.getByText("Set: Disk")).toBeVisible()
  await expect(add).toBeFocused()

  await add.click()
  await page.getByLabel("Name").fill("Disk 2")
  await page.getByLabel("Command to run").fill(command)
  await page.getByLabel("First time").fill("2026-01-09T15:00")
  await expect(page.getByText("It can reach any public site, as long as Fenir may use the web.", { exact: true })).toBeVisible()
  await page.getByLabel("Sites it may reach").fill("example.org, example.com")
  await page.getByLabel("Let Fenir look into").check()
  await set.click()
  await expect(page.getByText("Write what Fenir should do then.")).toBeVisible()
  await page.getByLabel("What Fenir should do then").fill("Say what takes the room")
  await set.click()
  await expect(page.getByText("Set: Disk 2")).toBeVisible()
  expect(sent.map(({ words, missed, job }) => ({ words, missed, check: job.check, tell: job.tell, act: job.act }))).toEqual([
    { words: "", missed: "skip", check: { command, sites: [], minutes: 100_000 }, tell: "news", act: null },
    { words: "Say what takes the room", missed: "once", check: { command, sites: ["example.org", "example.com"], minutes: null }, tell: "news", act: null },
  ])
})

test("a check isn't offered where no bot can run commands, and another change keeps what a bot does with what it finds", { tag: "@schedule.check" }, async ({ page, open }) => {
  await on(page)
  const sent: any[] = []
  await page.route("**/v1/schedules", async (r) => {
    const x = await (await r.fetch()).json(), one = x.schedules.find((s: { id: string }) => s.id === "schedule-1")
    Object.assign(one, { words: "", job: { ...one.job, act: "Free some room", tell: "news", check: { command, sites: [], minutes: 10 } } })
    await r.fulfill({ json: { ...x, checks: [] } })
  })
  await page.route("**/v1/schedules/schedule-1", async (r) => { sent.push(r.request().postDataJSON()); await r.fulfill({ status: 409, json: { error: "Not now" } }) })
  await open("scheduled", { ...ran, path: "/coming-up" })
  await expect(button(page, "Add a scheduled task")).toBeVisible()
  await expect(button(page, "Add a check")).toHaveCount(0)
  await page.getByRole("button", { name: "Change: Morning weather" }).click()
  await expect(page.getByLabel("Let Fenir act")).toBeChecked()
  await page.getByLabel("Name").fill("Disk")
  await button(page, "Save").click()
  await expect(page.getByText("Not now")).toBeVisible()
  expect(sent.map(({ words, job }) => [words, job.title, job.act])).toEqual([["", "Disk", "Free some room"]])
})

test("a check's page shows its command and how each time went, and what it found is text, not something the bot said", { tag: "@schedule.check" }, async ({ page, open }) => {
  await on(page)
  await checks(page)
  const server = await open("scheduled", { ...ran, path: "/coming-up/schedule-1" }), all = page.locator(".runs li")
  await expect(page.locator("main")).toContainText(command)
  await expect(page.locator("main")).toContainText("In its box it reaches example.org and example.com. It can reach any public site, as long as Fenir may use the web.")
  await expect(all.nth(0)).toContainText("Its check has been running for 50 minutes.")
  await expect(all.nth(1)).toContainText("The same as last time")
  await expect(all.nth(2)).toContainText("Nothing to tell")
  await expect(all.nth(2)).toContainText("Its check ran for 12 minutes")
  await expect(all.nth(2)).not.toContainText("Deleted")
  await expect(all.nth(5)).toContainText("Left out 3 times, because the one before wasn’t over.")
  await expect(all.nth(4)).toContainText("Failed · Deleted")
  await page.goto(`${server.url}/chat/chat-3`)
  await expect(chat(page)).toContainText("What the check found")
  await expect(chat(page)).toContainText("The disk is 93% full")
  await chat(page).getByText("The command", { exact: true }).click()
  await expect(chat(page)).toContainText("It ended with 2.")
  await expect(button(page, "Ask again")).toHaveCount(0)
})

test("a run can be stopped at any time, and the page says when one takes much longer than usual or its computer is away", { tag: "@schedule.check" }, async ({ page, open }) => {
  await on(page)
  const asked = await checks(page, { away: "The computer is out of reach. This may still be running.", late: 1 })
  await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  const one = page.locator("li.reminder"), stop = page.getByRole("button", { name: /^Stop this run: / })
  await expect(one).toContainText("Its check has been running for 50 minutes. That is much longer than usual. It goes on until it ends or you stop it. The computer is out of reach. This may still be running.")
  await expect(page.getByRole("button", { name: /^Try now/ })).toHaveCount(0)
  await stop.click()
  await expect(one).toContainText("It is being stopped.")
  await expect(page.getByText(/^Stopping: /)).toBeVisible()
  await expect(stop).toHaveCount(0)
  await expect(one.getByRole("button").first()).toBeFocused()
  expect(asked).toEqual([{ what: "stop", due: expect.any(Number) }])
})

test("a check that comes only once is there while it runs, and can be stopped", { tag: "@schedule.check" }, async ({ page, open }) => {
  await on(page)
  const asked = await checks(page, {}, { state: "over", next: null, repeat: null })
  await open("scheduled", { ...ran, path: "/coming-up" })
  const going = page.locator("section").filter({ has: page.getByRole("heading", { name: "Still running" }) })
  await expect(going).toContainText("Its check has been running for 50 minutes.")
  await expect(going).not.toContainText("It is over.")
  await going.getByRole("button", { name: /^Stop this run: / }).click()
  await expect(going).toContainText("It is being stopped.")
  expect(asked).toEqual([{ what: "stop", due: expect.any(Number) }])
})

test("another bot can be the one that acts on what comes of a scheduled task", { tag: "@schedule.act" }, async ({ page, open }) => {
  await on(page)
  await page.route("**/v1/bots", async (r) => { const res = await r.fetch(), b = await res.json(); await r.fulfill({ response: res, json: { ...b, bots: [...b.bots, { ...b.bots[0], id: "bot-nova", chat: "chat-nova", name: "Nova" }] } }) })
  const sent: { job: object }[] = []
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    if (r.request().method() !== "PATCH") return r.continue()
    const body = r.request().postDataJSON(), { schedule } = await (await r.fetch({ method: "GET", postData: null as never })).json()
    sent.push(body)
    const { by, ...job } = body.job
    await r.fulfill({ json: { schedule: { ...schedule, job: { ...job, ...(by ? { by } : {}) }, version: schedule.version + 1 } } })
  })
  await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  const main = page.locator("main")
  await main.getByRole("button", { name: /^Change/ }).click()
  await page.getByLabel("Let Fenir act on what comes of it").check()
  await page.getByLabel("Who acts on it").selectOption("Nova")
  await expect(main).toContainText("It does that in its own Bot Chat, and may do only what both bots may.")
  await page.getByLabel("What Nova should do with it").fill("Tell me if I need a coat")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(main).toContainText("Then Nova acts on it: Tell me if I need a coat")
  expect(sent.map((s) => s.job)).toMatchObject([{ act: "Tell me if I need a coat", by: "bot-nova" }])
})

test("a scheduled task can work in a repository, which its page names, also once that was removed", { tag: "@schedule.code" }, async ({ page, open }) => {
  await on(page)
  const sent: any[] = [], list = [kitchen]
  await page.route("**/v1/repositories", (r) => r.fulfill({ json: { repositories: list } }))
  await page.route("**/v1/schedules", async (r) => {
    const x = await (await r.fetch()).json(), repository = sent.at(-1)?.job.repository
    if (repository) x.schedules.find((s: { id: string }) => s.id === "schedule-1").job.repository = repository
    await r.fulfill({ json: { ...x, checks: [x.schedules[0].bot] } })
  })
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    const get = r.request().method() === "GET", x = await (await r.fetch({ method: "GET", postData: null as never })).json(), { repository, ...job } = { ...x.schedule.job, ...sent.at(-1)?.job }
    if (!get) { sent.push(r.request().postDataJSON()); const { repository, ...job } = sent.at(-1).job; return r.fulfill({ json: { schedule: { ...x.schedule, job: { ...job, ...(repository ? { repository } : {}) }, version: x.schedule.version + 1 } } }) }
    await r.fulfill({ json: { ...x, schedule: { ...x.schedule, job: { ...job, ...(repository ? { repository } : {}) } } } })
  })
  await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  const main = page.locator("main"), change = main.getByRole("button", { name: /^Change/ }), save = page.getByRole("button", { name: "Save", exact: true })
  await change.click()
  await page.getByLabel("Works in").selectOption("kitchen")
  await expect(main).toContainText("Each time it begins with the newest code, in a copy of its own.")
  await save.click()
  await expect(main).toContainText("It works in kitchen, each time in a new copy.")
  list.pop()
  await page.reload()
  await expect(main).toContainText("It works in a repository that was removed, each time in a new copy.")
  await change.click()
  await expect(page.getByLabel("Works in")).toHaveValue(kitchen.id)
  await page.getByLabel("Works in").selectOption("No repository")
  await save.click()
  await expect(main).not.toContainText("each time in a new copy")
  expect(sent.map((s) => s.job.repository)).toEqual([kitchen.id, null])
})

test("a scheduled task's page says where else what follows may work, and the form chooses that", { tag: "@schedule.code" }, async ({ page, open }) => {
  await on(page)
  const sent: any[] = [], garden = { ...kitchen, id: kitchen.id.replace(/.$/, (c) => (c === "1" ? "2" : "1")), name: "garden" }
  await page.route("**/v1/repositories", (r) => r.fulfill({ json: { repositories: [kitchen, garden] } }))
  await page.route("**/v1/schedules", async (r) => { const x = await (await r.fetch()).json(); await r.fulfill({ json: { ...x, checks: [x.schedules[0].bot] } }) })
  await page.route("**/v1/schedules/schedule-1", async (r) => {
    const x = await (await r.fetch({ method: "GET", postData: null as never })).json()
    if (r.request().method() !== "GET") { sent.push(r.request().postDataJSON().job); return r.fulfill({ json: { schedule: { ...x.schedule, job: { ...x.schedule.job, ...sent[0] }, version: x.schedule.version + 1 } } }) }
    await r.fulfill({ json: x })
  })
  await open("scheduled", { ...ran, path: "/coming-up/schedule-1" })
  const main = page.locator("main"), more = page.getByRole("group", { name: "What follows may also work in" }), acts = page.getByRole("checkbox", { name: /act on what comes of it/ })
  await main.getByRole("button", { name: /^Change/ }).click()
  await page.getByLabel("Works in").selectOption("kitchen")
  await acts.uncheck()
  await expect(more).toHaveCount(0)
  await acts.check()
  await expect(more.getByRole("checkbox")).toHaveCount(1)
  await more.getByRole("checkbox", { name: "garden" }).check()
  await page.getByLabel(/^What .* should do with it$/).fill("Update garden too")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(main).toContainText("What follows may also work in garden.")
  expect(sent.map((j) => j.also)).toEqual([[garden.id]])
})

test("its pages stand still: nothing on them pulses without end", async ({ page, open }) => {
  await open("scheduled", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/coming-up" })
  for (const path of ["/coming-up", "/coming-up/schedule-1", "/inbox"]) {
    await page.goto(new URL(path, page.url()).href)
    await expect(page.locator("main .coming")).toBeVisible()
    expect(await page.locator("main .coming").evaluate((e) => e.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity).length)).toBe(0)
  }
})
