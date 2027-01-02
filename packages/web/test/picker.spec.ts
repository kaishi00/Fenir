// Which model answers, how much it thinks, and the ones that are pinned.
import type { Page } from "@playwright/test"
import type { Choice, Effort, Fast, Offered } from "@fenir/protocol"
import { answers, button, expect, models, problem, settings, test, write, signOut } from "./app.ts"

const inChat = { signedIn: true, after: "GET /v1/models", path: "/chat/chat-1" }
/** What it says on the button, and to a screen reader. */
const says = (page: Page, name: string) => expect(page.getByRole("button", { name: /model$/ })).toHaveAccessibleName(name)
const one = (account: string, name: string, o: { from?: string; efforts?: Effort[]; guessed?: boolean; effort?: Effort; fast?: Fast } = {}): Offered => ({
  ref: { account, model: name.toLowerCase().replaceAll(" ", "-") }, name, accountName: o.from ?? "OpenRouter", from: null, context: null, efforts: o.efforts ?? [], guessed: o.guessed ?? false, effort: o.effort ?? null, fast: o.fast ?? null, tools: true, sees: null,
})
/** These instead of the recording's. Gives what the app sent to the pins. */
async function have(page: Page, all: Offered[], pins: unknown[] = []) {
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [], loading: [], pins, models: all } }))
}
/** What Fenir, the bot, answers with. */
const uses = (page: Page, model: Choice) => page.route("**/v1/bots", async (r) => { const answer = await r.fetch(), { bots } = await answer.json(); await r.fulfill({ response: answer, json: { bots: bots.map((b: object) => ({ ...b, model })) } }) })
/** As many as OpenRouter has, from ten makers. */
const hundreds = Array.from({ length: 400 }, (_, i) => one("router", i === 333 ? "Zed: Stand-in" : `Maker ${i % 10}: Model ${i}`))

test("a model thinks as much as one chooses, and answers faster, if it can", { tag: "@models.effort" }, async ({ page, open }) => {
  await open("effort", inChat)
  const { picker, model } = await models(page), effort = picker.getByRole("radiogroup", { name: "Effort" }), fast = picker.getByRole("switch", { name: /^Fast mode/ })
  await picker.getByRole("button", { name: /^OpenAI/ }).click()
  await model("GPT-5.5").click()
  // Only what this model has. It hasn't said what it does by itself.
  await expect(effort.getByRole("radio")).toHaveText(["Off", "Low", "Medium", "High", "Extra"])
  await expect(effort.getByRole("radio", { checked: true })).toHaveCount(0)
  await expect(picker.getByText("Left to the model")).toBeVisible()
  await expect(fast).toContainText("About 2.5 times the price")
  await says(page, "GPT-5.5, model")
  await button(page, "Pin GPT-5.5").first().click()
  await model("GPT-6.3 Astra").locator("..").getByRole("button", { name: /^Pin/ }).click()
  await effort.getByRole("radio", { name: "High", exact: true }).click()
  await expect(effort.getByRole("radio", { name: "High", exact: true })).toBeChecked()
  await says(page, "GPT-5.5, high effort, model")
  await fast.click()
  await expect(fast).toBeChecked()
  await says(page, "GPT-5.5, high effort, fast mode, model")
  await page.keyboard.press("Escape")
  await write(page, "say Good morning")
  await expect(answers(page).last()).toContainText("Good morning")
  // From now on a choice is for this chat only, and another model does what it does by itself.
  const again = await models(page)
  await again.model(/^GPT-6\.3 Astra/).first().click()
  await expect(again.picker.getByText("OpenAI, only for this chat")).toBeVisible()
  await expect(effort.getByRole("radio")).toHaveText(["Low", "Medium", "High", "Extra", "Max"])
  await expect(effort.getByRole("radio", { checked: true })).toHaveCount(0)
  await expect(fast).not.toBeChecked()
})

test("every effort is offered where nobody says which a model has, and none only where that is known", { tag: "@models.effort" }, async ({ page, open }) => {
  await have(page, [one("home", "Guess", { from: "Home server", efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"], guessed: true }), one("home", "Plain", { from: "Home server" })])
  await open("effort", inChat)
  const { picker, model } = await models(page), effort = picker.getByRole("radiogroup", { name: "Effort" })
  // What was pressed shows at once, whatever becomes of it.
  for (const at of ["bots/bot-1", "chats/chat-1"]) await page.route(`**/v1/${at}`, (r) => (r.request().method() === "PATCH" ? new Promise(() => {}) : r.fallback()))
  await model("Plain").click()
  await expect(picker.getByText("Plain has no effort setting.")).toBeVisible()
  await model("Guess").click()
  await expect(effort.getByRole("radio")).toHaveText(["Off", "Min", "Low", "Medium", "High", "Extra", "Max"])
  await expect(effort.getByRole("radio", { checked: true })).toHaveCount(0)
  await expect(effort).toHaveAccessibleDescription("Fenir can’t tell which of these it has. If one doesn’t work, choose another.")
  await effort.getByRole("radio", { name: "Extra high" }).click()
  await expect(effort.getByRole("radio", { checked: true })).toHaveAccessibleName("Extra high")
  await expect(page.getByRole("button", { name: /^Guess, extra high effort/ })).toBeVisible()
})

test("pinned models come first, each with what was used last, also after a reload", { tag: "@models.pins" }, async ({ page, open }) => {
  await open("effort", { ...inChat, after: "PATCH /v1/bots/bot-1 #3" })
  const pinned = page.getByRole("group", { name: "Pinned" }).getByRole("listitem")
  let { model } = await models(page)
  await expect(pinned).toHaveText([/^GPT-5\.5Fenir’s default, OpenAIHigh/, /^GPT-6\.3 AstraOpenAI/])
  await model(/^GPT-6\.3 Astra/).first().click()
  await says(page, "GPT-6.3 Astra, model")
  await button(page, "Pin GPT-6.3 Astra").last().click()
  await expect(pinned).toHaveText([/^GPT-5\.5/])
  await expect(button(page, "Pin GPT-6.3 Astra").first()).toHaveAttribute("aria-pressed", "false")
  await page.reload()
  ;({ model } = await models(page))
  await expect(pinned).toHaveText([/^GPT-5\.5/])
  // Choosing it brings back what it was used with.
  await page.route("**/v1/chats/chat-1", async (r) => (r.request().method() === "PATCH" ? r.fulfill({ status: 409, json: { error: JSON.stringify(r.request().postDataJSON()) } }) : r.fallback()))
  await model(/^GPT-5\.5/).first().click()
  await expect(problem(page)).toContainText('{"model":null}') // the same as its bot's, so the chat follows it again
})

test("the first models can come while the picker is open, and then they are there to press", { tag: "@models.effort" }, async ({ page, open, isMobile }) => {
  let there = false
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [], pins: [], loading: there ? [] : ["plan"], models: there ? [one("plan", "Sonnet", { from: "Claude plan" }), one("plan", "Haiku", { from: "Claude plan" })] : [] } }))
  const server = await open("effort", inChat), { picker, model } = await models(page)
  await expect(picker.getByText("The models are on their way")).toBeVisible()
  there = true
  server.tell({ kind: "changed", what: "models" })
  await expect(model("Sonnet")).toBeVisible()
  if (!isMobile) await expect(page.getByLabel("Find a model")).toBeFocused()
  // It stays as one leaves it.
  await picker.getByRole("button", { name: /^Claude plan/ }).click()
  await expect(model("Sonnet")).toBeHidden()
  server.tell({ kind: "changed", what: "models" })
  await expect(model("Sonnet")).toBeHidden()
})

test("while the first models are loading, nobody is told to choose one", async ({ page, open }) => {
  let there = false
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [], pins: [], loading: there ? [] : ["plan"], models: there ? [one("plan", "Sonnet", { from: "Claude plan" })] : [] } }))
  const server = await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/new" })
  await expect(button(page, "Models are loading, model")).toBeVisible()
  there = true
  server.tell({ kind: "changed", what: "models" })
  await expect(button(page, "Choose a model, model")).toBeVisible()
})

test("without a model, the picker says how to get one", async ({ page, open }) => {
  await have(page, [])
  const server = await open("effort", inChat), picker = page.getByRole("dialog", { name: "Model" })
  await button(page, "No model yet, model").click()
  await expect(picker).toHaveText("Fenir can’t answer before it has a model.Add a model")
  // One that can't be reached isn't missing.
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [{ account: "account-1", why: "It doesn't answer." }], loading: [], pins: [], models: [] } }))
  server.tell({ kind: "changed", what: "models" })
  await expect(picker).toHaveText("None of the models can be used right now.It doesn't answer.Go to Settings")
  await picker.getByRole("link").click()
  await expect(page.getByRole("heading", { name: "Model accounts" }).first()).toBeVisible()
  expect(new URL(page.url()).pathname).toBe("/settings/models")
})

test("a pin from another device is there at once, and one that can't be saved goes back", { tag: "@models.pins" }, async ({ page, open }) => {
  const server = await open("effort", { ...inChat, after: "PATCH /v1/bots/bot-1" }), pinned = page.getByRole("group", { name: "Pinned" }).getByRole("listitem")
  const { picker } = await models(page)
  await expect(pinned).toHaveCount(0)
  server.tell({ kind: "pins", pins: [{ account: "stand-in", model: "stand-in-2", effort: "max" }] })
  await expect(pinned).toHaveText([/^Another stand-inStand-in.*Max/])
  let refuse = () => {}
  await page.route("**/v1/models/pins", async (r) => { await new Promise<void>((go) => { refuse = go }); await r.fulfill({ status: 500, json: { error: "The disk is full." } }) })
  await button(page, "Pin GPT-5.5").first().click()
  await expect(pinned).toHaveCount(2)
  refuse()
  await expect(problem(page)).toHaveText("The disk is full. The pin stays as it was.")
  await expect(picker.getByRole("button", { name: "Pin GPT-5.5" }).first()).toHaveAttribute("aria-pressed", "false")
})

test("what the server says while a pin is on its way counts, and a refused one leaves that as it is", { tag: "@models.pins" }, async ({ page, open }) => {
  const server = await open("effort", { ...inChat, after: "PATCH /v1/bots/bot-1 #3" }), pinned = page.getByRole("group", { name: "Pinned" }).getByRole("listitem"), waiting: (() => void)[] = []
  const { picker } = await models(page)
  await expect(pinned).toHaveText([/^GPT-5\.5.*High/, /^GPT-6\.3 Astra/])
  await page.route("**/v1/models/pins", async (r) => { await new Promise<void>((go) => waiting.push(go)); await r.fulfill({ status: 500, json: { error: "The disk is full." } }) })
  await pinned.last().hover()
  await pinned.last().getByRole("button", { name: "Pin GPT-6.3 Astra" }).click()
  await expect(pinned).toHaveText([/^GPT-5\.5/])
  const mine = { account: "account-1", model: "gpt-5.5" }, astra = { account: "account-1", model: "gpt-6.3-astra", effort: "low" as const }, another = { account: "stand-in", model: "stand-in-2" }
  server.tell({ kind: "pins", pins: [mine, astra] })
  server.tell({ kind: "pins", pins: [mine, astra, another] })
  await expect(pinned).toHaveText([/^GPT-5\.5/, /^Another stand-in/])
  // A list that was asked for before that is older, however late it comes.
  let old: (() => void) | undefined
  await page.route("**/v1/models", async (r) => { const answer = await r.fetch(); await new Promise<void>((go) => { old = go }); await r.fulfill({ response: answer, json: { ...await answer.json(), pins: [] } }) }, { times: 1 })
  const came = page.waitForResponse("**/v1/models")
  server.tell({ kind: "changed", what: "models" })
  await expect.poll(() => !!old).toBe(true)
  server.tell({ kind: "pins", pins: [astra, another] })
  await expect(pinned).toHaveText([/^Another stand-in/])
  old!()
  await came
  await expect(pinned).toHaveText([/^Another stand-in/])
  await page.route("**/v1/models", () => {}) // it asks again, and what it has by then is right
  waiting[0]!()
  await expect(problem(page)).toHaveText("The disk is full. The pin stays as it was.")
  await expect(pinned).toHaveText([/^GPT-6\.3 Astra.*Low/, /^Another stand-in/])
  await expect(picker).toBeVisible()
})

test("a pin that still waits when one signs out is never sent", { tag: "@account.end-session" }, async ({ page, open }) => {
  await open("effort", { ...inChat, path: "/" })
  const asked: unknown[] = [], waiting: (() => void)[] = []
  await page.route("**/v1/models/pins", async (r) => { asked.push(r.request().postDataJSON()); await new Promise<void>((go) => waiting.push(go)); await r.fulfill({ json: { pins: [] } }) })
  await page.route("**/v1/sign-in", (r) => r.fulfill({ json: {} }))
  const { picker } = await models(page)
  await picker.getByRole("button", { name: /^OpenAI/ }).click()
  for (const name of ["Pin GPT-5.5", "Pin GPT-6.3 Astra"]) await picker.getByRole("button", { name }).last().click()
  await expect.poll(() => asked.length).toBe(1)
  await page.keyboard.press("Escape")
  await settings(page).click()
  await signOut(page)
  await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  waiting[0]!()
  await page.waitForTimeout(300)
  expect(asked).toHaveLength(1)
})

test("a choice for one chat stays there, also while the bot's first one is being saved", { tag: "@models.effort" }, async ({ page, open }) => {
  await open("effort", inChat)
  const asked: [string, unknown][] = [], waiting: (() => void)[] = []
  await page.route(/\/v1\/(bots|chats)\/[^/]+$/, async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback()
    asked.push([new URL(r.request().url()).pathname, r.request().postDataJSON()])
    await new Promise<void>((go) => waiting.push(go))
    await r.fulfill({ status: 409, json: { error: "Not now." } })
  })
  const first = await models(page)
  await first.picker.getByRole("button", { name: /^OpenAI/ }).click()
  await first.model("GPT-5.5").click()
  await first.picker.getByRole("radio", { name: "Low", exact: true }).click()
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: /saving$/ }).click()
  const { picker, model } = first
  await model("GPT-6.3 Astra").click()
  await expect(picker.getByText("OpenAI, only for this chat")).toBeVisible()
  await expect(button(page, "GPT-6.3 Astra, saving")).toBeVisible()
  for (let i = 0; i < 3; i++) { await expect.poll(() => waiting.length).toBe(i + 1); waiting[i]!() }
  await expect(problem(page)).toContainText("Not now.")
  expect(asked).toEqual([
    ["/v1/bots/bot-1", { model: { account: "account-1", model: "gpt-5.5" } }],
    ["/v1/bots/bot-1", { model: { account: "account-1", model: "gpt-5.5", effort: "low" } }],
    ["/v1/chats/chat-1", { model: { account: "account-1", model: "gpt-6.3-astra" } }],
  ])
})

test("fast mode leaves the effort alone, and Tab gets to one that has no default here", { tag: "@models.effort" }, async ({ page, open }) => {
  const asked: unknown[] = []
  await have(page, [one("a", "Sol", { efforts: ["low", "medium"], effort: "medium", fast: { costs: "plan" } }), one("a", "Luna", { efforts: ["low", "high"], effort: "off" })])
  await uses(page, { account: "a", model: "sol", effort: "medium" })
  await page.route("**/v1/chats/chat-1", async (r) => { if (r.request().method() !== "PATCH") return r.fallback(); asked.push(r.request().postDataJSON()); await r.fulfill({ status: 409, json: { error: "Not now." } }) })
  await open("effort", inChat)
  const { picker, model } = await models(page)
  await picker.getByRole("switch", { name: /^Fast mode/ }).click()
  await expect(problem(page)).toContainText("Not now.")
  expect(asked).toEqual([{ model: { account: "a", model: "sol", effort: "medium", fast: true } }])
  await page.unroute("**/v1/chats/chat-1")
  await page.route("**/v1/chats/chat-1", (r) => (r.request().method() === "PATCH" ? new Promise(() => {}) : r.fallback()))
  await model("Luna").click()
  await expect(picker.getByRole("radio", { checked: true })).toHaveCount(0)
  await expect(picker.getByRole("radio", { name: "Low" })).toHaveAttribute("tabindex", "0")
})

test("with hundreds of models, one finds the right one by its provider and maker, or by typing", async ({ page, open }) => {
  await have(page, [...hundreds, one("plan", "GPT-6.2 Sol", { from: "ChatGPT plan" })])
  await open("first-chat", { signedIn: true, after: "GET /v1/chats" })
  const { picker, model } = await models(page), drop = (name: string) => picker.getByRole("button", { name: new RegExp(`^${name}`), expanded: true })
  await expect(drop("OpenRouter")).toHaveAccessibleName("OpenRouter 400")
  await picker.getByRole("button", { name: /^Maker 3/ }).click()
  await expect(drop("Maker 3")).toBeVisible()
  await expect(model("Model 13").first()).toBeVisible()
  await expect(model(/^Model/)).toHaveCount(39)
  await picker.getByRole("button", { name: /^ChatGPT plan/ }).click()
  await expect(model("GPT-6.2 Sol")).toBeVisible()
  await expect(model(/^Model/)).toHaveCount(0)

  const find = page.getByRole("textbox", { name: "Find a model" })
  await expect(find).toHaveAttribute("placeholder", "Find any of 401 models")
  await find.fill("nothing like it")
  await expect(picker.getByRole("status")).toHaveText("No model is called that.")
  await find.fill("model")
  await expect(picker.getByRole("status")).toHaveText("399 models")
  await expect(model(/^Model/)).toHaveCount(50)
  await expect(page.getByText("And 349 more. Type more to find them.")).toBeVisible()
  await find.fill("router stand")
  await expect(model(/^Stand-in/)).toHaveCount(1)
})

test("the picker works by keyboard alone", async ({ page, open }) => {
  await have(page, [...hundreds, one("plan", "GPT-6.2 Sol", { from: "ChatGPT plan", efforts: ["low", "medium", "high"], effort: "medium" })])
  const server = await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/new" }), from = page.getByRole("button", { name: /model$/ }), find = page.getByRole("textbox", { name: "Find a model" })
  await from.click()
  await page.keyboard.press("Escape")
  await expect(from).toBeFocused()
  await expect(find).toHaveCount(0)
  await page.keyboard.press("Enter")
  await find.focus() // on a phone it isn't there by itself, or the screen's keyboard would cover the picker
  // Enter that only ends a word in a Japanese or Chinese keyboard chooses nothing.
  await find.fill("sol")
  await find.evaluate((e) => e.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })))
  await says(page, "Choose a model, model")
  await find.fill("model 39")
  await page.keyboard.press("ArrowUp")
  await expect(page.getByRole("button", { name: "Model 339 Maker 9, OpenRouter" })).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("button", { name: "Pin Model 339" })).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Escape")
  await expect(find).toHaveValue("")
  await expect(find).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(from).toBeFocused()
  expect(server.asked.filter((a) => a.startsWith("PATCH"))).toEqual([])

  // The arrows leave out what is closing.
  await from.press("Enter")
  const plan = page.getByRole("button", { name: /^ChatGPT plan/ })
  await plan.press("Enter")
  await expect(page.getByRole("button", { name: "GPT-6.2 Sol", exact: true })).toBeVisible()
  await page.evaluate(() => { const all = Element.prototype.animate; Element.prototype.animate = function (frames, o) { return all.call(this, frames, { ...(o as object), duration: 60_000 }) } })
  await plan.press("Enter")
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("ArrowDown")
  await expect(plan).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("button", { name: /^OpenRouter/ })).toBeFocused()
  // Back past the button it came from, it closes.
  await find.focus()
  await page.keyboard.press("Shift+Tab")
  await expect(from).toBeFocused()
  await expect(find).toHaveCount(1)
  await page.keyboard.press("Shift+Tab")
  await expect(page.getByRole("dialog", { name: "Model" })).toHaveCount(0)
})

test("the picker stays open when the bots come after it", async ({ page, open }) => {
  let come = () => {}
  const held = new Promise<void>((go) => { come = go })
  await page.route("**/v1/bots", async (r) => { await held; await r.fallback() })
  await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/new" })
  await page.getByRole("button", { name: "Models are loading, model" }).click()
  const picker = page.getByRole("dialog", { name: "Model" })
  await expect(picker).toHaveText("Loading the models")
  come()
  await expect(picker.getByRole("textbox", { name: "Find a model" })).toBeVisible()
})

test("a picker closes when its bot is deleted on another device, so that nothing is chosen for the next one", async ({ page, open }) => {
  const server = await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-2 #5" }), picker = page.getByRole("dialog", { name: "Model" })
  await page.getByRole("button", { name: /model$/ }).click()
  await expect(picker).toBeVisible()
  server.tell({ kind: "bot-gone", bot: "bot-1" })
  await expect(picker).toHaveCount(0)
  await expect(page.getByPlaceholder("Message Kiki")).toBeVisible()
})

test("the keyboard stays in the picker when another device takes a pin away", { tag: "@models.pins" }, async ({ page, open, isMobile }) => {
  const server = await open("effort", { ...inChat, after: "PATCH /v1/bots/bot-1 #3" }), { picker, model } = await models(page)
  await model(/^GPT-6\.3 Astra/).first().focus()
  server.tell({ kind: "pins", pins: [] })
  await expect(isMobile ? picker : page.getByLabel("Find a model")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
})

test("a bot's own model is picked beside its chat, all in sight", async ({ page, open }) => {
  await have(page, Array.from({ length: 40 }, (_, i) => one("a", `Model ${i}`)))
  await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/chat/chat-1" })
  await page.getByRole("button", { name: /^(About|Profile)/ }).first().click()
  const from = page.locator(".all-models").getByRole("button").first()
  await from.click()
  await expect(page.getByLabel("Find a model")).toBeInViewport({ ratio: 1 })
  await expect.poll(async () => {
    const m = (await page.locator(".all-models .menu").boundingBox())!, b = (await from.boundingBox())!
    return Math.min(Math.abs(m.y + m.height - b.y), Math.abs(m.y - b.y - b.height))
  }).toBeLessThan(16)
})

test("a window that is low or narrow, or large text, never cuts the picker off", async ({ page, open, isMobile }) => {
  test.skip(isMobile, "there it is as wide as the screen")
  await have(page, Array.from({ length: 40 }, (_, i) => one("a", `Model ${i}`, { efforts: ["low", "medium", "high"], effort: "medium", fast: { costs: "plan" } })))
  await uses(page, { account: "a", model: "model-1" })
  await page.setViewportSize({ width: 960, height: 620 })
  await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/chat/chat-1" })
  await page.getByRole("button", { name: /^(About|Profile)/ }).first().click()
  const picker = page.getByRole("dialog", { name: "Model" }), find = page.getByRole("textbox", { name: "Find a model" })
  /** Whether all of the picker, or of what is in it, can be seen where it is. */
  const cut = () => picker.evaluate((p) => { const r = p.getBoundingClientRect(); return [[r.left + 2, r.top + 20], [r.right - 2, r.top + 20], [r.left + 20, r.bottom - 2]].filter(([x, y]) => !p.contains(document.elementFromPoint(x!, y!))) })
  for (const from of [page.locator(".composer"), page.locator(".all-models").first()]) {
    await from.getByRole("button", { name: /model$/ }).click()
    await expect(find).toBeInViewport({ ratio: 1 })
    await expect.poll(cut).toEqual([])
    await page.keyboard.press("Escape")
  }
  // What holds it gets narrower while it is open, as when a panel opens beside it.
  await page.setViewportSize({ width: 1280, height: 620 })
  await page.locator(".composer").getByRole("button", { name: /model$/ }).click()
  await expect(find).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 960, height: 620 })
  await expect.poll(cut).toEqual([])
  await page.keyboard.press("Escape")
  await page.setViewportSize({ width: 1280, height: 640 })
  await page.evaluate(() => { const s = new CSSStyleSheet(); s.replaceSync("html { font-size: 200% !important }"); document.adoptedStyleSheets.push(s) }) // the app sets its own again when it hears of the new window
  await page.locator(".composer").getByRole("button", { name: /model$/ }).click()
  const model = picker.getByRole("button", { name: "Model 2", exact: true })
  await expect.poll(async () => (await picker.locator(".models-in").boundingBox())!.height).toBeGreaterThan(200)
  await model.scrollIntoViewIfNeeded()
  await expect(model).toBeInViewport({ ratio: 1 })
})
