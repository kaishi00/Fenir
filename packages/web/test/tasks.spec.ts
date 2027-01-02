// What a chat shows of a task it had done, and the task itself, against what a real server was recorded saying.
import type { Locator, Page } from "@playwright/test"
import { button, expect, problem, recording, settings, signOut, test, write, toTask, limits } from "./app.ts"

test("a task has one line in the chat it came from, which leads to what it was asked and said", { tag: "@task.run" }, async ({ page, open }) => {
  const server = await open("task", { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  const report = page.locator(".came-of")
  await expect(report).toHaveCount(1)
  await expect(report).toHaveText("Compare boilers·Completed")
  await report.getByRole("link", { name: "Compare boilers" }).click()
  await expect(page).toHaveURL(onPhone(page) ? /\/chat\/chat-3$/ : /\/chat\/chat-2$/) // beside the chat, where there is room
  await expect(page.getByRole("article").filter({ hasText: "The task" }).first()).toContainText("The first one is cheaper to run.")
  expect(server.unknown).toEqual([])
})

test("a finished task is saved as a workflow with one press, which asks its bot in the task", { tag: "@skill.save" }, async ({ page, open }) => {
  const server = await open("task", { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  await button(page, "More for “Compare boilers”").click()
  await page.getByRole("menuitem", { name: "Save as workflow" }).click()
  await expect(page).toHaveURL(onPhone(page) ? /\/chat\/chat-3$/ : /\/chat\/chat-2$/) // beside the chat, where there is room
  await expect(page.getByRole("article").last()).toContainText("/learn") // the stand-in says what it was asked
  expect(server.unknown).toEqual([])
})

test("a task whose answer was cut off says how it goes on, and offers nothing that the server refuses", { tag: "@task.steer" }, async ({ page, open }) => {
  // As it was recorded, but with an end that a stand-in for a model gives only when it is told to.
  const said = JSON.parse(JSON.stringify(recording("task")), (_, x) => (x?.from === "model" && x.chat === "chat-3" && x.state === "done" ? { ...x, state: "failed", problem: "The connection broke." } : x)) as ReturnType<typeof recording>
  await open(said, { signedIn: true, after: "PUT /v1/chats/chat-2/read", path: "/chat/chat-2" })
  // What was said in it can be there before what kind of chat it is.
  let go = () => {}
  const held = new Promise<void>((r) => (go = r))
  await page.route((u) => u.pathname === "/v1/chats/chat-3", async (r) => { await held; await r.fallback() })
  await toTask(page).click()
  try {
    await expect(page.getByText("There’s no answer.").last()).toBeVisible()
    await expect(button(page, "Ask again")).toHaveCount(0)
    await expect(page.getByText("Your message is saved.")).toHaveCount(0)
  } finally { go() }
  await expect(page.getByText("Write to it to go on.")).toHaveCount(1)
  await expect(button(page, "Ask again")).toHaveCount(0)
})

const onPhone = (page: Page) => page.viewportSize()!.width <= 760, itsBox = (page: Page) => page.getByLabel(/^Message to the task/)
const beside = { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" }, theTasks = (page: Page) => page.getByRole("button", { name: /^Tasks/ }), panel = (page: Page) => page.getByRole("complementary", { name: "Its tasks" })

test("a bot's tasks are two presses away from its chat, those that need the person first, and one goes on with the next message", { tag: "@task.find" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await expect(theTasks(page)).toHaveAccessibleName("Tasks 3 open, one needs you")
  await theTasks(page).click()
  await expect(panel(page).getByRole("link")).toContainText([/Find a plumber.*Needs you.*Which day suits you/, /Plan a week in Portugal.*Thinking/, /Sort the garage list.*Queued/, /Go through the photos.*Completed.*There are 40/, /Read the lease.*Failed/, /Compare boilers.*Completed.*cheaper to run/])
  await panel(page).getByRole("link", { name: /Compare boilers/ }).click()
  await expect(page.getByRole("status").filter({ hasText: "Completed" })).toBeVisible()
  await expect(button(page, "Stop the task")).toHaveCount(0)
  if (onPhone(page)) await write(page, "And the second one?")
  else { await itsBox(page).fill("And the second one?"); await itsBox(page).press("Enter") }
  await expect.poll(() => server.asked.filter((a) => a.includes("POST /v1/chats/chat-3/messages")).length).toBe(1)
  expect(server.asked.filter((a) => a.includes("POST /v1/chats/chat-2/messages"))).toEqual([])
  server.unknown.length = 0 // what it answers isn't recorded
})

test("what a bot handed to another one is with its own tasks, and says who does it", { tag: ["@task.find", "@bot.hand-over"] }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.id === "chat-3" && x.task ? { ...x, bot: "nova", task: { ...x.task, giver: x.bot, allowed: [] } } : x?.bots ? { ...x, bots: [...x.bots, { ...x.bots[0], id: "nova", name: "Nova", chat: "novas" }] } : x)) as ReturnType<typeof recording>
  await open(said, beside)
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Compare boilers/ })).toContainText("Nova")
  await expect(panel(page).getByRole("link", { name: /Read the lease/ })).not.toContainText("Nova")
})

test("a search looks at what is here at once, and then at everything that was said in them", { tag: "@task.find" }, async ({ page, open }) => {
  await open("tasks", beside)
  await theTasks(page).click()
  await page.getByRole("searchbox").fill("cheaper")
  await expect(panel(page).getByRole("link")).toContainText([/Compare boilers/])
  await page.getByRole("searchbox").fill("walnuts")
  await expect(panel(page).getByText("No task about “walnuts”.")).toBeVisible()
})

test("a person stops one, and the next begins", { tag: "@task.steer" }, async ({ page, open }) => {
  await open("tasks", { ...beside, path: "/chat/chat-7" })
  await button(page, "Stop the task").click()
  await expect(page.getByText("It goes on only if you write to it.")).toBeVisible()
  await expect(button(page, "Stop the task")).toHaveCount(0)
  await page.getByRole("link", { name: "Back to the chat it belongs to" }).click()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
})

test("one that has used up its tokens says so, and gets more at a press", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "limit", ...(x.most ? { used: x.most } : {}) } : x)) as ReturnType<typeof recording>
  let most: unknown
  await open(said, { ...beside, path: "/chat/chat-5" })
  await page.route("**/v1/tasks/chat-5", (r) => { most = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await expect(page.getByText("It has used 2 million tokens, and may use 2 million.")).toBeVisible()
  await button(page, "Allow 2 million more").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(most).toEqual({ most: 4_000_000 })
  await button(page, "No limit").click()
  await expect.poll(() => most).toEqual({ most: null })
  // Beside it, any number can be chosen, also after there was none.
  await button(page, "Profile").click()
  await button(page, "2 million tokens, change for this task").click()
  await page.getByRole("menuitemradio", { name: "16 million tokens" }).click()
  await expect.poll(() => most).toEqual({ most: 16_000_000 })
})

test("tasks that go on without a limit can get one again in the chat they belong to", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.from === "fenir" && x.card?.kind === "task" && x.card.why === "person" ? { ...x, card: { kind: "limit", group: "group-1", now: null } } : x)) as ReturnType<typeof recording>
  await open(said, beside)
  let most: unknown
  await page.route("**/v1/groups/group-1", (r) => { most = r.request().postDataJSON(); return r.fulfill({ json: {} }) })
  await button(page, "No limit, change for these tasks").click()
  await page.getByRole("menuitemradio", { name: "8 million tokens" }).click()
  await expect.poll(() => most).toEqual({ most: 8_000_000 })
})

test("one that waits for others says for which, needs nobody, and begins at a press", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "others", waits: ["chat-7"] } : x)) as ReturnType<typeof recording>
  await open(said, { ...beside, path: "/chat/chat-5" })
  let begun = 0
  await page.route("**/v1/tasks/chat-5/begin", (r) => { begun++; return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await expect(page.getByRole("status").filter({ hasText: "Waiting for other tasks" })).toContainText("It begins once these have ended: “Plan a week in Portugal”.")
  await button(page, "Begin now").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(begun).toBe(1)
  await page.getByRole("link", { name: "Back to the chat it belongs to" }).click()
  await expect(theTasks(page)).toHaveAccessibleName("Tasks 3 open")
})

test("one that waits in the middle of its work says so, and goes on without the others at a press", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "others", waits: ["chat-7"], begun: true } : x)) as ReturnType<typeof recording>
  await open(said, { ...beside, path: "/chat/chat-5" })
  await expect(page.getByRole("status").filter({ hasText: "Waiting for other tasks" })).toContainText("It goes on once it has heard from these: “Plan a week in Portugal”.")
  await expect(button(page, "Begin now")).toHaveCount(0)
  let asked = 0
  await page.route("**/v1/tasks/chat-5/begin", (r) => { asked++; return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await button(page, "Go on without them").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(asked).toBe(1)
})

for (const at of ["chat-5", "chat-7"] as const) test(`one whose helpers used up what it may use gets more there, and not with the group: in ${at === "chat-5" ? "the task" : "the helper"}`, { tag: ["@task.wait", "@task.helpers"] }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" && x.goal ? { ...x, why: "others", begun: true, waits: ["chat-7"], most: 2_000_000, used: 2_100_000, group: "group-1" }
    : x?.task && x.id === "chat-7" ? { ...x, task: { ...x.task, from: "chat-5", state: "waiting", why: "limit", most: null, group: "group-1" } } : x)) as ReturnType<typeof recording>
  await open(said, { ...beside, path: `/chat/${at}` })
  if (at === "chat-7") {
    await expect(page.getByText("The task that it helps has used all that it may use. You can allow more there.")).toBeVisible()
    return expect(button(page, "Allow 2 million more")).toHaveCount(0)
  }
  await expect(page.getByText("It has used 2.1 million tokens with its helpers, and may use 2 million.")).toBeVisible()
  let most: unknown
  await page.route("**/v1/tasks/chat-5", (r) => { most = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await button(page, "Allow 2 million more").click()
  await expect.poll(() => most).toEqual({ most: 4_100_000 })
})

test("one that waits for something outside says for what, needs nobody, and goes on without it at a press", { tag: "@event.end" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "event", ...(x.goal ? { expects: ["the checks of PR 12"] } : {}) } : x)) as ReturnType<typeof recording>
  await open(said, { ...beside, path: "/chat/chat-5" })
  let begun = 0
  await page.route("**/v1/tasks/chat-5/begin", (r) => { begun++; return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await expect(page.getByRole("status").filter({ hasText: "Waiting for something outside" })).toContainText("It goes on by itself once this has happened: the checks of PR 12.")
  await button(page, "Go on without it").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(begun).toBe(1)
})

test("tasks that used up what they may use together get more in the chat they belong to", { tag: "@task.wait" }, async ({ page, open }) => {
  const said = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" && x.goal ? { ...x, why: "limit", group: "group-1" }
    : x?.from === "fenir" && x.card?.kind === "task" && x.card.why === "person" ? { ...x, card: { kind: "limit", group: "group-1", most: 6_000_000 }, text: "The tasks for this have used all the tokens that they may use together." } : x)) as ReturnType<typeof recording>
  await open(said, { ...beside, path: "/chat/chat-5" })
  await expect(page.getByText("You can allow more in the chat it belongs to.")).toBeVisible()
  await expect(button(page, "Allow 2 million more")).toHaveCount(0)
  let most: unknown
  await page.route("**/v1/groups/group-1", (r) => { most = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await page.getByRole("link", { name: "Back to the chat it belongs to" }).click()
  await button(page, "Allow 2 million more").click()
  await expect(problem(page)).toHaveText("Not now.")
  expect(most).toEqual({ most: 8_000_000 })
  await button(page, "No limit").click()
  await expect.poll(() => most).toEqual({ most: null })
})

test("a person starts one themselves, and asking again after no answer can't start a second", { tag: "@task.start" }, async ({ page, open }) => {
  await open("tasks", beside)
  const asked: { id: string; from: string; goal: string }[] = []
  await page.route("**/v1/tasks", (r) => { if (r.request().method() !== "POST") return r.fallback(); asked.push(r.request().postDataJSON()); return asked.length === 1 ? r.abort() : r.fulfill({ status: 409, json: { error: "Choose a model first." } }) })
  await theTasks(page).click()
  await button(page, "New task").click()
  await page.getByLabel("What Fenir should do").fill("Find a week in Portugal")
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("There’s no connection to Fenir.")
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("Choose a model first.")
  expect(asked[1]).toEqual(asked[0])
  expect(asked[0]).toMatchObject({ from: "chat-2", goal: "Find a week in Portugal" })
  await expect(page.getByLabel("What Fenir should do")).toHaveValue("Find a week in Portugal")
})

test("what was loaded of them is there without a connection", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Compare boilers/ })).toBeVisible()
  await page.waitForTimeout(1500) // it is saved at most once a second
  await page.route("**/v1/**", (r) => r.abort())
  await page.goto(server.url + "/chat/chat-2")
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Compare boilers/ })).toBeVisible()
})

test("a search goes on page by page, and looks at everything once the connection is back", { tag: ["@task.find", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("tasks", { ...beside, most: 1 }), rows = panel(page).getByRole("link")
  await theTasks(page).click()
  await expect(button(page, "Show older ones")).toBeVisible()
  await page.getByRole("searchbox").fill("e")
  const before = await rows.count()
  await button(page, "Show older ones").click()
  await expect.poll(() => server.asked.filter((a) => /words=e&before=/.test(a)).length).toBe(1)
  expect(await rows.count()).toBeGreaterThanOrEqual(before)
  await page.route("**/v1/tasks?*", (r) => r.abort())
  server.down = true
  await expect(page.getByText("No connection to Fenir.")).toBeVisible()
  await page.getByRole("searchbox").fill("walnuts")
  await expect(panel(page).getByText("No task about “walnuts”.")).toBeVisible()
  await page.unroute("**/v1/tasks?*")
  server.down = false
  await expect.poll(() => server.asked.filter((a) => a.includes("words=walnuts")).length).toBe(1)
})

test("another device's number shows here when it came while the tasks were still loading", { tag: ["@task.find", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  let go = () => {}, n = 0
  const held = new Promise<void>((r) => (go = r))
  await page.route("**/v1/tasks?*", async (r) => { const x = await (await r.fetch()).json(), first = !n++; if (first) await held; await r.fulfill({ json: { ...x, atOnce: first ? 1 : 6 } }) })
  await theTasks(page).click()
  await expect.poll(() => n).toBe(1)
  server.tell({ kind: "changed", what: "tasks" })
  await page.waitForTimeout(300)
  go()
  await limits(page).click()
  await expect(button(page, "6 at once, change")).toBeVisible()
})

test("another device's number shows here, and one that ended or went meanwhile isn't open here any more", { tag: ["@task.find", "@task.start"] }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await theTasks(page).click()
  await limits(page).click()
  await expect(button(page, "1 at once, change")).toBeVisible()
  await page.route("**/v1/tasks?*", async (r) => { const x = await (await r.fetch()).json(); await r.fulfill({ json: { ...x, atOnce: 6 } }) })
  server.tell({ kind: "changed", what: "tasks" })
  await expect(button(page, "6 at once, change")).toBeVisible()
  // The list comes anew without two that were open, and nobody said why.
  const row = (name: RegExp) => panel(page).getByRole("link", { name }), id = async (name: RegExp) => (await row(name).getAttribute("href"))!.split("/").at(-1)!, [ended, went] = [await id(/Plan a week/), await id(/Sort the garage/)]
  await page.route((u) => u.pathname === "/v1/chats", async (r) => { const x = await (await r.fetch()).json(); await r.fulfill({ json: { ...x, chats: x.chats.filter((c: { id: string }) => c.id !== ended && c.id !== went) } }) })
  await page.route((u) => u.pathname === `/v1/chats/${ended}`, async (r) => { const { chat } = await (await r.fetch()).json(); await r.fulfill({ json: { chat: { ...chat, n: chat.n + 1, doing: "nothing", task: { ...chat.task, state: "done", ended: 1767604500000, last: "Go in May" } } } }) })
  await page.route((u) => u.pathname === `/v1/chats/${went}`, (r) => r.fulfill({ status: 404, json: { error: "Not found" } }))
  server.tell({ kind: "start" })
  await expect(row(/Plan a week/)).toContainText("Go in May")
  await expect(row(/Sort the garage/)).toHaveCount(0)
})

test("one that Fenir keeps breaking down in says when it tries again, and does so at once if one wants that", { tag: "@task.recover" }, async ({ page, open }) => {
  const until = 1767604500000 + 7 * 24 * 3600_000
  await page.clock.setFixedTime(until - 600_000)
  await open(JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "stopped-twice", until } : x)) as ReturnType<typeof recording>, beside)
  let pressed = 0
  await page.route("**/v1/tasks/*/begin", (r) => { pressed++; return r.fulfill({ json: {} }) })
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Find a plumber/ })).toContainText("Waiting to try again")
  await panel(page).getByRole("link", { name: /Find a plumber/ }).click()
  await expect(page.getByText(/Fenir stopped unexpectedly more than once in the same step\. It tries again at \d+:\d\d [AP]M\./)).toBeVisible()
  await page.getByRole("button", { name: "Try now" }).click()
  await expect.poll(() => pressed).toBe(1)
})

test("one that waits for a file says that, and not that others go first", { tag: "@task.wait" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await theTasks(page).click()
  await panel(page).getByRole("link", { name: /Sort the garage/ }).click()
  await expect(page.getByText(/It begins when another one is finished/)).toBeVisible()
  const chat = (await page.locator(".composer textarea").last().getAttribute("data-where"))!.split("/").at(-1)!
  server.tell({ kind: "message", message: { id: "message-91", chat, n: 9100, created: 1767604500000, text: "This too", from: "person", files: [{ id: "file-91", name: "garage.txt", type: "text/plain", size: 10, state: "arriving" }] } } as never)
  await expect(page.getByText("It begins once its files are here.")).toBeVisible()
})

test("one that asked for permission says so, not that something went wrong", { tag: "@task.wait" }, async ({ page, open }) => {
  const asks = JSON.parse(JSON.stringify(recording("tasks")), (_, x) => (x?.state === "waiting" && x.why === "person" ? { ...x, why: "approval" } : x)) as ReturnType<typeof recording>
  await open(asks, beside)
  await theTasks(page).click()
  await expect(panel(page).getByRole("link", { name: /Find a plumber/ })).toContainText("Needs approval")
  await panel(page).getByRole("link", { name: /Find a plumber/ }).click()
  await expect(page.getByText("It asked something above, and goes on when you answer.")).toBeVisible()
  await expect(page.getByText("stopped twice")).toHaveCount(0)
})

test("one is started for the chat where it was written, also from a page without HTTPS", { tag: "@task.start" }, async ({ page, open }) => {
  await page.addInitScript(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }))
  await open("tasks", beside)
  let from = ""
  await page.route("**/v1/tasks", (r) => { if (r.request().method() !== "POST") return r.fallback(); from = r.request().postDataJSON().from; return r.fulfill({ status: 409, json: { error: "Choose a model first." } }) })
  await theTasks(page).click()
  await button(page, "New task").click()
  await page.getByLabel("What Fenir should do").fill("Find a week in Portugal")
  if (test.info().project.name !== "phone") { // there the panel closes with the chat
    await page.evaluate(() => { history.pushState(history.state, "", "/chat/chat-1"); dispatchEvent(new PopStateEvent("popstate")) })
    await expect(page).toHaveURL(/chat-1$/)
  }
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("Choose a model first.")
  expect(from).toBe("chat-2")
})

test("a long title and large text leave room for both, and its keys open the profile from the tasks", { tag: "@task.find" }, async ({ page, open }) => {
  await open("tasks", beside)
  await theTasks(page).click()
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
  for (const b of await panel(page).locator(".rows b").all()) expect((await b.boundingBox())!.width).toBeGreaterThan(100)
  await page.keyboard.press("Control+Alt+b")
  await expect(page.getByRole("complementary").getByRole("heading", { name: "What it was asked to do" }).or(page.getByRole("complementary").getByLabel("Name"))).toBeVisible()
})

test("what a deleted task left behind is said where the person is then", { tag: "@task.find" }, async ({ page, open }) => {
  await open("tasks", { ...beside, path: "/chat/chat-3" })
  await page.route((u) => u.pathname === "/v1/chats/chat-3", (r) => (r.request().method() === "DELETE" ? r.fulfill({ json: { problem: "The memory can’t be reached." } }) : r.fallback()))
  await button(page, "Profile").click()
  await button(page, "Delete this task").click()
  await button(page, "Delete").click()
  await expect(page).toHaveURL(/chat-2$/)
  await expect(page.getByText("The memory can’t be reached.")).toBeVisible()
  await button(page, "Close").click()
  await expect(page.getByText("The memory can’t be reached.")).toHaveCount(0)
})

test("what tasks may use is changed for all of them, or has no limit", { tag: "@task.start" }, async ({ page, open }) => {
  await open("tasks", beside)
  const asked: unknown[] = []
  await page.route("**/v1/tasks/budget", (r) => { asked.push(r.request().postDataJSON()); return asked.length === 3 ? r.fulfill({ status: 409, json: { error: "Not now." } }) : r.fulfill({ json: {} }) })
  await theTasks(page).click()
  await limits(page).click()
  await button(page, "4 million tokens, change for tasks that belong together").click()
  await page.getByRole("menuitemradio", { name: "No limit" }).click()
  await button(page, "No limit, change for tasks that belong together").click()
  await page.getByRole("menuitemradio", { name: "16 million tokens" }).click()
  await expect(button(page, "16 million tokens, change for tasks that belong together")).toBeVisible()
  await button(page, "2 million tokens, change for a task on its own").click()
  await page.getByRole("menuitemradio", { name: "No limit" }).click()
  await expect(problem(page)).toHaveText("Not now.")
  await expect(button(page, "2 million tokens, change for a task on its own")).toBeVisible()
  expect(asked).toEqual([{ together: null }, { together: 16_000_000 }, { one: null }])
})

test("a number that changes again while the app asks for it isn't missed", { tag: "@task.start" }, async ({ page, open }) => {
  const server = await open("tasks", beside)
  await theTasks(page).click()
  await limits(page).click()
  await expect(button(page, "1 at once, change")).toBeVisible()
  let asked = 0, go = () => {}
  const held = new Promise<void>((r) => (go = r))
  await page.route("**/v1/tasks?*", async (r) => { const n = ++asked === 1 ? 6 : 8, x = await (await r.fetch()).json(); if (n === 6) await held; await r.fulfill({ json: { ...x, atOnce: n } }) })
  server.tell({ kind: "changed", what: "tasks" })
  await expect.poll(() => asked).toBe(1)
  server.tell({ kind: "changed", what: "tasks" })
  await page.waitForTimeout(100) // it has arrived
  go()
  await expect(button(page, "8 at once, change")).toBeVisible()
})

test("a task stands beside the chat that one is in and stays there, each with a box of its own", { tag: "@task.steer" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  const server = await open("tasks", beside), side = page.getByRole("complementary", { name: "Task" }), main = page.getByLabel("Message", { exact: true })
  await main.fill("For the chat")
  await theTasks(page).click()
  await panel(page).getByRole("link", { name: /Compare boilers/ }).click()
  await expect(side.getByRole("region", { name: "Task: Compare boilers" })).toContainText("The first one is cheaper to run.")
  await expect(itsBox(page)).toBeFocused()
  await itsBox(page).fill("For the task")
  await expect(main).toHaveValue("For the chat")
  // What it was asked and what it may use is behind its title, and the menu for that fits, however narrow the panel is.
  await side.getByRole("button", { name: "Compare boilers" }).click()
  await expect(side.getByText("What it was asked to do")).toBeVisible()
  await page.getByRole("separator", { name: "Width of the panel" }).focus()
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight")
  await side.getByRole("button", { name: /change for this task$/ }).click()
  const menu = (await page.getByRole("menuitemradio", { name: "No limit" }).boundingBox())!, box = (await side.boundingBox())!
  expect(menu.x).toBeGreaterThanOrEqual(box.x)
  expect(menu.x + menu.width).toBeLessThanOrEqual(box.x + box.width)
  await page.keyboard.press("Escape")
  // It stays wherever one goes, and leads back to the others.
  await page.getByRole("link", { name: "Home", exact: true }).click()
  await expect(itsBox(page)).toHaveValue("For the task")
  await page.getByRole("link", { name: /Find a plumber/ }).click()
  await expect(side.getByRole("region", { name: "Task: Find a plumber" })).toBeVisible()
  await button(page, "Close the task").click()
  await expect(side).toHaveCount(0)
  await expect(page.getByRole("link", { name: /Find a plumber/ })).toBeFocused()
  // In a tab it isn't in the panel too, and from there it goes back beside its chat.
  await page.getByRole("link", { name: /Go through the photos/ }).click()
  await side.getByRole("link", { name: "Open it in a tab" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Go through the photos" })).toBeVisible()
  await expect(side).toHaveCount(0)
  await button(page, "Show it beside its chat").click()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
  await expect(side).toBeVisible()
  await button(page, "All tasks").click()
  await expect(panel(page)).toBeVisible()
  expect(server.asked.filter((a) => a.endsWith("/messages") && a.startsWith("POST"))).toEqual([])
})

test("a task goes back beside its chat in its own place, and comes back after loading a narrow window again", { tag: ["@task.steer", "@app.tabs"] }, async ({ page, open }) => {
  test.skip(onPhone(page), "the task is the page there")
  await page.setViewportSize({ width: 1500, height: 800 })
  await open("tasks", { ...beside, path: "/files" })
  const pages = page.locator("main > .page"), side = page.getByRole("complementary"), plumber = page.getByRole("link", { name: /Find a plumber/ })
  await page.getByRole("link", { name: "Home", exact: true }).click({ modifiers: ["ControlOrMeta"] })
  await plumber.click()
  await side.getByRole("link", { name: "Open it in a tab" }).click({ button: "middle" })
  await expect(pages.getByRole("tab")).toHaveText([/Files/, /Home/, /Find a plumber/])
  await button(page, "Show it beside its chat").click()
  await expect(pages.getByRole("tab")).toHaveCount(3) // the chat took the task's place, and no other
  await expect(pages.getByRole("tab").nth(1)).toHaveText(/Home/)
  await expect(side).toBeVisible()
  await button(page, "Open something beside this").click()
  await page.getByRole("menuitem").first().click()
  await expect(pages).toHaveCount(2)
  await page.setViewportSize({ width: 600, height: 800 })
  await expect.poll(async () => (await side.boundingBox())!.width).toBe(600)
  await page.reload()
  await page.setViewportSize({ width: 1500, height: 800 })
  await expect(pages).toHaveCount(2)
  await expect(side.getByRole("region", { name: "Task: Find a plumber" })).toBeVisible()
})

test("a task beside another bot's place keeps its own bot's color and its place, also while it slides out", { tag: "@task.steer" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  const server = await open("tasks", { ...beside, path: "/login" })
  // The recording has one bot.
  await page.route("**/v1/bots", async (r) => {
    const { bots, ...rest } = await (await fetch(`${server.url}/v1/bots`, { headers: await r.request().allHeaders() })).json()
    await r.fulfill({ json: { ...rest, bots: [...bots, { ...bots[0], id: "bot-2", name: "Kiko", chat: "chat-of-kiko", face: { shape: "frog", color: null } }] } })
  })
  await page.goto(`${server.url}/chat/chat-2`)
  await theTasks(page).click()
  await panel(page).getByRole("link", { name: /Compare boilers/ }).click()
  const head = page.locator(".side .task-top"), color = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor), chat = page.locator(".page[data-on] .top")
  await expect(head).toBeVisible()
  const its = await color(chat)
  await page.getByRole("link", { name: "New session", exact: true }).click()
  await page.getByRole("radio", { name: "Kiko" }).click()
  await expect.poll(() => color(chat)).not.toBe(its)
  await expect.poll(() => color(head)).toBe(its)
  const { y } = (await head.boundingBox())!
  const closing = await page.evaluate(() => {
    document.querySelector<HTMLElement>(".side .task-top > button:last-child")!.click()
    return new Promise<[number, string]>((done) => requestAnimationFrame(() => {
      for (const a of document.getAnimations()) a.pause()
      const e = document.querySelector(".side .task-top")!
      done([e.getBoundingClientRect().y, getComputedStyle(e).backgroundColor])
      for (const a of document.getAnimations()) a.play()
    }))
  })
  expect(closing).toEqual([y, its])
  await expect(page.locator(".side")).toHaveCount(0)
})
test("the keyboard goes on where it was in the panel, and a task that is gone takes nothing more", { tag: "@task.steer" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  const server = await open("tasks", beside), side = page.getByRole("complementary", { name: "Task" })
  await theTasks(page).click()
  await panel(page).getByRole("link", { name: /Compare boilers/ }).press("Enter")
  await button(page, "All tasks").press("Enter")
  await expect(panel(page).locator(".side-in :focus")).toHaveCount(1)
  await panel(page).getByRole("link", { name: /Compare boilers/ }).press("Enter")
  await button(page, "Close the task").press("Enter")
  await expect(theTasks(page)).toBeFocused()
  await theTasks(page).press("Enter")
  await panel(page).getByRole("link", { name: /Compare boilers/ }).press("Enter")
  await expect(itsBox(page)).toBeVisible()
  const gone = new URL((await side.getByRole("link", { name: "Open it in a tab" }).getAttribute("href"))!, page.url()).pathname.split("/").at(-1)!
  server.tell({ kind: "gone", chat: gone } as never)
  await expect(side.getByText("This chat isn’t here")).toBeVisible()
  await expect(itsBox(page)).toHaveCount(0)
  await side.getByRole("button", { name: "Close the task", exact: true }).last().click()
  await expect(side).toHaveCount(0)
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
})

test("the browser of a task in the panel opens beside the task, which then is the page", { tag: "@task.steer" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  const server = await open("tasks", beside), side = page.getByRole("complementary", { name: "Task" })
  await toTask(page).click()
  await page.setViewportSize({ width: 700, height: 800 })
  const path = (await side.getByRole("link", { name: "Open it in a tab" }).getAttribute("href"))!, task = path.split("/").at(-1)!
  const [bot, last] = await page.evaluate(async (task) => [(await (await fetch("/v1/bots")).json()).bots[0], (await (await fetch(`/v1/chats/${task}/messages`)).json()).messages.findLast((m: { from: string }) => m.from === "model")], task)
  server.tell({ kind: "bot", bot: { ...bot, n: 9000, browser: true } })
  server.tell({ kind: "message", message: { ...last, n: 9001, did: [{ kind: "browsed" }] } })
  await side.getByRole("button", { name: "See the page" }).click()
  await expect(page).toHaveURL(new RegExp(`${path}$`))
  await expect(page.getByRole("complementary", { name: /browser$/ })).toBeVisible()
})

test("a task that went from the panel to the page is kept up to date there", { tag: "@task.find" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  const server = await open("tasks", beside), side = page.getByRole("complementary", { name: "Task" })
  await toTask(page).click()
  await side.getByRole("link", { name: "Open it in a tab" }).click()
  await expect(side).toHaveCount(0)
  // It was in both for a moment, and still counts as shown when the app starts over.
  const before = server.asked.length, task = new URL(page.url()).pathname.split("/").at(-1)
  server.tell({ kind: "start-over" } as never)
  await expect.poll(() => server.asked.slice(before).includes(`GET /v1/chats/${task}/messages`)).toBe(true)
})

test("a task beside the page is gone with whoever signs out, and isn't kept on the device", { tag: "@task.find" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  await open("tasks", beside)
  await toTask(page).click()
  await expect(page.getByRole("complementary", { name: "Task" })).toBeVisible()
  await page.getByRole("separator", { name: "Width of the panel" }).press("ArrowLeft")
  const kept = await page.evaluate(() => localStorage.getItem("fenir.panels"))
  expect(kept).not.toContain("chat-")
  // Ben comes after Ana, in the same window.
  const ben = { person: "person-2", name: "Ben", role: "member", space: "space-2", session: "session-2" }
  await page.route("**/v1/sign-in", (r) => r.fulfill({ json: r.request().method() === "DELETE" ? {} : ben }))
  await page.route("**/v1/me", (r) => r.fulfill({ json: ben }))
  await settings(page).click()
  await signOut(page)
  await page.getByRole("main").getByRole("button").last().click() // someone else
  await page.getByLabel("Name").fill("Ben")
  await page.getByLabel("Password", { exact: true }).fill("Ben's own password")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("navigation", { name: "Main" })).toContainText("Ben")
  await expect(page.getByRole("complementary", { name: "Task" })).toHaveCount(0)
})
