// What the web app's tests start from: a browser, and a player for each recording that is asked for.
import { test as base, expect, type Locator, type Page, type Request } from "@playwright/test"
import type { Recording } from "../../../contract/recording.ts"
import { play, recording, type Player } from "./player.ts"

export { expect, recording }
export const test = base.extend<{ open: (recording: string | Recording, o?: Parameters<typeof play>[1] & { path?: string }) => Promise<Player> }>({
  open: async ({ page }, use) => {
    const players: Player[] = [], errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))
    // A browser tells the app of its new size with the next picture, and a test could measure before that.
    const resize = page.setViewportSize.bind(page)
    page.setViewportSize = async (to) => {
      await resize(to)
      await page.waitForFunction(() => { const e = document.documentElement, zoom = Number(e.style.zoom) || 1; return !document.getElementById("app") || (e.hasAttribute("data-phone") === matchMedia(`(max-width: ${760 * zoom}px)`).matches && e.hasAttribute("data-low") === matchMedia(`(max-height: ${560 * zoom}px)`).matches) })
    }
    // The browser says so when the server's rules for a page forbid something the app does.
    page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()) })
    await use(async (recording, o = {}) => {
      const p = await play(recording, o)
      players.push(p)
      await page.goto(p.url + (o.path ?? "/"))
      return p
    })
    const unknown = players.flatMap((p) => p.unknown) // before the routes go, or what they still answer would come here
    await page.unrouteAll({ behavior: "ignoreErrors" }) // what a test answers in its place may still be asking
    for (const p of players) await p.close()
    expect(errors).toEqual([])
    expect(unknown).toEqual([])
  },
})

export const password = "Ana's own password"
export const button = (page: Page | Locator, name: string) => page.getByRole("button", { name, exact: true })
export const problem = (page: Page) => page.getByRole("alert").filter({ visible: true })
/** Writes into a password, whatever it is called on that screen. */
export const secret = (page: Page, label = "Password") => page.getByLabel(label, { exact: true })

/** What Home says of how things stand, to Ana. */
export const atHome = /^(What’s on your mind, Ana\?|Nothing needs you right now\.|.+ needs? you\.)$/
/** Ana, in on this browser. */
export async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Name").fill("Ana")
  await secret(page).fill(password)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: atHome })).toBeVisible()
}
/** The settings are at the side on a computer and at the bottom on a phone. */
export const settings = (page: Page) => page.getByRole("link", { name: /Settings$/ })

/** The next that the server says. What the app did has to arrive first, and until then there is nothing. */
export const says = (server: { next(): boolean }): Promise<void> => expect.poll(() => server.next()).toBe(true)
/** So many messages have reached the server, in the second chat of a recording. */
export const sent = (server: { asked: string[] }, n: number): Promise<void> => expect.poll(() => server.asked.filter((a) => a === "POST /v1/chats/chat-2/messages").length).toBe(n)
/** The app is connected for updates. What is said before that, it finds only by loading. */
export const listens = (server: { asked: string[] }): Promise<void> => expect.poll(() => server.asked).toContain("GET /v1/updates")
/** One of the settings, in their list. */
export const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: new RegExp(`^${name}`) })

/** From any of them. On a phone the list is a page of its own. */
export async function signOut(page: Page): Promise<void> {
  const back = page.getByRole("link", { name: "Back to the settings" })
  await expect(back.or(button(page, "Sign out")).filter({ visible: true }).first()).toBeVisible()
  if (await back.isVisible()) await back.click()
  await button(page, "Sign out").click()
}

/** Where one writes a message. */
export const box = (page: Page) => page.getByLabel("Message", { exact: true })
export async function write(page: Page, text: string): Promise<void> {
  await box(page).fill(text)
  await page.getByRole("button", { name: /^Send(:|$)/ }).click() // while a bot works it also says what it does
}
/** The chat on the screen, and one message in it, by its words. */
export const chat = (page: Page) => page.getByRole("region", { name: "Chat" })
export const answers = (page: Page) => chat(page).getByRole("article")
/** A bot or a session, in the list beside every page. On a phone that is a page of its own. */
export async function lists(page: Page) {
  if (page.viewportSize()!.width > 760) return page.getByRole("navigation", { name: "Main" })
  const back = page.getByRole("link", { name: "Back to the chats" })
  const chats = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Chats" })
  await back.or(chats).first().waitFor() // a page that only just opened has neither yet
  if (await back.isVisible()) await back.click()
  else if (new URL(page.url()).pathname !== "/chats") await chats.click()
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
/** The server takes any file, and never says that it was read. `see`: hears of each request. Gives what it has, which a test can empty. */
export const taken = async (page: Page, see: (q: Request) => void = () => {}): Promise<Map<string, unknown>> => {
  const all = new Map<string, { name: string; size: number; has: number }>()
  await page.route(/\/v1\/files(\/[^/]+(\/bytes.*)?)?$/, async (r) => {
    const q = r.request(), id = /files\/([^/]+)/.exec(q.url())?.[1]
    if (q.method() === "DELETE") return r.fulfill({ json: {} })
    if (q.method() === "GET" && !id) return r.fallback()
    see(q)
    if (q.method() === "POST") { const { id, name, size } = q.postDataJSON(); all.set(id, all.get(id) ?? { name, size, has: 0 }) }
    const at = id ?? q.postDataJSON().id, f = all.get(at)
    if (!f) return r.fulfill({ status: 404, json: { error: "There is nothing here." } })
    if (q.method() === "PUT") f.has = Number(new URL(q.url()).searchParams.get("at")) + q.postDataBuffer()!.length
    await r.fulfill({ json: { file: { id: at, ...f, type: null, created: 1, state: f.has < f.size ? "arriving" : "reading", chats: [] } } })
  })
  return all
}
/** No model can see. */
export const blind = (page: Page): Promise<unknown> => page.route("**/v1/models", async (r) => { const a = await r.fetch(), body = await a.json(); await r.fulfill({ response: a, json: { ...body, models: body.models.map((m: object) => ({ ...m, sees: false })) } }) }).then(() => page.reload())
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

/** What came of a task, in the chat it came from: the link that its title is, of one or of the first. */
export const toTask = (page: Page | Locator, name?: string) => (name ? page.getByRole("link", { name, exact: true }) : page.locator(".came-of").getByRole("link")).first()
/** The limits under a bot's tasks are folded away. */
export const limits = (page: Page) => page.getByRole("button", { name: /^Limits for tasks/ })
