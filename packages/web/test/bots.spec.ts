// Making, changing and deleting bots, and what a person's bots know about them, against what a real server was recorded saying.
import type { Page } from "@playwright/test"
import { answers, button, expect, lists, problem, says, test, write } from "./app.ts"

const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true })
const profile = (page: Page) => page.getByRole("complementary", { name: "About this chat" })
const kiko = { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }
async function open(page: Page, part: RegExp): Promise<void> {
  if (!await profile(page).isVisible()) await button(page, "Profile").click()
  await profile(page).getByRole("button", { name: part }).click()
}

test("a new bot is made from a starting point that can be written over, and nothing of it is lost on the way", { tag: "@bot.make" }, async ({ page, open }) => {
  const server = await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-1" })
  await (await lists(page)).getByRole("link", { name: "New bot" }).click()
  await button(page, "Make it").click()
  await expect(problem(page)).toHaveText("Give it a name first.")
  await expect(field(page, "Name")).toBeFocused()
  await field(page, "Name").fill("Kiko")
  await page.getByRole("radio", { name: "Frog" }).click()
  await field(page, "What it’s for").fill("Help with the garden.")
  await field(page, "Personality, in words").fill("You are a fox.")
  // A look at another starting point, and a reload, take nothing away.
  await page.getByRole("radio", { name: /^Coach/ }).click()
  await expect(field(page, "Personality, in words")).toHaveValue(/^You are steady/)
  await page.reload()
  await page.getByRole("radio", { name: /^Like Fenir/ }).click()
  await expect(field(page, "Personality, in words")).toHaveValue("You are a fox.")
  await expect(field(page, "Name")).toHaveValue("Kiko")
  await expect(page.getByText("Adds about 9 tokens to every message.")).toBeVisible()

  // Its answer is lost, and it is still made once.
  server.lost = ["POST /v1/bots"]
  await button(page, "Make Kiko").click()
  await expect(problem(page)).toContainText("What you wrote is kept here.")
  server.lost = []
  await button(page, "Make Kiko").click()
  await expect(page.getByRole("heading", { level: 1, name: "Kiko" })).toBeVisible()
  await expect((await lists(page)).getByRole("link", { name: /^Kiko/ })).toHaveCount(1)
  await (await lists(page)).getByRole("link", { name: "New bot" }).click()
  await expect(field(page, "Name")).toHaveValue("")
})

test("a new bot starts with a face that no other has, which brings its color, and another can be picked", { tag: "@bot.make" }, async ({ page, open }) => {
  await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-1" })
  await (await lists(page)).getByRole("link", { name: "New bot" }).click()
  const faces = page.getByRole("radiogroup", { name: "Face" }).getByRole("radio"), colors = page.getByRole("radiogroup", { name: "Color" }), face = page.locator(".face.huge")
  await expect(faces).toHaveCount(17)
  await expect(page.getByRole("radio", { name: "Cat" })).toBeChecked() // Fenir is the wolf
  await expect(face.locator("svg")).toBeVisible()
  const own = colors.getByRole("radio", { name: "Its own" }), mint = colors.getByRole("radio", { name: "Mint" })
  await expect(own).toBeChecked()
  // All of them are pictures that a browser can draw, and no two are the same.
  const drawn = await faces.locator("img").evaluateAll((all) => Promise.all((all as HTMLImageElement[]).map(async (i) => { await i.decode(); return i.src })))
  expect(new Set(drawn).size).toBe(16)
  await page.getByRole("radio", { name: "Letter" }).click()
  await field(page, "Name").fill("Kiko")
  await expect(face).toHaveAttribute("data-letter", "K")
  await expect(own).toBeChecked()
  await mint.click()
  await expect(face).toHaveCSS("background-color", "rgb(127, 220, 196)")
  await page.getByRole("radio", { name: "Teapot" }).click()
  // One that was picked stays with the next one.
  await expect(mint).toBeChecked()
  await own.click()
  await expect(own).toBeChecked()
})

test("a bot's face sleeps in the list, is awake in its chat, and goes along with an answer", { tag: "@chat.activity" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "the list and the chat aren't beside each other there")
  const server = await open("answer-in-pieces", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" }), list = (await lists(page)).getByRole("link", { name: /^Fenir/ }).locator(".face"), top = page.locator("header.top .face")
  await expect(list).toHaveAttribute("data-does", "idle")
  await expect(list.locator("img")).toBeVisible()
  await expect(top).not.toHaveAttribute("data-does")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await write(page, "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await says(server)
  await expect(top).toHaveAttribute("data-does", /thinking|writing/)
  const head = top.locator("svg .head")
  expect(await head.evaluate((e) => e.getAnimations().length)).toBe(1)
  await page.emulateMedia({ reducedMotion: "reduce" })
  expect(await head.evaluate((e) => e.getAnimations().length)).toBe(0)
})

test("what is changed while a bot is being made goes to it too", { tag: "@bot.make" }, async ({ page, open }) => {
  const server = await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-1" }), sent: unknown[] = []
  await page.route("**/v1/bots/*", async (r) => {
    const change = r.request().postDataJSON(), { bots } = await (await fetch(`${server.url}/v1/bots`, { headers: await r.request().allHeaders() })).json()
    sent.push(change)
    await r.fulfill({ json: { bot: { ...bots.at(-1), id: r.request().url().split("/").at(-1), ...change, n: 900 } } })
  })
  await (await lists(page)).getByRole("link", { name: "New bot" }).click()
  await field(page, "Name").fill("Kiko")
  await page.getByRole("radio", { name: "Frog" }).click()
  await field(page, "What it’s for").fill("Help with the garden.")
  await field(page, "Personality, in words").fill("You are a fox.")
  server.slowMs = 800
  await button(page, "Make Kiko").click()
  await field(page, "What it’s for").fill("Help with the garden and the bees.")
  await expect.poll(() => sent).toEqual([{ instructions: "Help with the garden and the bees." }])
  await expect(page).toHaveURL(/\/chat\//)
})

test("a bot is changed beside its chat, and each change shows on the rest of the page", { tag: "@bot.make" }, async ({ page, open: start }, { project }) => {
  await start("own-bots", kiko)
  await open(page, /^What it’s for/)
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden.")
  await expect(button(page, "Save")).toHaveCount(0)
  await field(page, "What it’s for").fill("Help with the garden and the bees.")
  await button(page, "Save").click()
  await expect(profile(page).getByText("Saved", { exact: true })).toBeVisible()
  await field(page, "Name").fill("Kiki")
  await field(page, "Name").press("Enter")
  if (project.name === "computer") await expect(page.getByRole("heading", { level: 1, name: "Kiki" })).toBeVisible()
  await button(page, "Older versions").click()
  await expect(profile(page).getByText("Help with the garden.", { exact: true })).toBeVisible()
  // Pressed while it still slides open, the button can be gone from under the pointer before the release.
  await page.locator(".slide").evaluateAll((all) => Promise.allSettled(all.flatMap((s) => s.getAnimations().map((a) => a.finished))))
  await page.getByRole("button", { name: /^Put back/ }).click()
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden.")
  await button(page, "Undo").click()
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden and the bees.")
  await page.getByRole("button", { name: "Change Kiki’s face" }).click()
  await page.getByRole("radio", { name: "Ghost" }).click()
  await expect(page.getByRole("radio", { name: "Ghost" })).toBeChecked()
})

test("what is being written survives a lost connection and a reload, and goes out by itself", { tag: "@bot.make" }, async ({ page, open: start }) => {
  const server = await start("own-bots", kiko)
  await open(page, /^What it’s for/)
  await expect(answers(page)).toContainText("Hello from Kiko")
  await page.waitForTimeout(1500) // until the page's own copy is saved
  await field(page, "What it’s for").fill("Help with the garden and the bees.")
  server.down = true
  await button(page, "Save").click()
  await expect(profile(page).getByText("Not saved yet.")).toBeVisible()
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden and the bees.")
  await page.reload()
  await open(page, /^What it’s for/)
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden and the bees.")
  server.down = false
  await expect.poll(() => server.asked.filter((a) => a.startsWith("PATCH /v1/bots/")).length, { timeout: 15_000 }).toBe(1)
  await expect(profile(page).getByText("Saved", { exact: true })).toBeVisible()
})

test("what another device changed shows by itself, and never takes the place of what is being written", { tag: ["@bot.make", "@profile.everywhere"] }, async ({ page, open: start }) => {
  const server = await start("own-bots", { ...kiko, after: "PATCH /v1/bots/bot-2 #2" })
  await open(page, /^What it’s for/)
  await expect(field(page, "What it’s for")).toHaveValue("Help with the garden and the bees.")
  const bot = (n: number, instructions: string) => server.tell({ kind: "bot", bot: { ...now, n, instructions } })
  const now = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: { name: string }) => b.name === "Kiki")
  bot(900, "Help with the roses.")
  await expect(field(page, "What it’s for")).toHaveValue("Help with the roses.")
  await field(page, "What it’s for").fill("Help with the pond.")
  bot(901, "Help with the fence.")
  await expect(page.getByText("This was changed on another device while you wrote.")).toBeVisible()
  await expect(field(page, "What it’s for")).toHaveValue("Help with the pond.")
  await button(page, "Take the other one").click()
  await expect(field(page, "What it’s for")).toHaveValue("Help with the fence.")
})

test("a bot is deleted with all that is its own once its name is typed, and the only one can't be", { tag: "@bot.make" }, async ({ page, open: start }) => {
  await start("own-bots", { ...kiko, after: "PATCH /v1/bots/bot-2 #5" })
  await open(page, /^Delete Kiki/)
  await expect(profile(page)).toContainText("Nothing of it can be brought back.")
  await button(page, "Delete Kiki").click()
  await expect(problem(page)).toHaveText("Type Kiki to delete it.")
  await page.getByLabel("Type Kiki to delete it").fill("Kiki")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/$/)
  const list = await lists(page)
  await expect(list.getByRole("link", { name: /^Fenir/ })).toHaveCount(1)
  await expect(list.getByRole("link", { name: /^Kiki/ })).toHaveCount(0)
  await list.getByRole("link", { name: /^Fenir/ }).click()
  if (await button(page, "Profile").getAttribute("aria-expanded") === "false") await button(page, "Profile").click() // it stays open on a computer
  await expect(page.getByText("Fenir is your only bot, so it can’t be deleted.")).toBeVisible()
})

test("a chat opened by its address goes with its bot, also while it is loading", { tag: "@bot.make" }, async ({ page, open: start }) => {
  let go = () => {}
  const held = new Promise<void>((done) => { go = done })
  await page.route("**/v1/chats", async (r) => { const res = await r.fetch(), x = await res.json(); await r.fulfill({ json: { ...x, chats: x.chats.filter((c: { id: string }) => c.id !== "chat-2") } }) })
  await page.route("**/v1/chats/chat-2", async (r) => { const res = await r.fetch(); await held; await r.fulfill({ response: res }) })
  const server = await start("own-bots", kiko)
  await expect(answers(page)).toContainText("Hello from Kiko")
  server.tell({ kind: "bot-gone", bot: "bot-2" })
  await page.waitForTimeout(500) // on a phone, nothing on this screen says that the news is here
  go()
  await expect(page.getByRole("heading", { name: "This chat isn’t here" })).toBeVisible()
  await expect(answers(page)).toHaveCount(0)
})

const about = (page: Page) => field(page, "About you")
test("what a person wrote about themselves is there at once, and theirs to change", { tag: "@profile.everywhere" }, async ({ page, open }) => {
  const server = await open("profile", { signedIn: true, path: "/settings/about" })
  await expect(about(page)).toHaveValue("")
  await about(page).fill("- I live in Lyon.\n- I teach maths.")
  await expect(page.getByText("Adds about 9 tokens to every message.")).toBeVisible()
  await button(page, "Save").click()
  await expect(page.getByText("Saved", { exact: true })).toBeVisible()
  server.slowMs = 3000
  await page.reload()
  await expect(about(page)).toHaveValue("- I live in Lyon.\n- I teach maths.", { timeout: 2000 })
})

/** What the server says of each bot, with room for so many tokens. */
const room = (page: Page, room: number, bot: string | null = "bot-1", rate = 1.5, judged = 1.5) => page.route("**/v1/room*", (r) => r.fulfill({ json: { bots: [{ bot, model: { account: "stand-in", model: "stand-in" }, name: "Stand-in", rest: 1000, rate, judged, room }] } }))
test("texts can be as long as they need to be, and say what they add and when they leave a model too little room", { tag: "@bot.texts" }, async ({ page, open }) => {
  await room(page, 10_000)
  const saved: string[] = []
  await page.route("**/v1/profile", (r) => { if (r.request().method() !== "PUT") return r.fallback(); saved.push(r.request().postDataJSON().text); return r.fulfill({ json: { text: saved.at(-1) } }) })
  await open("profile", { signedIn: true, path: "/settings/about" })
  await about(page).fill("x".repeat(4000))
  await expect(page.getByText("Adds about 1,500 tokens to every message, as Stand-in counts them.")).toBeVisible()
  await expect(page.getByText(/With all else that goes along, that is 3\d% of what Stand-in can read\./)).toBeVisible()
  await about(page).fill("x".repeat(12_000))
  await expect(page.getByText(/^That leaves Stand-in little room to work: Fenir starts with about 6,\d+ of the 10,000 tokens/)).toBeVisible()
  await about(page).fill("x".repeat(40_000))
  await expect(page.getByText(/^Stand-in can’t answer like this: .* Nothing is cut off\./)).toBeVisible()
  await button(page, "Save").click() // it is theirs to decide
  await expect.poll(() => saved.map((x) => x.length)).toEqual([40_000])
})

test("whether texts fit is said as the server decides it, and for the model of the chat beside it", { tag: "@bot.texts" }, async ({ page, open: start }) => {
  const asked: string[] = []
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname === "/v1/room" && u.search) asked.push(u.search) })
  await room(page, 10_000, "bot-1", 0.8, 1)
  await start("own-bots", kiko)
  await open(page, /^What it’s for/)
  await field(page, "What it’s for").fill("x".repeat(40_000))
  await expect(page.getByText(/^Stand-in can’t answer like this: /)).toBeVisible() // 11,000 by the server, though the provider would count 8,800
  await expect(page.getByText(/^Adds about 8,0\d+ tokens/)).toBeVisible()
  expect(asked).toContain("?chat=chat-2")
})

test("a new bot says what its texts add for the model that it gets", { tag: "@bot.texts" }, async ({ page, open }) => {
  await room(page, 8000, null)
  await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-1" })
  await (await lists(page)).getByRole("link", { name: "New bot" }).click()
  await field(page, "What it’s for").fill("Plan our meals. ".repeat(1500))
  await expect(page.getByText(/little room to work|can’t answer like this/)).toBeVisible()
})

test("a bot's suggestion changes nothing until the person adds it, as it is or changed first", { tag: ["@profile.everywhere", "@bot.personality"] }, async ({ page, open }) => {
  const at = (after: string) => open("profile", { signedIn: true, after, path: "/chat/chat-2" })
  await at("POST /v1/chats/chat-2/messages")
  const card = page.getByRole("group", { name: "Fenir’s suggestion" })
  await expect(card).toContainText("I drink tea.")
  await card.getByRole("button", { name: "Edit" }).click()
  await card.getByRole("textbox", { name: "The line" }).fill(" ")
  await card.getByRole("button", { name: "Add", exact: true }).click()
  await expect(card.getByRole("alert")).toHaveText("Write the line first.")
  await card.getByRole("textbox", { name: "The line" }).fill("I drink green tea.")
  await card.getByRole("button", { name: "Add", exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(answers(page).last()).toContainText("Added to what your bots know about you.")

  await at("POST /v1/chats/chat-2/messages #2")
  await expect(card).toContainText("would change a line in Fenir’s personality")
  await expect(card.getByRole("deletion")).toContainText("Start with the answer.")
  await expect(card).toContainText("Keep answers to a few sentences.")
  await card.getByRole("button", { name: "Change it" }).click()
  await expect(answers(page).last()).toContainText("Added to Fenir’s personality.")

  await at("POST /v1/chats/chat-2/messages #3")
  await card.getByRole("button", { name: "No", exact: true }).click()
  await expect(answers(page).last()).toContainText("Not added to Fenir’s personality.")

  // The line that this one would replace was taken out meanwhile.
  await at("PUT /v1/profile #3")
  await card.getByRole("button", { name: "Change it" }).click()
  await expect(card.getByRole("alert").first()).toContainText("isn’t there any more")
  await card.getByRole("button", { name: "Add it anyway" }).click()
  await expect(answers(page).last()).toContainText("Added to what your bots know about you.")
})

test("nothing in the profile moves up or down while it slides in, so a press there reaches what it was meant for", { tag: "@bot.make" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  await button(page, "Profile").waitFor()
  await page.evaluate(() => {
    const seen = new Set<number>(), look = () => { const s = document.querySelector(".side .switch"); if (s) seen.add(Math.round(s.getBoundingClientRect().top)); requestAnimationFrame(look) }
    Object.assign(window, { seen })
    look()
  })
  await button(page, "Profile").click()
  await expect(profile(page).getByRole("switch", { name: "Use the web" })).toBeVisible()
  await page.waitForTimeout(600) // it has come to a stand by then
  expect(await page.evaluate(() => [...(window as unknown as { seen: Set<number> }).seen])).toHaveLength(1)
})

test("a bot's tasks get a model of their own, with how much it thinks, and go back to the chat's", { tag: "@models.tasks" }, async ({ page, open: start }) => {
  const server = await start("own-bots", kiko), sent: unknown[] = []
  let refused = false, lost = false
  await page.route("**/v1/bots/bot-2", async (r) => {
    if (r.request().method() !== "PATCH") return r.continue()
    const { taskModel } = r.request().postDataJSON(), { bots } = await (await fetch(`${server.url}/v1/bots`, { headers: await r.request().allHeaders() })).json(), { taskModel: _, ...bot } = bots.find((b: { id: string }) => b.id === "bot-2")
    sent.push(taskModel)
    if (lost) return r.abort()
    await r.fulfill(refused ? { status: 409, json: { error: "That model isn’t there." } } : { json: { bot: { ...bot, ...(taskModel ? { taskModel } : {}), n: 900 + sent.length } } })
  })
  await button(page, "Profile").click()
  const part = profile(page).locator("section").filter({ has: page.getByRole("heading", { name: "Model for tasks" }) }), picker = page.getByRole("dialog", { name: "Model" }), again = button(page, "Use the chat’s model again")
  await expect(again).toHaveCount(0)
  await part.getByRole("button", { name: "Same as the chat, model" }).click()
  await picker.getByRole("button", { name: /^Another stand-in/ }).first().click()
  await picker.getByRole("radio", { name: "Low" }).click()
  await page.keyboard.press("Escape")
  await expect(part.getByRole("button", { name: "Another stand-in, low effort, model" })).toBeVisible()
  await expect.poll(() => sent.at(-1)).toEqual({ account: "stand-in", model: "stand-in-2", effort: "low" })
  refused = true
  await again.click()
  await expect(part.getByRole("alert")).toHaveText("That model isn’t there. It stays as it was.")
  await expect(part.getByRole("button", { name: /^Another stand-in/ })).toBeVisible()
  refused = false
  await again.click()
  await expect(part.getByRole("button", { name: "Same as the chat, model" })).toBeFocused()
  await expect.poll(() => sent.at(-1)).toBeNull()

  // Whether one arrived isn't known, so going back is sent too.
  lost = true
  await part.getByRole("button", { name: "Same as the chat, model" }).click()
  await picker.getByRole("button", { name: /^Another stand-in/ }).first().click()
  await page.keyboard.press("Escape")
  await expect(part.getByText("Not saved yet.")).toBeVisible()
  const before = sent.length
  await again.click()
  lost = false
  await expect.poll(() => sent.slice(before).at(-1)).toBeNull()
  await expect(part.getByText("Not saved yet.")).toHaveCount(0)
})

test("a chat has the color that its bot's face brings, until one picks another", { tag: "@bot.make" }, async ({ page, open }) => {
  await open("own-bots", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" })
  const top = page.locator("header.top"), profile = page.getByRole("complementary", { name: "About this chat" })
  await expect(top).toHaveCSS("background-color", "rgb(195, 230, 127)") // the frog's
  let sent: unknown
  await page.route("**/v1/bots/*", async (r) => {
    sent = r.request().postDataJSON()
    const bot = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: { name: string }) => b.name === "Kiko")
    await r.fulfill({ json: { bot: { ...bot, n: 1e6, face: (sent as { face: object }).face } } })
  })
  if (!await profile.isVisible()) await button(page, "Profile").click()
  await profile.getByRole("button", { name: "Change Kiko’s face" }).click()
  await profile.getByRole("radio", { name: "Rose" }).click()
  await expect(top).toHaveCSS("background-color", "rgb(247, 154, 184)")
  expect(sent).toMatchObject({ face: { shape: "frog", color: "rose" } })
  await expect(top.locator(".face img")).toBeVisible() // still the frog
})

test("a face that was chosen without a connection and is gone since doesn’t take away the one that the bot has", { tag: "@bot.make" }, async ({ page, open }) => {
  await open("own-bots", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" })
  const bot = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: { name: string }) => b.name === "Kiko")
  const edit = (to: string) => page.evaluate(([id, to]) => localStorage.setItem("fenir.edits", JSON.stringify({ person: JSON.parse(localStorage.getItem("fenir.me")!).person, edits: { [`${id} face`]: { was: "", text: to, how: "waits" }, [`${id} name`]: { was: "Kiko", text: "Kiki", how: "waits" } } })), [bot.id, to] as const)
  const sent: object[] = []
  await page.route("**/v1/bots/*", async (r) => { const b = r.request().postDataJSON(); sent.push(b); await r.fulfill({ json: { bot: { ...bot, n: 1e6 + sent.length, ...b } } }) })
  await edit("owl amber")
  await page.reload()
  await expect.poll(() => sent).toContainEqual({ name: "Kiki" })
  expect(sent).toHaveLength(1)
  await edit("teapot")
  await page.reload()
  await expect.poll(() => sent).toContainEqual({ face: { shape: "teapot", color: null } })
})

test("a new bot that was begun with a face that is gone since can still be made", { tag: "@bot.make" }, async ({ page, open }) => {
  await open("own-bots", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" })
  await expect(page.locator("header.top")).toBeVisible()
  await page.evaluate(() => localStorage.setItem("fenir.edits", JSON.stringify({ person: JSON.parse(localStorage.getItem("fenir.me")!).person, edits: { new: { was: "", text: JSON.stringify({ id: "b".repeat(32), name: "Fern", face: { shape: "fox", color: "amber" }, instructions: "", start: "fenir", texts: {}, model: null }), how: "written" } } })))
  await page.reload()
  await expect(page.locator("header.top")).toBeVisible()
  const more = (await lists(page)).getByRole("link", { name: "New bot" })
  await expect(more.locator("svg")).toHaveCSS("width", "16px") // no face, which would fill its place
  await more.click()
  await expect(page.getByLabel("Name")).toHaveValue("Fern")
  await expect(page.getByRole("radiogroup", { name: "Face" }).getByRole("radio", { checked: true })).toHaveCount(1)
})
