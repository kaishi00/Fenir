import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../packages/runner/test/helpers.ts"
import { answers, expect, home, house, write, type Page } from "./house.ts"
import { provider } from "./provider.ts"

async function choose(page: Page, model: string): Promise<void> {
  await page.getByRole("button", { name: "Choose a model, model" }).click()
  const picker = page.getByRole("dialog", { name: "Model" })
  await picker.getByRole("listitem").getByRole("button", { name: model, exact: true }).click()
  await expect(page.getByRole("button", { name: new RegExp(`^${model}, .*model$`) })).toBeVisible()
  await page.keyboard.press("Escape")
}

test("on a new server Ana adds her first model, and Fenir answers with it", { tags: ["models.custom"] }, async (t) => {
  const p = await provider({ key: "sk-secret-of-the-home-server" }), h = await house(t)
  t.after(() => p.close())
  const page = await h.browser()
  await page.goto(h.base)
  await page.getByLabel("Set-up code").fill(h.setUpCode())
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Choose a password").fill("Ana's own password")
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByRole("button", { name: /^An address of your own/ }).click()
  await page.getByLabel("Address", { exact: true }).fill(p.address)
  await page.getByLabel("Key, if it needs one").fill("not-the-right-one")
  await page.getByLabel("What to call it").fill("Home server")
  await page.getByRole("button", { name: "Try this address" }).click()
  await expect(page.getByRole("alert").filter({ visible: true })).toContainText("Incorrect API key provided: [key]")
  await page.getByLabel("Key, if it needs one").fill(p.key!)
  await page.getByRole("button", { name: "Try this address" }).click()
  await expect(page.getByRole("heading", { name: "May bots search the web?" })).toBeVisible()
  await page.getByRole("button", { name: "Later" }).click()
  await home(page, "Ana")
  await choose(page, "Small")
  await write(page, "say Good morning, Ana")
  await expect(answers(page)).toContainText("Good morning, Ana")
  assert.deepEqual(p.asked.map((a) => [a.key, a.body.model]), [[p.key, "small"]])
})

test("Ana replaces her key in one browser while Ben's answer is written in another, and his goes on", { tags: ["models.keys", "settings.live"] }, async (t) => {
  const p = await provider({ slowMs: 100 }), h = await house(t, "--provider-at", `openai=${p.providers.openai}`)
  t.after(() => p.close())
  p.models = [{ id: "gpt-5.4" }]
  await h.join(await h.owner("Ana"), "Ben")
  const [ana, ben] = await Promise.all((["Ana", "Ben"] as const).map(async (name) => {
    const page = await h.enter(name, name === "Ben" ? "phone" : "computer")
    await page.getByRole("link", { name: /^Add a model/ }).click()
    await page.getByRole("button", { name: /^OpenAI/ }).click()
    await page.getByLabel("Key", { exact: true }).fill(`sk-secret-of-${name}-0001`)
    await page.getByRole("button", { name: "Try this key" }).click()
    await expect(page.getByText("OpenAI works.")).toBeVisible()
    return page
  })) as [Page, Page]
  await ben.getByRole("link", { name: "Home", exact: true }).click()
  await choose(ben, "GPT-5.4")
  const words = "The tomatoes need water. ".repeat(12).trim()
  await write(ben, `slow ${words}`)
  await expect(answers(ben)).toContainText("The tomatoes")

  await ana.getByRole("button", { name: "Change OpenAI" }).click()
  await ana.getByLabel("New key").fill("sk-secret-of-Ana-0002")
  await ana.getByRole("button", { name: "Try this key" }).click()
  await expect(ana.getByText("The new key works.")).toBeVisible()
  await expect(ana.getByRole("listitem").filter({ hasText: "OpenAI" })).toContainText("ending 0002")
  assert.equal(p.writing, 1)
  await expect(answers(ben)).toContainText(words, { timeout: 20_000 })
  await ana.getByRole("link", { name: "Home", exact: true }).click()
  await choose(ana, "GPT-5.4")
  await write(ana, "say Hello")
  await expect(answers(ana)).toContainText("Hello")
  assert.deepEqual(p.asked.map((a) => a.key), ["sk-secret-of-Ben-0001", "sk-secret-of-Ana-0002"])
})

test("Ana shares her model in one browser, and Ben uses it in another up to the limit she set", { tags: ["models.shared"] }, async (t) => {
  const p = await provider(), h = await house(t), owner = await h.owner("Ana")
  t.after(() => p.close())
  await h.join(owner, "Ben")
  await owner.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", name: "Home server", address: p.address })
  const [ana, ben] = await Promise.all([h.enter("Ana"), h.enter("Ben", "phone")])
  await ana.goto(`${h.base}/settings/models`)
  await ana.getByRole("button", { name: "Change Home server" }).click()
  await ana.getByRole("switch", { name: "Let everyone here use it" }).click()
  await ana.getByRole("button", { name: "Set a limit for Ben" }).click()
  await ana.getByLabel("At most this many tokens").fill("20")
  await ana.getByRole("button", { name: "Save the limit" }).click()
  await expect(ana.getByText("At most 20 tokens in 30 days")).toBeVisible()

  await choose(ben, "Small")
  await write(ben, "say Where is the key to the shed?")
  await expect(answers(ben)).toContainText("Where is the key to the shed?")
  await write(ben, "say And the ladder?")
  await expect(ben.getByRole("alert").filter({ hasText: "the limit that Ana set for you" })).toBeVisible()
  assert.equal(p.asked.length, 1)

  await ana.reload()
  await ana.getByRole("button", { name: "Change Home server" }).click()
  await expect(ana.getByText("28 tokens counted in the last 30 days")).toBeVisible()
  await expect(ana.getByText(/to the shed|the ladder/)).toHaveCount(0)
})

test("Ana allows Claude plans, signs in to hers from her browser, and her bot answers with it", { tags: ["claude.sign-in"], skip: process.platform === "win32" && "the stand-in for Claude Code is started by a shell script" }, async (t) => {
  const at = folder(t), claude = path.join(at, "claude"), server = path.join(import.meta.dirname, "..", "packages", "server")
  fs.writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${path.join(server, "test", "claude-stand-in.ts")}" "${path.join(at, "log")}" "$@"\n`, { mode: 0o755 })
  const h = await house(t, "--claude", claude)
  await h.owner("Ana")
  const page = await h.enter("Ana")
  await page.getByRole("link", { name: /^Add a model/ }).click()
  await page.getByRole("switch", { name: "People here may use their own Claude plan" }).click()
  await page.getByRole("button", { name: /^Claude plan/ }).click()
  await page.getByRole("button", { name: "Start Claude Code’s sign-in" }).click()
  await expect(page.getByRole("link", { name: /claude\.example/ })).toBeVisible()
  await page.getByLabel("Type to Claude Code").fill("half")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByText("including the # in the middle")).toBeVisible()
  await page.getByLabel("Type to Claude Code").fill("good#ana")
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect(page.getByText("You’re signed in to your Claude plan.")).toBeVisible()
  await page.getByRole("link", { name: "Home", exact: true }).click()
  await choose(page, "Sonnet 5.6")
  await write(page, "say Good morning, Ana")
  await expect(answers(page)).toContainText("Good morning, Ana")
})

test("Ana chooses how much her model thinks and pins it, and finds it like that on her phone", { tags: ["models.effort", "models.pins"] }, async (t) => {
  const p = await provider(), h = await house(t, "--provider-at", `openai=${p.providers.openai}`), owner = await h.owner("Ana")
  t.after(() => p.close())
  p.models = ["gpt-5.5", "gpt-6.3-astra"].map((id) => ({ id }))
  await owner.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "key", provider: "openai", key: "sk-secret-of-Ana-0001" })
  const [computer, phone] = await Promise.all((["computer", "phone"] as const).map(async (kind) => {
    const page = await h.browser(kind)
    await page.goto(h.base)
    await page.getByLabel("Name").fill("Ana")
    await page.getByLabel("Password", { exact: true }).fill("Ana's own password")
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, "Ana")
    return page
  })) as [Page, Page], pinned = (page: Page) => page.getByRole("group", { name: "Pinned" }).getByRole("listitem")
  await choose(computer, "GPT-5.5")
  await write(computer, "say Hello")
  await expect(answers(computer)).toContainText("Hello")
  assert.deepEqual([p.asked[0]!.body.reasoning, p.asked[0]!.body.service_tier], [undefined, "default"]) // nobody chose yet

  // On the phone the picker is open while it is changed on the computer.
  await phone.getByRole("button", { name: /model$/ }).click()
  await expect(pinned(phone)).toHaveCount(0)
  await computer.getByRole("button", { name: /model$/ }).click()
  await computer.getByRole("button", { name: "Pin GPT-5.5" }).first().click()
  await expect(pinned(phone)).toHaveText([/^GPT-5\.5/])
  await computer.getByRole("radio", { name: "High", exact: true }).click()
  await computer.getByRole("switch", { name: /^Fast mode/ }).click()
  await expect(pinned(phone)).toHaveText([/High/])
  await computer.keyboard.press("Escape")
  await expect(computer.getByRole("button", { name: "GPT-5.5, high effort, fast mode, model" })).toBeVisible()
  await write(computer, "say Hello again")
  await expect(answers(computer).last()).toContainText("Hello again")
  assert.deepEqual([p.asked[1]!.body.reasoning.effort, p.asked[1]!.body.service_tier], ["high", "priority"])
})

test("Ana picks a cheaper model for her bot's tasks, and only they use it", { tags: ["models.tasks"] }, async (t) => {
  const p = await provider(), h = await house(t), owner = await h.owner("Ana")
  t.after(() => p.close())
  await owner.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", name: "Home server", address: p.address })
  const page = await h.enter("Ana")
  await choose(page, "Large")
  await write(page, "say Good morning")
  await expect(answers(page)).toContainText("Good morning")
  await page.getByRole("button", { name: "Profile", exact: true }).click()
  await page.getByRole("button", { name: "Same as the chat, model" }).click()
  await page.getByRole("dialog", { name: "Model" }).getByRole("listitem").getByRole("button", { name: "Small", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("button", { name: /^Small, .*model$/ })).toBeVisible()
  const bot = async () => (await owner.ok("GET", "/v1/bots")).bots[0]
  await expect.poll(async () => (await bot()).taskModel?.model).toBe("small")
  await owner.ok("POST", "/v1/tasks", { id: randomUUID(), from: (await bot()).chat, goal: "say The shed is tidy" })
  await expect.poll(() => p.asked.map((a) => a.body.model)).toContain("small")
  await write(page, "say Good evening")
  await expect(answers(page).filter({ hasText: "Good evening" })).toHaveCount(1)
  assert.equal(p.asked.at(-1)!.body.model, "large")
})
