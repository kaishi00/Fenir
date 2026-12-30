// Which model answers, how much it thinks, and the ones that are pinned.
import type { Page } from "@playwright/test"
import type { Effort, Fast, Offered } from "@fenir/protocol"
import { answers, button, expect, models, problem, test, write } from "./app.ts"

const inChat = { signedIn: true, after: "GET /v1/models", path: "/chat/chat-1" }
/** What it says on the button, and to a screen reader. */
const says = (page: Page, name: string) => expect(page.getByRole("button", { name: /model$/ })).toHaveAccessibleName(name)
const one = (account: string, name: string, o: { from?: string; efforts?: Effort[]; effort?: Effort; fast?: Fast } = {}): Offered => ({
  ref: { account, model: name.toLowerCase().replaceAll(" ", "-") }, name, accountName: o.from ?? "OpenRouter", from: null, context: null, efforts: o.efforts ?? [], effort: o.effort ?? null, fast: o.fast ?? null,
})
/** These instead of the recording's. Gives what the app sent to the pins. */
async function have(page: Page, all: Offered[], pins: unknown[] = []) {
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [], loading: [], pins, models: all } }))
}
/** As many as OpenRouter has, from ten makers. */
const hundreds = Array.from({ length: 400 }, (_, i) => one("router", i === 333 ? "Zed: Stand-in" : `Maker ${i % 10}: Model ${i}`))

test("a model thinks as much as one chooses, and answers faster, if it can", { tag: "@models.effort" }, async ({ page, open }) => {
  await open("effort", inChat)
  const { picker, model } = await models(page), effort = picker.getByRole("radiogroup", { name: "Effort" }), fast = picker.getByRole("switch", { name: /^Fast mode/ })
  await picker.getByRole("button", { name: /^OpenAI/ }).click()
  await model("GPT-5.5").click()
  // Only what this model has. It hasn't said what it does by itself.
  await expect(effort.getByRole("radio")).toHaveText(["Off", "Low", "Medium", "High", "Extra high"])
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
  await expect(effort.getByRole("radio")).toHaveText(["Low", "Medium", "High", "Extra high", "Max"])
  await expect(effort.getByRole("radio", { checked: true })).toHaveCount(0)
  await expect(fast).not.toBeChecked()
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

test("the first models can come while the picker is open, and then they are there to press", { tag: "@models.effort" }, async ({ page, open }) => {
  let there = false
  await page.route("**/v1/models", (r) => r.fulfill({ json: { problems: [], pins: [], loading: there ? [] : ["plan"], models: there ? [one("plan", "Sonnet", { from: "Claude plan" }), one("plan", "Haiku", { from: "Claude plan" })] : [] } }))
  const server = await open("effort", inChat), { picker, model } = await models(page)
  await expect(picker.getByText("The models are on their way")).toBeVisible()
  there = true
  server.tell({ kind: "changed", what: "models" })
  await expect(model("Sonnet")).toBeVisible()
  // It stays as one leaves it.
  await picker.getByRole("button", { name: /^Claude plan/ }).click()
  await expect(model("Sonnet")).toBeHidden()
  server.tell({ kind: "changed", what: "models" })
  await expect(model("Sonnet")).toBeHidden()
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

  const find = page.getByLabel("Find a model")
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
  const server = await open("first-chat", { signedIn: true, after: "GET /v1/chats", path: "/new" }), from = page.getByRole("button", { name: /model$/ }), find = page.getByLabel("Find a model")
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
