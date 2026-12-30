// What the web app's tests start from: a browser, and a player for each recording that is asked for.
import { test as base, expect, type Page } from "@playwright/test"
import type { Recording } from "../../../contract/recording.ts"
import { play, recording, type Player } from "./player.ts"

export { expect, recording }
export const test = base.extend<{ open: (recording: string | Recording, o?: Parameters<typeof play>[1] & { path?: string }) => Promise<Player> }>({
  open: async ({ page }, use) => {
    const players: Player[] = [], errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    // The browser says so when the server's rules for a page forbid something the app does.
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()) })
    await use(async (recording, o = {}) => {
      const p = await play(recording, o)
      players.push(p)
      await page.goto(p.url + (o.path ?? "/"))
      return p
    })
    for (const p of players) await p.close()
    expect(errors).toEqual([])
    expect(players.flatMap((p) => p.unknown)).toEqual([])
  },
})

export const password = "Ana's own password"
export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
export const problem = (page: Page) => page.getByRole("alert").filter({ visible: true })
/** Writes into a password, whatever it is called on that screen. */
export const secret = (page: Page, label = "Password") => page.getByLabel(label, { exact: true })

/** Ana, in on this browser. */
export async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Name").fill("Ana")
  await secret(page).fill(password)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "What’s on your mind, Ana?" })).toBeVisible()
}
/** The settings are at the side on a computer and at the bottom on a phone. */
export const settings = (page: Page) => page.getByRole("link", { name: /Settings$/ })

/** Where one writes a message. */
export const box = (page: Page) => page.getByLabel("Message", { exact: true })
export async function write(page: Page, text: string): Promise<void> {
  await box(page).fill(text)
  await button(page, "Send").click()
}
/** The chat on the screen, and one message in it, by its words. */
export const chat = (page: Page) => page.getByRole("region", { name: "Chat" })
export const answers = (page: Page) => chat(page).getByRole("article")
/** A bot or a session, in the list beside every page. On a phone that is a page of its own. */
export async function lists(page: Page) {
  if (page.viewportSize()!.width > 760) return page.getByRole("navigation", { name: "Main" })
  const back = page.getByRole("link", { name: "Back to the chats" })
  if (await back.isVisible()) await back.click()
  else if (new URL(page.url()).pathname !== "/chats") await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Chats" }).click()
  return page.getByRole("main")
}
/** Picks from a menu, such as the one for the bot. */
export async function pick(page: Page, menu: RegExp, what: RegExp): Promise<void> {
  await page.getByRole("button", { name: menu }).click()
  await page.getByRole("menuitemradio", { name: what }).click()
}
/** Opens the picker for a model, and gives it and the models in it. */
export async function models(page: Page) {
  await page.getByRole("button", { name: /model$/ }).click()
  const picker = page.getByRole("dialog", { name: "Model" })
  return { picker, model: (name: string | RegExp) => picker.getByRole("listitem").getByRole("button", { name, exact: true }) }
}
export async function pickModel(page: Page, name: RegExp): Promise<void> {
  const { picker, model } = await models(page)
  await model(name).first().click()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
}
/** On the page for people. */
export async function invite(page: Page, name: string, role = "Member"): Promise<void> {
  await button(page, "Invite someone").click()
  await page.getByLabel("Their name").fill(name)
  await page.getByRole("radio", { name: role }).click()
  await button(page, "Make the link").click()
}
/** Chooses the folder of a skill that the recording "skills" knows. */
export async function chooseReport(page: Page): Promise<void> {
  const ask = recording("skills").steps.find((s) => "ask" in s && s.ask.path === "/v1/skills/look") as { ask: { body: { files: { path: string; data: string }[] } } }
  await page.getByLabel("A skill’s folder").evaluate((input: HTMLInputElement, files) => {
    // Files that a script makes don't know which folder they are from, so that is written on them.
    const all = files.map(({ path, data }) => Object.defineProperty(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], path.split("/").at(-1)!), "webkitRelativePath", { value: path }))
    Object.defineProperty(input, "files", { value: all, configurable: true })
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }, ask.ask.body.files)
}
