import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../packages/runner/test/helpers.ts"
import { expect, home, house, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const write = async (page: Page, text: string) => { await page.getByLabel("Message", { exact: true }).fill(text); await page.getByRole("button", { name: "Send", exact: true }).click() }
const answers = (page: Page) => page.getByRole("region", { name: "Chat" }).getByRole("article")
async function choose(page: Page, model: string): Promise<void> {
  await page.getByRole("button", { name: "Choose a model, model" }).click()
  await page.getByRole("menuitemradio", { name: new RegExp(`^${model}`) }).click()
  await expect(page.getByRole("button", { name: `${model}, model` })).toBeVisible()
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
    const page = await h.browser(name === "Ben" ? "phone" : "computer")
    await page.goto(h.base)
    await page.getByLabel("Name").fill(name)
    await page.getByLabel("Password", { exact: true }).fill(`${name}'s own password`)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, name)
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
  const [ana, ben] = await Promise.all((["Ana", "Ben"] as const).map(async (name) => {
    const page = await h.browser(name === "Ben" ? "phone" : "computer")
    await page.goto(h.base)
    await page.getByLabel("Name").fill(name)
    await page.getByLabel("Password", { exact: true }).fill(`${name}'s own password`)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, name)
    return page
  })) as [Page, Page]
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

test("Ana allows Claude plans, signs in to hers on Fenir's computer, and her bot answers with it", { tags: ["claude.sign-in"], skip: process.platform === "win32" && "the stand-in for Claude Code is started by a shell script" }, async (t) => {
  const at = folder(t), claude = path.join(at, "claude"), server = path.join(import.meta.dirname, "..", "packages", "server")
  fs.writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${path.join(server, "test", "claude-stand-in.ts")}" "${path.join(at, "log")}" "$@"\n`, { mode: 0o755 })
  const h = await house(t, "--claude", claude)
  await h.owner("Ana")
  const page = await h.browser()
  await page.goto(h.base)
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Password", { exact: true }).fill("Ana's own password")
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await home(page, "Ana")
  await page.getByRole("link", { name: /^Add a model/ }).click()
  await page.getByRole("switch", { name: "People here may use their own Claude plan" }).click()
  await page.getByRole("button", { name: /^Claude plan/ }).click()
  const command = (await page.getByLabel("What to run").textContent())!.split(" ")
  assert.deepEqual(command.slice(0, 3), ["pnpm", "fenir-server", "claude-sign-in"])
  await page.getByRole("button", { name: "I’ve signed in" }).click()
  await expect(page.getByText("isn’t signed in for you yet")).toBeVisible()
  const run = spawnSync(process.execPath, [path.join(server, "src", "main.ts"), ...command.slice(2), "--dir", h.dir, "--claude", claude], { encoding: "utf8" })
  assert.equal(run.status, 0, run.stdout + run.stderr)
  await page.getByRole("button", { name: "I’ve signed in" }).click()
  await expect(page.getByText("You’re signed in to your Claude plan.")).toBeVisible()
  await page.getByRole("link", { name: "Home", exact: true }).click()
  await choose(page, "Sonnet")
  await write(page, "say Good morning, Ana")
  await expect(answers(page)).toContainText("Good morning, Ana")
})
