// What a bot does on its way to an answer: what one sees of it, and what stays afterwards.
import { answers, button, chat, expect, test } from "./app.ts"

const there = { signedIn: true, after: "DELETE /v1/chats/chat-2", path: "/chat/chat-1" } as const
const page1 = "https://energy-lab.example/tests/meters", web = { kind: "web", searches: [{ words: "Find out whether it is good\nmeter test" }], pages: [{ title: "Twelve meters, one winter", address: page1 }] }
const note = "I’ll look at a test first.", said = [0, note.length + 2], began = 1767604500000
let n = 101
const answer = (text: string, more: object, state = "writing") => ({ kind: "message", message: { id: "a", chat: "chat-1", n: n++, created: Date.now(), text, from: "model", model: { account: "stand-in", model: "stand-in" }, state, ...more } }) as never
const now = (tool: string, of: string) => ({ tool, of, started: began }), did = (...tools: string[]) => tools.map((tool) => ({ tool, times: 1 }))
const steps = [
  { kind: "thought", text: "Two sources would be good.", started: began, ms: 2100 },
  { kind: "said", start: 0, length: note.length, started: began },
  { kind: "tool", tool: "search_web", of: "meter test", started: began, ms: 900 },
  { kind: "tool", tool: "read", of: page1, started: began, ms: 900 },
  { kind: "tool", tool: "read", of: "https://gone.example/", started: began, ms: 100, failed: true },
]

test("while a bot works, one sees what it does and what for, and its steps one by one", { tag: "@chat.steps" }, async ({ page, open }) => {
  const server = await open("bots", there), last = answers(page).last()
  await page.route("**/messages/a/steps", (r) => r.fulfill({ json: { steps: steps.slice(2, 3) } }))
  server.tell(answer("", { work: { tools: did("search_web"), ms: 0, now: now("search_web", "meter test") } }))
  await expect(last).toContainText("Searching the web")
  await expect(last).toContainText("“meter test”")
  await expect(button(page, "What it did so far")).toHaveCount(0) // nothing is done yet
  const high = async () => (await last.locator(".walker").boundingBox())!.height, before = await high()
  server.tell(answer("", { did: [web], work: { tools: did("search_web", "read"), ms: 900, now: now("read", page1) } }))
  await expect(last).toContainText("Reading energy-lab.example")
  await expect(last.locator(".bead")).toHaveCount(1)
  expect(await high()).toBe(before)
  await button(page, "What it did so far").click()
  await expect(last.getByRole("listitem")).toHaveText(["Searched the web Find out whether it is good meter test"])
})

test("what it says before it goes on steps back for the answer, and is among the steps afterwards", { tag: "@chat.steps" }, async ({ page, open }) => {
  const server = await open("bots", there), last = answers(page).last(), line = button(page, "Searched once, read one page, 3 s")
  await page.route("**/messages/a/steps", (r) => r.fulfill({ json: { steps } }))
  server.tell(answer(note, {}))
  await expect(last.getByText(note)).toBeVisible()
  server.tell(answer(note, { said, work: { tools: did("search_web"), ms: 0, now: now("search_web", "meter test") } }))
  await expect(last.locator(".its-words[data-past]")).toHaveText(note)
  const work = { tools: [{ tool: "search_web", times: 1 }, { tool: "read", times: 2 }], thought: 2100, ms: 3000 }
  server.tell(answer(`${note}\n\nYes, it is good.`, { said, did: [web], work }))
  await expect(last.getByText("Yes, it is good.")).toBeVisible()
  await expect(last.getByText(note)).toBeVisible() // there is time to read it
  await expect(last.getByText(note)).toHaveCount(0, { timeout: 8000 })
  server.tell(answer(`${note}\n\nYes, it is good.`, { said, did: [web], work }, "done"))
  await line.click()
  await expect(last.getByRole("listitem")).toHaveCount(5)
  await expect(last.getByText(note)).toBeVisible()
  await expect(last.getByRole("link", { name: "Twelve meters, one winter" })).toHaveAttribute("href", page1)
  await expect(last.getByText("This page didn’t open")).toBeVisible()
  await expect(button(page, "Thought for 2 s")).toHaveAttribute("aria-expanded", "false")
  // The answer is what one copies, and not what came before it.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
  await last.hover()
  await last.getByRole("button", { name: "More for this answer" }).click()
  await page.getByRole("menuitem", { name: "Copy" }).click()
  await expect(chat(page).getByText("Copied")).toBeAttached()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Yes, it is good.")
})

test("an answer that was stopped keeps the last thing that was said, and steps that were forgotten say so", { tag: "@chat.steps" }, async ({ page, open }) => {
  const server = await open("bots", there), last = answers(page).last()
  await page.route("**/messages/a/steps", (r) => r.fulfill({ json: { steps: [] } }))
  server.tell(answer(note, { said, did: [web], work: { tools: did("search_web", "read"), ms: 2000 } }, "stopped"))
  await expect(last.getByText(note)).toBeVisible()
  await expect(last.locator("[data-past]")).toHaveCount(0)
  await button(page, "Searched once, read one page, 2 s").click()
  await expect(last).toContainText("The steps aren’t kept anymore, because something in them was forgotten.")
  await expect(last.getByRole("link", { name: "Twelve meters, one winter" })).toBeVisible()
})

test("the steps show how long each took, what was cut off, a command from before the first one, and nothing that was forgotten", { tag: "@chat.steps" }, async ({ page, open }) => {
  const server = await open("bots", there), last = answers(page).last(), items = last.getByRole("listitem"), address = "https://energy-lab.example"
  const setup = { kind: "command", id: "setup", text: "npm ci", boxed: true, sites: [], state: "ended", code: 0, why: null, output: { head: "added 12 packages", tail: "", bytes: 17 } }
  let all: object[] = [{ kind: "said", start: 0, length: note.length }, { kind: "tool", tool: "search_web", of: "meter test", started: began, ms: 4000 }, { kind: "tool", tool: "read", of: address, started: began, ms: 100 }, { kind: "tool", tool: "read", of: "f-0a1b2c3d", started: began, ms: 100 }, { kind: "tool", tool: "make_file", of: "secret.md", started: began }]
  await page.route("**/messages/a/steps", (r) => r.fulfill({ json: { steps: all } }))
  const more = { said, did: [setup, { ...web, pages: [{ title: "The lab", address: `${address}/` }, { title: "Its second page", address: page1 }] }], work: { tools: did("search_web", "read", "make_file"), ms: 9000 } }
  server.tell(answer(`${note}\n\nYes.`, more, "stopped"))
  await last.locator(".did-it").click()
  await expect(items).toHaveCount(8) // the last has a list of its own
  await expect(items.nth(0)).toContainText("npm ci")
  await expect(items.nth(2)).toContainText("Searched the web 4 s")
  await expect(items.nth(3).getByRole("link", { name: "The lab" })).toBeVisible()
  await expect(items.nth(4)).toHaveText("Read a saved text")
  await expect(last.getByRole("link", { name: "Its second page" })).toHaveAttribute("href", page1) // opened by that name
  await expect(items.nth(5)).toContainText("This didn’t get to its end")
  // Something was forgotten: what was in the steps is gone before the new ones are here, and what it said stays.
  let arrive = () => {}
  const held = new Promise<void>((go) => { arrive = go })
  await page.route("**/messages/a/steps", async (r) => { await held; await r.fulfill({ json: { steps: [] } }) })
  server.tell(answer(`${note}\n\nYes.`, more, "stopped"))
  await expect(last.getByText("secret.md")).toHaveCount(0)
  arrive()
  await expect(last).toContainText("The steps aren’t kept anymore")
  await expect(last.getByText(note)).toBeVisible()
  await expect(last.getByText("npm ci")).toBeVisible()
})

test("a wait that a restart ended isn't shown as a command that failed", { tag: "@commands.restart" }, async ({ page, open }) => {
  const server = await open("bots", there), last = answers(page).last(), cut = (cut: string, more: object = {}) => ({ kind: "tool", tool: "run", of: "make all", started: began, command: "c", cut, ...more })
  await page.route("**/messages/a/steps", (r) => r.fulfill({ json: { steps: [cut("goes-on"), cut("over"), cut("unknown"), { kind: "tool", tool: "run", of: "make none", started: began, ms: 100, failed: true }, { kind: "tool", tool: "end_task", of: null, started: began, ms: 100, failed: true }] } }))
  server.tell(answer("All good.", { work: { tools: [{ tool: "run", times: 4 }, { tool: "end_task", times: 1 }], ms: 3000 } }, "done"))
  await last.getByRole("button", { name: /^\S+ .*3 s$/ }).click()
  await expect(last.getByRole("listitem")).toHaveText([
    "Fenir was restarted. Only the wait for this command ended, and the command goes on.make all", "Fenir was restarted. Only the wait for this command ended, and the command is over by now.make all",
    "Fenir was restarted, and nobody knows how this command ended.make all", "This command didn’t work make none", "The task couldn’t end yet",
  ])
})

test("a command that takes long says for how long, its person hears of it, and it can be stopped there", { tag: "@commands.long" }, async ({ page, open }) => {
  const server = await open("bots", there), render = { kind: "command", id: "render", text: "render film.blend", boxed: true, sites: [], state: "running", began: Date.now() - 3600_000, code: null, why: null, output: null }
  let stopped = 0
  await page.route("**/commands/render/stop", (r) => { stopped++; return r.fulfill({ json: {} }) })
  server.tell(answer("It renders.", { did: [render], work: { tools: did("run"), ms: 9000 } }, "done"))
  server.tell({ kind: "message", message: { id: "long-1", chat: "chat-1", n: 100_000, created: Date.now() + 1, text: "A command has been running for an hour. It goes on until it ends, and you can stop it at any time.", from: "fenir", card: { kind: "going", command: "render" } } })
  const told = page.getByRole("article").filter({ hasText: "A command takes long" })
  await expect(told).toContainText("Running for 60 minutes")
  await told.getByRole("button", { name: "Stop render film.blend" }).click()
  await expect.poll(() => stopped).toBe(1)
  server.tell(answer("It renders.", { did: [{ ...render, state: "stopped", began: undefined }], work: { tools: did("run"), ms: 9000 } }, "done"))
  await expect(told).toContainText("Stopped")
  await expect(told.getByRole("button", { name: "Stop render film.blend" })).toHaveCount(0)
})
