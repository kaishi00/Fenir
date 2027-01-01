// The web, as the owner sets it and as an answer shows it, against what a real server was recorded saying.
import type { Message } from "@fenir/protocol"
import { answers, button, expect, problem, test } from "./app.ts"

const last = { signedIn: true, after: "PATCH /v1/bots/bot-1 #2", path: "/chat/chat-2" }
const at = { signedIn: true, after: "POST /v1/chats", path: "/settings/web" }

test("the owner reads who gets the words, turns searching on, and sets what it is done with", { tag: "@web.search" }, async ({ page, open }) => {
  const server = await open("web", at)
  const on = page.getByRole("switch", { name: "Bots may search the web" })
  await expect(page.getByText(/^Parallel gets what a bot searches for, and may train its models on it/)).toBeVisible()
  await expect(on).not.toBeChecked()
  server.slowMs = 300
  await on.click()
  await expect(on).toBeChecked() // at once
  await expect(page.getByText("Trying one search first")).toBeVisible()
  await expect(page.getByText("Trying one search first")).toHaveCount(0)
  await expect(on).toBeChecked()
  server.slowMs = 0

  await button(page, "Change Parallel").click()
  await page.getByLabel(/^Key/).fill("a-key-for-parallel")
  await button(page, "Try this key").click()
  await expect(page.getByText("In use. With your key, ending llel.")).toBeVisible()
  await expect(button(page, "Change Parallel")).toBeFocused()

  await button(page, "Set a limit").click()
  await page.getByLabel("Searches a day for each person").fill("none")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "Type a whole number" })).toBeVisible()
  await page.getByLabel("Searches a day for each person").fill("20")
  await page.keyboard.press("Enter")
  await expect(page.getByText(/^Each person’s bots may search 20 times a day/)).toBeVisible()

  await button(page, "Change SearXNG").click()
  await page.getByLabel("Where it runs").fill("http://garden.example/searx")
  await button(page, "Try it and use it").click()
  await expect(page.getByText("In use. At http://garden.example/searx")).toBeVisible()
  await expect(page.getByText(/^The SearXNG that was set up here gets/)).toBeVisible()

  // It follows pages by itself, so the owner has to say first that it can't reach the home.
  await button(page, "Change Firecrawl").click()
  await page.getByLabel("Where it runs").fill("http://garden.example/draw")
  await button(page, "Try it and use it").click()
  await expect(problem(page).filter({ hasText: "Tick first" })).toBeVisible()
  await page.getByRole("checkbox").check()
  await button(page, "Try it and use it").click()
  await expect(page.getByText(/gets their addresses for that, at http:\/\/garden\.example\/draw/)).toBeVisible()

  await button(page, "Add a network").click()
  await page.getByLabel("The network’s addresses").fill("203.0.113.0/24")
  await page.keyboard.press("Enter")
  await expect(button(page, "Remove 203.0.113.0/24")).toBeVisible()
  await button(page, "Add a network").click()
  await page.getByLabel("The network’s addresses").fill("my router")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "“my router” isn't a network" })).toBeVisible()
  await expect(page.getByLabel("The network’s addresses")).toHaveValue("my router")

  await button(page, "Change Parallel").click()
  await expect(page.getByText(/^Parallel gets what a bot searches for/)).toBeVisible() // before it can be pressed
  await button(page, "Search with Parallel").click()
  await expect(page.getByText("Bots search with Parallel now.")).toBeVisible()
})

test("whoever isn’t the owner sees who gets the words and how often, and changes nothing", { tag: "@web.search" }, async ({ page, open }) => {
  await page.route("**/v1/me", async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...await res.json(), role: "member" } }) })
  await page.route("**/v1/web", (r) => r.fulfill({ json: { on: true, service: "parallel", limit: 20, today: 2, month: 7, note: "Parallel gets what a bot searches for.", owner: null } }))
  await open("web", at)
  await expect(page.getByText("Your bots may search the web.")).toBeVisible()
  await expect(page.getByText("Parallel gets what a bot searches for.")).toBeVisible()
  await expect(page.getByText("Searched twice today, 7 times in the last 30 days. At most 20 times a day")).toBeVisible()
  await expect(page.getByRole("main").getByRole("switch")).toHaveCount(0)
  await expect(page.getByRole("main").locator(".part").getByRole("button")).toHaveAccessibleName("More about “Opening pages”")
})

test("while the limit is taken away, it can’t be saved too", { tag: "@web.search" }, async ({ page, open }) => {
  let sent = 0, go = () => {}
  const held = new Promise<void>((f) => { go = f })
  await page.route("**/v1/web", async (r) => { if (r.request().method() !== "PUT") return r.fallback(); sent++; await held; await r.fulfill({ status: 409, json: { error: "This was changed somewhere else." } }) })
  await open("web", { ...at, after: "PUT /v1/web #7" })
  await button(page, "Change the limit").click()
  await button(page, "No limit").click()
  await expect(button(page, "Taking it away")).toBeVisible()
  await page.getByLabel("Searches a day for each person").press("Enter")
  await expect(button(page, "Save the limit")).toHaveCount(0)
  go()
  await expect(problem(page).filter({ hasText: "This was changed somewhere else." })).toBeVisible()
  await expect(button(page, "Save the limit")).toBeVisible()
  expect(sent).toBe(1)
})

test("one bot may be kept off the web", { tag: "@web.search" }, async ({ page, open }) => {
  const server = await open("web", { signedIn: true, after: "PUT /v1/web #7", path: "/chat/chat-2" })
  await button(page, "Profile").click()
  const on = page.getByRole("switch", { name: "Use the web" })
  await expect(on).toBeChecked()
  await on.click()
  await expect(on).not.toBeChecked()
  await expect.poll(() => server.asked.filter((a) => a.startsWith("PATCH")).length).toBe(1)
  await on.click()
  await expect(on).toBeChecked()
})

test("what it looks up shows while it does, and what was sent and read under its answer", { tag: ["@web.search", "@web.read"] }, async ({ page, open }) => {
  const server = await open("web", { ...last, byHand: true }), elsewhere: string[] = []
  page.on("request", (r) => { if (!r.url().startsWith(server.url)) elsewhere.push(r.url()) })
  const m = { id: "m1", chat: "chat-2", created: Date.now(), from: "model", model: { account: "stand-in", model: "stand-in" }, text: "" } as const
  const did = { kind: "web" as const, searches: [{ words: "Find beans\nbeans in May" }, { words: null }], pages: [] as { title: string; address: string }[] }
  const say = (n: number, more: object) => server.tell({ kind: "message", message: { ...m, n, state: "writing", ...more } as Message })
  const works = (tool: string, of: string) => ({ did: [did], work: { tools: [{ tool, times: 1 }], ms: 0, now: { tool, of, started: Date.now() } } })
  say(1000, works("search_web", "Find beans\nbeans in May"))
  const reply = answers(page).last()
  await expect(reply.getByText("Searching the web")).toBeVisible()
  await expect(reply.locator(".now .sign")).toHaveAttribute("data-s", "working")
  await expect(reply.locator(".walker .face")).toHaveAttribute("data-does", "working") // the face says the same
  say(1001, works("read", "https://garden.example/beans"))
  await expect(reply.getByText("Reading garden.example")).toBeVisible()
  say(1002, { did: [did] })
  await expect(reply.getByText(/ is thinking$/)).toBeVisible()
  const pages = [{ title: "Beans", address: "https://garden.example/beans" }, { title: "", address: "http://beans.example/sow" }, { title: "Odd", address: "javascript:alert(1)" }]
  say(1003, { state: "done", text: "In May. ![A bean](https://garden.example/bean.png) [More](https://garden.example/more) [Odd](javascript:alert(2))", did: [{ ...did, pages }] })

  const line = button(page, "Searched twice, read 3 pages")
  await expect(line).toHaveAttribute("aria-expanded", "false")
  await line.click()
  await expect(reply.getByText("beans in May")).toBeVisible()
  await expect(reply.getByText("What it searched for was forgotten.")).toBeVisible()
  // Only pages can be tapped. They open in a new tab, and don't hear where from.
  const links = reply.getByRole("link")
  expect(await links.evaluateAll((all) => all.map((a) => [a.textContent, (a as HTMLAnchorElement).href, (a as HTMLAnchorElement).target, (a as HTMLAnchorElement).rel]))).toEqual([
    ["Picture: A bean", "https://garden.example/bean.png"], ["More", "https://garden.example/more"], ["Beans", "https://garden.example/beans"], ["http://beans.example/sow", "http://beans.example/sow"],
  ].map((l) => [...l, "_blank", "noopener noreferrer"]))
  await line.click()
  await expect(reply.getByText("beans in May")).toHaveCount(0)
  // Nothing of those pages was loaded: no picture, no icon.
  await expect(reply.locator("img:not(.reply-name img)")).toHaveCount(0)
  expect(elsewhere).toEqual([])
})

test("told to remember “that” after it read something from outside, a bot asks what is meant", { tag: "@web.outside" }, async ({ page, open }) => {
  const server = await open("web", { ...last, after: "POST /v1/chats/chat-2/messages #2" }), reply = answers(page).last()
  const card = page.getByRole("group", { name: "Fenir asks to remember this" })
  await expect(card).toContainText("It read something from outside in this chat, so it asks whether that’s what you meant")
  await expect(card).toContainText("Sows beans in the middle of May")
  server.slowMs = 200
  await button(page, "Remember it").click()
  await expect(button(page, "Remembering")).toBeVisible()
  await expect(reply).toContainText("Remembered: Sows beans in the middle of May")
  await expect(reply.locator(".remembered")).toBeFocused()
  await expect(card).toHaveCount(0)
})

test("saying no changes nothing, and what was forgotten doesn’t stand there any more", { tag: "@web.outside" }, async ({ page, open }) => {
  await open("web", { ...last, after: "POST /v1/chats/chat-2/messages #3" })
  const card = page.getByRole("group", { name: "Fenir asks to change what it remembers" })
  await expect(card).toContainText("NowSows beans in the middle of May")
  await expect(card).toContainText("ThenSows beans in June")
  await card.getByRole("button", { name: "No" }).click()
  await expect(answers(page).last()).toContainText("Not changed to: Sows beans in June")

  await open("web", { ...last, after: "POST /v1/chats/chat-2/messages #4" })
  await expect(page.getByRole("group", { name: "Fenir asks to forget this" })).toContainText("Sows beans in the middle of May")
  await button(page, "Forget it").click()
  await expect(answers(page).last()).toContainText("Forgotten.")
  await expect(answers(page).last()).not.toContainText("Sows beans")
})

test("the owner says how many browsers run at once, or leaves it to Fenir", { tag: "@browser.turns" }, async ({ page, open }) => {
  const sent: unknown[] = []
  let browsers: unknown = "auto"
  const now = () => ({ on: true, service: "parallel", limit: null, today: 0, month: 0, note: "Parallel gets what a bot searches for.", owner: { key: null, searxng: null, firecrawl: null, home: [], browsers, people: [] } })
  await page.route("**/v1/web", (r) => { if (r.request().method() === "PUT") { const b = r.request().postDataJSON() as { browsers: unknown }; sent.push(b); browsers = b.browsers } return r.fulfill({ json: now() }) })
  await open("web", at)
  await expect(page.getByText(/^Fenir runs as many of the bots’ browsers at once as fit well/)).toBeVisible()
  await button(page, "Change how many run").click()
  await page.getByLabel("Browsers that run at once").fill("0")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "Type a whole number" })).toBeVisible()
  await page.getByLabel("Browsers that run at once").fill("6")
  await page.keyboard.press("Enter")
  await expect(page.getByText(/^Fenir runs 6 browsers at once\./)).toBeVisible()
  await expect(button(page, "Change how many run")).toBeFocused()
  await button(page, "Change how many run").click()
  await button(page, "No fixed number").click()
  await expect(page.getByText(/^There’s no fixed number of browsers/)).toBeVisible()
  await button(page, "Change how many run").click()
  await button(page, "Let Fenir decide").click()
  await expect(page.getByText(/^Fenir runs as many of the bots’ browsers at once as fit well/)).toBeVisible()
  expect(sent).toEqual([{ browsers: 6 }, { browsers: null }, { browsers: "auto" }])
})
