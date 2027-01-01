// Back, and the keys that work on every page.
import type { Page } from "@playwright/test"
import { box, button, chat, expect, test } from "./app.ts"

const four = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-4" } as const, tasks = { signedIn: true, after: "POST /v1/tasks #6", path: "/chat/chat-2" } as const
const path = (page: Page) => new URL(page.url()).pathname, onPhone = (page: Page) => page.viewportSize()!.width <= 760
const profile = (page: Page) => page.getByRole("complementary", { name: "About this chat" }), theTasks = (page: Page) => page.getByRole("complementary", { name: "Its tasks" }), task = (page: Page) => page.getByRole("complementary", { name: "Task", exact: true })
const openTasks = (page: Page) => page.getByRole("button", { name: /^Tasks/ }).click(), openProfile = (page: Page) => page.locator('.page [data-panel="profile"]').click()

test("back closes what was opened last, then goes to the page before, and forward opens it again", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", { ...tasks, path: "/" })
  await page.evaluate(() => { history.pushState(null, "", "/inbox"); history.back() }) // some history that isn't ours to begin with
  await page.goto(new URL("/files", page.url()).href)
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  await openTasks(page)
  await theTasks(page).getByRole("link", { name: /Compare boilers/ }).click()
  await expect(onPhone(page) ? page.getByRole("heading", { name: "Compare boilers" }).first() : task(page)).toBeVisible()
  await page.goBack()
  await expect(theTasks(page)).toBeVisible()
  await page.goBack()
  await expect(theTasks(page)).toHaveCount(0)
  expect(path(page)).toBe("/chat/chat-2")
  await page.goForward()
  await expect(theTasks(page)).toBeVisible()
  await page.goBack()
  await expect(theTasks(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/files$/)
})

test("what was closed in another way is no step for back", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", { ...tasks, path: "/files" })
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  for (let i = 0; i < 2; i++) {
    await openProfile(page)
    await button(page, "Close the profile").click()
    await expect(profile(page)).toHaveCount(0)
  }
  await openTasks(page)
  await theTasks(page).getByRole("link", { name: /Compare boilers/ }).click()
  if (onPhone(page)) { await page.goBack(); await button(page, "Close the tasks").click(); await expect(theTasks(page)).toHaveCount(0) } else { await button(page, "All tasks").click(); await button(page, "Close the tasks").click(); await expect(theTasks(page)).toHaveCount(0) }
  await page.goBack()
  await expect(page).toHaveURL(/\/files$/)
  await expect(theTasks(page)).toHaveCount(0)
})

test("back closes a menu, and choosing in one is a step of its own", { tag: "@app.back" }, async ({ page, open }) => {
  await open("bots", four)
  const model = page.getByRole("button", { name: /model$/ }), picker = page.getByRole("dialog", { name: "Model" })
  await model.click()
  await expect(picker).toBeVisible()
  await page.goBack()
  await expect(picker).toHaveCount(0)
  expect(path(page)).toBe("/chat/chat-4")
  await page.goForward()
  await expect(picker).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  if (onPhone(page)) return
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Fenir/ }).first().click({ button: "right" })
  await page.getByRole("menuitem", { name: "Open", exact: true }).click()
  await expect(page).not.toHaveURL(/chat-4$/)
  await page.goBack()
  await expect(page).toHaveURL(/chat-4$/)
  await expect(page.getByRole("menu")).toHaveCount(0)
})

test("the mouse's back button closes only the menu, and what is written stays", { tag: "@app.back" }, async ({ page, open }) => {
  await open("bots", four)
  await box(page).fill("Half a thought")
  await page.getByRole("button", { name: /model$/ }).click()
  // As it arrives from a mouse. What the browser does then is going back.
  await chat(page).dispatchEvent("pointerdown", { button: 3, buttons: 8, bubbles: true })
  await expect(page.getByRole("dialog", { name: "Model" })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("dialog", { name: "Model" })).toHaveCount(0)
  expect(path(page)).toBe("/chat/chat-4")
  await expect(box(page)).toHaveValue("Half a thought")
})

test("what is written for a new task is still there after back closed the panel", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", tasks)
  await openTasks(page)
  await button(page, "New task").click()
  const goal = page.getByLabel(/^What .+ should do$/)
  await goal.fill("Find a dentist")
  await page.goBack()
  await expect(theTasks(page)).toHaveCount(0)
  await openTasks(page)
  await expect(goal).toHaveValue("Find a dentist")
  await button(page, "Cancel").click()
  await button(page, "Close the tasks").click()
  await openTasks(page)
  await expect(theTasks(page)).toBeVisible()
  await expect(goal).toHaveCount(0)
})

test("a new task that was on its way when back closed its form is no second one", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", tasks)
  const sent: { id: string; goal: string }[] = []
  let answer = () => {}
  await page.route((u) => u.pathname === "/v1/tasks", async (r) => {
    if (r.request().method() !== "POST") return r.fallback()
    sent.push(r.request().postDataJSON())
    await new Promise<void>((done) => { answer = done })
    await r.abort()
  })
  const goal = page.getByLabel(/^What .+ should do$/)
  await openTasks(page)
  await button(page, "New task").click()
  await goal.fill("Find a dentist")
  await button(page, "Start").click()
  await expect.poll(() => sent.length).toBe(1)
  await page.goBack()
  await expect(theTasks(page)).toHaveCount(0)
  answer()
  await openTasks(page)
  await expect(goal).toHaveValue("Find a dentist")
  await button(page, "Start").click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toEqual(sent[0])
  answer()
})

test("back closes a menu in a panel, and the panel stays", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", tasks)
  await openTasks(page)
  await theTasks(page).getByRole("button", { name: /at once, change$/ }).click()
  await expect(page.getByRole("menu")).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(theTasks(page)).toBeVisible()
  await page.goBack()
  await expect(theTasks(page)).toHaveCount(0)
})

test("a task that is beside the page again after loading it stays when back closes what lies over it", { tag: "@app.back" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a task is the page there")
  await open("tasks", tasks)
  await page.getByRole("link", { name: "Open the task" }).first().click()
  await expect(task(page)).toBeVisible()
  await page.reload()
  await expect(task(page)).toBeVisible()
  await page.keyboard.press("Control+k")
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole("dialog", { name: "Search" })).toHaveCount(0)
  await expect(task(page)).toBeVisible()
  await page.goBack()
  await expect(task(page)).toHaveCount(0)
})

test("loading the page again leaves no step that does nothing", { tag: "@app.back" }, async ({ page, open }) => {
  await open("tasks", { ...tasks, path: "/files" })
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  await openProfile(page)
  await expect(profile(page)).toBeVisible()
  await page.reload()
  await expect(page.locator('.page [data-panel="profile"]')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/files$/)
})

test.describe("keys", () => {
  test.beforeEach(({}, { project }) => { test.skip(project.name === "phone", "they are for a keyboard") })

  test("the search finds a chat, a bot and a page by a few letters", { tag: "@app.keys" }, async ({ page, open }) => {
    await open("bots", four)
    const finder = page.getByRole("dialog", { name: "Search" }), words = finder.getByRole("searchbox")
    await expect(box(page)).toBeVisible()
    await page.keyboard.press("Control+k")
    await expect(words).toBeFocused()
    await words.fill("appear")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/\/settings\/look$/)
    await expect(finder).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/chat-4$/)
    await expect(finder).toHaveCount(0)
    await page.getByRole("button", { name: "Search", exact: true }).click()
    await words.fill("no such thing")
    await expect(finder.getByRole("status")).toContainText("Nothing is called “no such thing”.")
    await page.keyboard.press("Escape")
    await expect(finder).toHaveCount(0)
    await page.keyboard.press("Control+k")
    await page.goBack()
    await expect(finder).toHaveCount(0)
    expect(path(page)).toBe("/chat/chat-4")
    await page.goForward()
    await expect(words).toBeFocused()
    await page.goBack()
    await expect(finder).toHaveCount(0)
    expect(path(page)).toBe("/chat/chat-4")
  })

  test("keys open the next bot, a new session with it, the settings and their own list", { tag: "@app.keys" }, async ({ page, open }) => {
    await open("bots", { ...four, path: "/chat/chat-1" })
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^K?\s?Kiko/ })).toBeVisible()
    await box(page).fill("Half a thought")
    await page.keyboard.press("Alt+ArrowDown")
    await expect(page).not.toHaveURL(/chat-1$/)
    await expect(box(page)).toBeFocused()
    await page.keyboard.press("Alt+ArrowUp")
    await expect(page).toHaveURL(/chat-1$/)
    await expect(box(page)).toHaveValue("Half a thought")
    await page.keyboard.press("Alt+Shift+ArrowDown") // on a Mac it marks what is written
    await expect(page).toHaveURL(/chat-1$/)
    await page.keyboard.press("Control+Shift+O")
    await expect(page).toHaveURL(/\/new\/[^/]+$/)
    await expect(box(page)).toBeFocused()
    await page.keyboard.press("Control+,")
    await expect(page).toHaveURL(/\/settings$/)
    await page.keyboard.press("Control+Alt+B") // nothing to show here, so no step either
    await page.goBack()
    await expect(page).toHaveURL(/\/new\/[^/]+$/)
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Kiko/ }).first().click({ button: "right" })
    await expect(page.getByRole("menu")).toBeVisible()
    await page.keyboard.press("Control+,")
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.getByRole("menu")).toHaveCount(0)
    await page.keyboard.press("Control+/")
    await expect(page.getByRole("heading", { level: 1, name: "Keyboard shortcuts" })).toBeVisible()
    await expect(page.locator(".keys > div").filter({ hasText: "Next bot" })).toContainText("Alt↓")
  })

  test("an older session is found though it isn’t on this device yet", { tag: "@app.keys" }, async ({ page, open }) => {
    let all: { id: string; title: string }[] = [], asked = 0
    await page.route((u) => u.pathname === "/v1/chats", async (r) => {
      if (new URL(r.request().url()).searchParams.has("before")) { asked++; return r.fulfill({ json: { chats: [{ ...all.find((c) => c.title), id: "chat-old", title: "The boat in Lisbon", active: 1 }], next: null } }) }
      const x = await (await r.fetch({ url: r.request().url() }).catch(() => undefined))?.json().catch(() => undefined) ?? undefined
      if (!x) return r.fallback()
      all = x.chats
      await r.fulfill({ json: { ...x, next: "chat-1" } })
    })
    await open("bots", four)
    await expect(box(page)).toBeVisible()
    await page.keyboard.press("Control+k")
    await page.getByRole("searchbox").fill("lisbon")
    await expect(page.getByRole("dialog", { name: "Search" }).getByRole("link", { name: /The boat in Lisbon/ })).toBeVisible()
    expect(asked).toBe(1)
  })

  test("when what is here fills the search, the older ones can still be had", { tag: "@app.keys" }, async ({ page, open }) => {
    let all: { id: string; title: string }[] = []
    await page.route((u) => u.pathname === "/v1/chats", async (r) => {
      const one = all.find((c) => c.title)
      if (new URL(r.request().url()).searchParams.has("before")) return r.fulfill({ json: { chats: [{ ...one, id: "chat-old", title: "Boat trip, the first", active: 1 }], next: null } })
      const x = await (await r.fetch({ url: r.request().url() }).catch(() => undefined))?.json().catch(() => undefined) ?? undefined
      if (!x) return r.fallback()
      all = x.chats
      await r.fulfill({ json: { ...x, chats: [...all, ...Array.from({ length: 12 }, (_, i) => ({ ...all.find((c) => c.title), id: `boat-${i}`, title: `Boat trip ${i + 2}` }))], next: "chat-1" } })
    })
    await open("bots", four)
    await expect(box(page)).toBeVisible()
    await page.keyboard.press("Control+k")
    await page.getByRole("searchbox").fill("boat trip")
    const finder = page.getByRole("dialog", { name: "Search" })
    await expect(finder.getByRole("link")).toHaveCount(12)
    await finder.getByRole("button", { name: "Show more" }).click()
    await expect(finder.getByRole("link", { name: /Boat trip, the first/ })).toBeVisible()
    await expect(finder.getByRole("button", { name: "Show more" })).toHaveCount(0)
  })
})
