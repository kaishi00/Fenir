// What a task changed in a repository, and what the person does with it.
import type { Page } from "@playwright/test"
import { button, expect, problem, test, toTask } from "./app.ts"
import { coding, kitchen, now } from "./coding.ts"

const onPhone = (page: Page) => page.viewportSize()!.width <= 760

test("what a task changed is there file by file, and only what is opened is asked for", { tag: "@code.good" }, async ({ page, open }) => {
  const s = await coding(page, open), asked: string[] = []
  page.on("request", (r) => { if (r.url().includes("/patch?")) asked.push(new URL(r.url()).searchParams.get("path")!) })
  await button(page, "Changes").click()
  await expect(s.panel.getByRole("listitem")).toContainText([/tea\.ts.*\+2.*−1/, /a-rather-long-name.*\+1/, /kettle\.png.*Not text/])
  await expect(s.panel).toContainText("fenir/more-tea")
  expect(asked).toEqual([])
  await s.panel.getByRole("button", { name: /^tea\.ts/ }).click()
  await expect(s.panel.getByRole("region", { name: "Changes in src/pages/tea.ts" })).toContainText("rooibos")
  expect(asked).toEqual(["src/pages/tea.ts"])
  await button(s.panel, "Close the changes").click()
  await expect(s.panel).toHaveCount(0)
  await expect(button(page, "Changes")).toBeFocused()
})

test("\"Looks good\" is for exactly what was on the screen, and says where it is then", { tag: "@code.good" }, async ({ page, open }) => {
  const s = await coding(page, open, { hands: () => { Object.assign(s.has, { end: "brought" }); return { json: { handed: { into: "main" } } } } })
  await button(page, "Changes").click()
  await button(s.panel, "Looks good, bring it into main").click()
  await expect(s.panel.getByText("It’s in main in your folder now.")).toBeVisible()
  await expect(s.panel.getByText("All of it is in main.")).toBeVisible()
  await expect(button(s.panel, "Looks good, bring it into main")).toHaveCount(0)
  expect(s.handed).toEqual([{ how: "bring", now }])
})

test("a pull request that couldn't be opened from here has a link, and one that is open can be merged", { tag: "@code.push" }, async ({ page, open }) => {
  const s = await coding(page, open, { hands: (how) => {
    if (how === "merge") return { status: 409, json: { error: "The pull request doesn't have the newest changes. Push them first." } }
    return { json: { handed: { to: kitchen.remote, branch: "fenir/more-tea", url: null, by: "https://github.com/ana/kitchen/pull/new", why: "gh isn't there" } } }
  } })
  await button(page, "Changes").click()
  await button(s.panel, "Open a pull request").click()
  await expect(s.panel.getByRole("link", { name: "Open the pull request yourself" })).toHaveAttribute("href", "https://github.com/ana/kitchen/pull/new")
  s.has.url = "https://github.com/ana/kitchen/pull/7"
  await button(s.panel, "Look again").click()
  await expect(s.panel.getByRole("link", { name: "See the pull request" })).toHaveAttribute("href", s.has.url)
  await button(s.panel, "Merge the pull request").click()
  await expect(problem(page)).toHaveText("The pull request doesn't have the newest changes. Push them first.")
})

test("without an answer nobody claims that it worked, and pressing again asks for the same", { tag: "@code.good" }, async ({ page, open }) => {
  const s = await coding(page, open)
  await button(page, "Changes").click()
  await button(s.panel, "Looks good, bring it into main").click()
  await expect(problem(page)).toContainText("Nobody knows yet whether it worked.")
  await button(s.panel, "Looks good, bring it into main").click()
  await expect.poll(() => s.handed.length).toBe(2)
  expect(s.handed[1]).toEqual(s.handed[0])
})

test("whoever may not push gets the changes as a file, and nothing that would be refused", { tag: "@code.good" }, async ({ page, open }) => {
  const s = await coding(page, open, { changes: { can: [] } })
  await button(page, "Changes").click()
  await expect(s.panel.getByRole("button", { name: /Looks good|pull request|push/i })).toHaveCount(0)
  const file = s.panel.getByRole("link", { name: "Download all changes" })
  await expect(file).toHaveAttribute("download", "more-tea.patch")
  await expect(file).toHaveAttribute("href", `/v1/tasks/chat-3/patch?now=${s.has.now}`)
})

test("whose changes come along is said beside \"Looks good\", with the way to each, and also that nobody can say it", { tag: "@code.good" }, async ({ page, open }) => {
  const s = await coding(page, open, { changes: { also: [{ chat: "chat-5", title: "Offer oat milk" }], apart: [{ title: null, files: ["tea.txt"] }, { title: null, files: ["cup.txt"], elsewhere: true }] } })
  await button(page, "Changes").click()
  await expect(s.panel.getByText("The changes of another task come along, since this one builds on them: Offer oat milk")).toBeVisible()
  await expect(s.panel.getByRole("link", { name: "Offer oat milk" })).toHaveAttribute("href", "/chat/chat-5")
  await expect(s.panel.getByText("When it began, the newest code of main didn’t go together with what it builds on, in tea.txt.")).toBeVisible()
  await expect(s.panel.getByText("When it began, the code of main at the repository’s address didn’t go together with what your folder has, in cup.txt.")).toBeVisible()
  s.has.also = null
  await button(s.panel, "Look again").click()
  await expect(s.panel.getByText("Fenir can’t tell now whether changes of other tasks come along.")).toBeVisible()
  await expect(button(s.panel, "Looks good, bring it into main")).toBeEnabled()
})

test("a task whose newest code can't be had says why, and begins from older code only after a press", async ({ page, open }) => {
  const s = await coding(page, open)
  await s.did([{ kind: "approval", id: "approval-1", of: "older", value: kitchen.remote!, title: "The newest state of main in kitchen can’t be had now. Begin from an older one?", command: "Could not resolve host github.com\n\nThe newest that is here ends with: Offer tea", may: ["once"], answer: "open" }], true)
  const card = page.getByRole("group", { name: /asks first/ })
  await expect(card).toContainText("Could not resolve host github.com")
  await expect(card).toContainText(`The newest is at ${kitchen.remote}`)
  await expect(card.getByRole("button")).toHaveText(["Begin anyway"]) // without a press it waits
  await expect(card.getByRole("button", { name: "Begin anyway" })).toBeVisible()
})

test("an answer says which files it changed, and a push waits for a yes that says where to", { tag: "@code.push" }, async ({ page, open }) => {
  const s = await coding(page, open)
  await s.did([{ kind: "edited", files: ["src/pages/tea.ts", "a/b.md", "c.md", "d.md"] }, { kind: "approval", id: "approval-1", of: "push", value: kitchen.remote!, title: "Fenir wants to push its changes to kitchen.", command: "Offer more tea", may: ["once", "always"], answer: "open" }], true)
  await expect(page.getByText("Changes tea.ts, b.md, c.md and 1 more")).toBeVisible()
  const card = page.getByRole("group", { name: "Fenir asks first" })
  await expect(card).toContainText(`To ${kitchen.remote}`)
  await expect(button(card, "Push it")).toBeVisible()
  await expect(button(card, "Always for this repository")).toBeVisible()
  await button(card, "See the changes").click()
  await expect(s.panel).toBeVisible()
})

test("in the panel beside a chat, what a task changed takes the task's place, and leads back to it", { tag: "@code.good" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows it as a page")
  const s = await coding(page, open, { path: "/chat/chat-2" }), side = page.getByRole("complementary", { name: "Task" })
  await toTask(page).click()
  await button(side, "Changes").click()
  await expect(s.panel.getByRole("button", { name: /^tea\.ts/ })).toBeVisible()
  await expect(page).toHaveURL(/\/chat\/chat-2$/)
  const back = s.panel.getByRole("button", { name: /^Back to/ })
  await expect(back).toBeFocused()
  await back.press("Enter")
  await expect(side.getByLabel(/^Message to the task/)).toBeFocused() // as when it opens
  await button(side, "Changes").press("Enter")
  await button(s.panel, "Close the changes").click()
  await expect(s.panel).toHaveCount(0)
  await expect(toTask(page)).toBeFocused()
  // It stays beside the chat while another page is open, and beside the task once that is the page.
  await toTask(page).click()
  await button(side, "Changes").click()
  await expect(back).toBeVisible()
  await page.reload()
  await button(side, "Changes").click()
  await expect(s.panel.getByRole("button", { name: /^tea\.ts/ })).toBeVisible()
  await page.evaluate(() => { history.pushState(history.state, "", "/chat/chat-3"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(button(page, "Changes")).toHaveAttribute("aria-expanded", "true")
  await expect(s.panel.getByRole("button", { name: /^tea\.ts/ })).toBeVisible()
  await expect(back).toHaveCount(0)
})

test("with two pages, what a task changed belongs to the page that one uses", { tag: "@code.good" }, async ({ page, open }) => {
  test.skip(onPhone(page), "a phone shows one page")
  const s = await coding(page, open), pages = page.locator("main > .page")
  await button(page, "Open something beside this").click()
  await page.getByRole("menuitem", { name: "Home" }).click()
  await expect(pages).toHaveCount(2)
  await button(pages.first(), "Changes").press("Enter")
  await expect(s.panel.getByRole("button", { name: /^tea\.ts/ })).toBeVisible()
  await button(s.panel, "Close the changes").press("Enter")
  await expect(s.panel).toHaveCount(0)
  await expect(button(pages.first(), "Changes")).toBeFocused()
  await button(pages.first(), "Changes").press("Enter")
  await pages.nth(1).getByRole("textbox").first().click()
  await expect(s.panel).toHaveCount(0) // Home has no changes
  await button(pages.first(), "Changes").press("Enter")
  await expect(s.panel).toBeVisible()
})

test("a push that waits on Home leads to the task, with what it changed beside it", { tag: "@code.push" }, async ({ page, open }) => {
  const s = await coding(page, open, { path: "/" })
  const chat = await page.evaluate(async () => (await (await fetch("/v1/tasks?bot=bot-1")).json()).tasks.find((c: { id: string }) => c.id === "chat-3"))
  s.tell({ kind: "chat", chat: { ...chat, n: 9000, doing: "asks", task: { ...chat.task, state: "waiting", why: "approval", ended: null } } } as never)
  await s.did([{ kind: "approval", id: "approval-1", of: "push", value: kitchen.remote!, title: "Fenir wants to push its changes to kitchen.", command: "Offer more tea", may: ["once"], answer: "open" }], true)
  await page.getByRole("button", { name: "See the changes" }).click()
  await expect(page).toHaveURL(/\/chat\/chat-3$/)
  await expect(s.panel.getByRole("button", { name: /^tea\.ts/ })).toBeVisible()
  await expect(s.panel.getByRole("button", { name: /^Back to/ })).toHaveCount(0)
})

test("a bot that wants to add a repository shows its whole address, and says what a yes means", { tag: "@code.add" }, async ({ page, open }) => {
  const s = await coding(page, open), card = page.getByRole("group", { name: "Fenir asks first" })
  await s.did([{ kind: "approval", id: "approval-1", of: "repository", value: "https://git.example.org/ana/pantry", title: "Fenir wants to add a repository and work in it.", may: ["once"], answer: "open" }], true)
  await expect(card).toContainText("Address")
  await expect(card).toContainText("https://git.example.org/ana/pantry")
  await expect(card).toContainText("You didn’t write this folder or address here, so it asks.")
  await expect(button(card, "Add it")).toBeVisible()
  await expect(button(card, "Don’t add it")).toBeVisible()
})

test("a repository is added by its folder, and asking again after no answer adds no second one", { tag: "@code.repository" }, async ({ page, open }) => {
  await coding(page, open, { path: "/settings/repositories", repositories: [] })
  const asked: { id: string }[] = []
  await page.route("**/v1/repositories", (r) => { if (r.request().method() !== "POST") return r.fallback(); asked.push(r.request().postDataJSON()); return asked.length === 1 ? r.abort() : r.fulfill({ json: { repository: { ...kitchen, id: asked[0]!.id } } }) })
  await button(page, "Add a repository").click()
  await page.getByLabel("Folder", { exact: true }).fill("~/code/kitchen")
  await page.getByLabel("Command that makes a fresh copy ready").fill("pnpm install")
  await button(page, "Add it").click()
  await expect(problem(page)).toHaveText("There’s no connection to Fenir.")
  await button(page, "Add it").click()
  await expect(page.getByText("kitchen is added. You can start a task in it now.")).toBeVisible()
  expect(asked[1]).toEqual(asked[0])
  expect(asked[0]).toMatchObject({ folder: "~/code/kitchen", setup: "pnpm install" })
  await expect(button(page, "Change kitchen")).toBeFocused()
})

test("only what was changed of a repository is sent, and removing one says what is lost first", { tag: "@code.repository" }, async ({ page, open }) => {
  await coding(page, open, { path: "/settings/repositories" })
  const sent: unknown[] = []
  await page.route("**/v1/repositories/*", (r) => { sent.push(r.request().postDataJSON() ?? r.request().method()); return r.request().method() === "PATCH" ? r.fulfill({ json: { repository: { ...kitchen, files: [".env"] } } }) : r.fulfill({ status: 409, json: { error: "A task still works in this repository. Stop it first." } }) })
  await button(page, "Change kitchen").click()
  await page.getByLabel("Files to copy that aren’t in Git").fill(".env\n\n")
  await page.getByLabel("Days until a copy that nobody uses is cleared").fill("")
  await button(page, "Save").click()
  await expect(page.getByText("kitchen is saved.")).toBeVisible()
  await button(page, "Change kitchen").click()
  await button(page, "Remove it from Fenir").click()
  await expect(page.getByText("What finished tasks changed and nobody brought in is lost.")).toBeVisible()
  await button(page, "Remove kitchen").click()
  await expect(problem(page)).toHaveText("A task still works in this repository. Stop it first.")
  expect(sent).toEqual([{ files: [".env"], keeps: null }, "DELETE"])
})

test("a person starts a task in a repository, and one who has none sees no choice", { tag: "@code.repository" }, async ({ page, open }) => {
  await coding(page, open, { path: "/chat/chat-2" })
  let sent: unknown
  await page.route("**/v1/tasks", (r) => { if (r.request().method() !== "POST") return r.fallback(); sent = r.request().postDataJSON(); return r.fulfill({ status: 409, json: { error: "Choose a model first." } }) })
  await page.getByRole("button", { name: /^Tasks/ }).click()
  await button(page, "New task").click()
  await page.getByLabel("What Fenir should do").fill("Offer more tea")
  await button(page, "No repository, change").click()
  await page.getByRole("menuitemradio", { name: "kitchen" }).click()
  await button(page, "Start").click()
  await expect(problem(page)).toHaveText("Choose a model first.")
  expect(sent).toMatchObject({ goal: "Offer more tea", repository: kitchen.id })
  await page.goBack()
  await page.getByRole("button", { name: /^Tasks/ }).click()
  await expect(button(page, "kitchen, change")).toBeVisible()
  // Started before the repositories are here, and after it was removed: never without the one that was chosen.
  for (const gone of [false, true]) {
    await page.route("**/v1/repositories", (r) => (gone ? r.fulfill({ json: { repositories: [] } }) : new Promise(() => {})))
    await page.evaluate(() => localStorage.removeItem("fenir.lists"))
    sent = undefined
    await page.reload()
    await page.getByRole("button", { name: /^Tasks/ }).click()
    await expect(button(page, gone ? "One that was removed, change" : "Loading, change")).toBeVisible()
    await button(page, "Start").click()
    await expect.poll(() => sent).toMatchObject({ goal: "Offer more tea", repository: kitchen.id })
  }
})
