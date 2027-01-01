// Speaking a message, and what is said in recordings. The browser's own test microphone beeps, and the test says what was heard.
import type { Page } from "@playwright/test"
import type { AddedFile, HearingState, KeptFile } from "@fenir/protocol"
import { clip } from "../../../e2e/clips.ts"
import { box, button, chat, expect, problem, test } from "./app.ts"
import type { Player } from "./player.ts"
import * as recordings from "./recordings.ts"

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] }, permissions: ["microphone"] })
const inChat = { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" }
const known: HearingState = { on: true, sounds: true, languages: ["yue", "zh-Hans", "en", "es", "de"], mine: ["en", "yue"], keeps: 1000 }
const added = (page: Page) => page.getByRole("list", { name: "Files that go with it" })

/** For a second. */
async function speak(page: Page): Promise<void> {
  await button(page, "Speak a message").click()
  await expect(page.getByRole("group", { name: "Voice message" })).toContainText("0:01")
}
/** A server that takes files and messages, and hears what the test says. */
async function hears(page: Page, server: Player, h: HearingState = known) {
  const files = new Map<string, KeptFile>(), sent: { id: string; text: string; files?: string[] }[] = [], asked: unknown[] = []
  let now = h
  await page.route("**/v1/hearing", async (r) => { if (r.request().method() === "PUT") { const b = r.request().postDataJSON(); asked.push(b); now = { ...now, ...b } } await r.fulfill({ json: now }) })
  await page.route(/\/v1\/files(\/[0-9a-f-]{36}(\/bytes\?at=\d+|\/heard)?)?$/, async (r) => {
    const q = r.request(), id = /files\/([^/]+)/.exec(q.url())?.[1]
    if (q.method() === "DELETE") { files.delete(id!); return r.fulfill({ json: {} }) }
    if (q.method() === "POST") { const b = q.postDataJSON(); files.set(b.id, { id: b.id, name: b.name, size: b.size, type: null, has: 0, created: 1, state: "arriving", chats: [], bots: [], ...(b.voice ? { voice: true } : {}) }) }
    const f = files.get(id ?? q.postDataJSON()?.id)
    if (!f) return r.fulfill({ status: 404, json: { error: "not found" } })
    if (q.url().includes("/bytes")) { f.has += q.postDataBuffer()!.length; if (f.has === f.size) Object.assign(f, { state: "ready", type: "audio/webm", heard: { state: "waits" } }) }
    await r.fulfill({ json: { file: f } })
  })
  await page.route(/\/v1\/files\/[0-9a-f-]{36}\/content$/, (r) => r.fulfill({ contentType: "audio/webm", body: clip("voice.webm") }))
  await page.route("**/v1/chats/chat-2/messages", (r) => { if (r.request().method() !== "POST") return r.fallback(); const b = r.request().postDataJSON(); sent.push(b); return r.fulfill({ json: { message: { id: b.id, chat: "chat-2", n: 50 + sent.length, created: 1767704620000, text: b.text, from: "person", ...(b.files ? { files: b.files.map((id: string) => { const { has: _, created: __, chats: ___, ...f } = files.get(id)!; return f }) } : {}) } } }) })
  return { files, sent, asked, one: () => [...files.values()].at(-1)!, tell: (o: Partial<KeptFile>) => { Object.assign([...files.values()].at(-1)!, o); server.tell({ kind: "changed", what: "files" }) } }
}

test("what one speaks is sent with one press, and its words appear with it", { tag: "@chat.voice" }, async ({ page, open }) => {
  const server = await open("files", inChat), h = await hears(page, server)
  await button(page, "Speak a message").click()
  const speaking = page.getByRole("group", { name: "Voice message" })
  await expect(speaking).toContainText("0:01")
  await expect(speaking.getByRole("button", { name: "Send voice message" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(speaking).toHaveCount(0)
  await expect.poll(() => h.sent.length).toBe(1)
  const f = h.one()
  expect([h.sent[0]!.text, h.sent[0]!.files, f.voice, f.name.replace(/\.\w+$/, "")]).toEqual(["", [f.id], true, "Voice message"])
  expect(f.size).toBeGreaterThan(500)
  await expect.poll(() => f.state).toBe("ready")
  const comes = (n: number, text: string, heard: KeptFile["heard"] & {}) => server.tell({ kind: "message", message: { id: h.sent[0]!.id, chat: "chat-2", n, created: 1767704620000, text, from: "person", files: [{ id: f.id, name: f.name, type: "audio/webm", size: f.size, state: "ready", voice: true, heard }] } })
  comes(60, "", { state: "waits" })
  await expect(chat(page).locator("audio")).toHaveCount(1)
  await expect(chat(page).getByText("Writing out what is said.")).toBeVisible()
  comes(61, "Wake me at eight", { state: "done", language: "en" })
  await expect(chat(page).getByText("Wake me at eight")).toBeVisible()
  await expect(chat(page).getByLabel(`Language of ${f.name}`)).toHaveValue("en")
})

test("its words can go into the box first, after what is written there", { tag: "@chat.voice" }, async ({ page, open }) => {
  const h = await hears(page, await open("files", inChat))
  await box(page).fill("For tomorrow:")
  await speak(page)
  await button(page, "Edit first").click()
  await expect(added(page)).toContainText("Writing out what is said")
  await expect.poll(() => h.one()?.state).toBe("ready")
  h.tell({ heard: { state: "waits", through: 40 } })
  // Send says that the words aren't there yet. Only a second press sends it without them.
  await button(page, "Send").click()
  await expect(problem(page)).toContainText("so that you can read it first")
  await expect(box(page)).toHaveValue("For tomorrow:")
  await expect(added(page)).toContainText("Writing out what is said, 40%")
  // So it does once more after one was in another chat.
  await page.evaluate(() => { history.pushState(null, "", "/chat/chat-1"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(box(page)).toHaveValue("")
  await page.goBack()
  await expect(box(page)).toHaveValue("For tomorrow:")
  await expect(problem(page)).toHaveCount(0)
  await button(page, "Send").click()
  await expect(problem(page)).toContainText("so that you can read it first")
  h.tell({ heard: { state: "done", language: "en" }, words: "wake me at eight" })
  await expect(box(page)).toHaveValue("For tomorrow: wake me at eight")
  await expect(added(page)).toHaveCount(0)
  expect(h.sent).toEqual([])
  await expect.poll(() => h.files.size).toBe(0) // only its words are wanted
  // Nobody was heard: it stays, and says so.
  await speak(page)
  await button(page, "Edit first").click()
  await expect.poll(() => h.files.size && h.one().state).toBe("ready")
  h.tell({ heard: { state: "none" } })
  await expect(added(page)).toContainText("Nobody was heard in it. You can still send it")
})

test("a recording can be thrown away, and stays in its box when one goes elsewhere", { tag: "@chat.voice" }, async ({ page, open }) => {
  const h = await hears(page, await open("files", inChat))
  await button(page, "Speak a message").click()
  await button(page, "Throw it away").click()
  // Escape does it from the first moment on.
  await page.evaluate(() => new MutationObserver((_, o) => { if (!document.querySelector(".speaking")) return; o.disconnect(); document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); document.body.dataset.pressed = "yes" }).observe(document.body, { childList: true, subtree: true }))
  await button(page, "Speak a message").click()
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "yes")
  await expect(button(page, "Speak a message")).toBeVisible()
  await button(page, "Speak a message").click()
  await expect(button(page, "Edit first")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(button(page, "Speak a message")).toBeVisible()
  expect(h.files.size).toBe(0)
  await button(page, "Speak a message").click()
  await expect(page.getByRole("group", { name: "Voice message" })).toContainText("0:01")
  await page.evaluate(() => { history.pushState(null, "", "/files"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(page.getByRole("heading", { name: "Files" }).first()).toBeVisible()
  await page.goBack()
  await expect(added(page)).toContainText("Voice message")
  expect(h.sent).toEqual([])
})

test("only a press sends a recording: what cuts it short leaves it in the box", { tag: "@chat.voice" }, async ({ page, open }) => {
  await page.addInitScript(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (o) => { const s = await get(o); Object.assign(window, { heardBy: s.getTracks()[0] }); return s }
  })
  const h = await hears(page, await open("files", inChat)), speaking = page.getByRole("group", { name: "Voice message" }), track = (what: "stop" | "mute") => page.evaluate((what) => { const t = (window as unknown as { heardBy: MediaStreamTrack }).heardBy; if (what === "stop") t.stop(); else t.dispatchEvent(new Event("mute")) }, what)
  // The microphone is taken away, or a call has it.
  for (const [n, what] of (["stop", "mute"] as const).entries()) {
    await speak(page)
    await track(what)
    await expect(speaking).toHaveCount(0)
    await expect(added(page).getByRole("listitem")).toHaveCount(n + 1)
    await expect.poll(() => h.one()?.state).toBe("ready")
  }
  // A touch that something interrupts, and an app that goes to the background.
  await speak(page)
  const send = button(page, "Send voice message")
  await send.dispatchEvent("pointerdown")
  await send.dispatchEvent("pointercancel")
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")) })
  await page.waitForTimeout(300)
  await expect(speaking).toBeVisible()
  await button(page, "Throw it away").click()
  // The key that began it is still held.
  await button(page, "Speak a message").focus()
  await page.keyboard.down("Enter")
  await expect(send).toBeFocused()
  await page.waitForTimeout(600)
  await page.keyboard.down("Enter")
  await page.waitForTimeout(300)
  await expect(speaking).toBeVisible()
  await page.keyboard.up("Enter")
  expect(h.sent).toEqual([])
})

test("without a microphone it says why, and with hearing off nothing offers it", { tag: "@chat.voice" }, async ({ page, open, context }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError")) })
  const server = await open("files", inChat)
  await hears(page, server)
  await button(page, "Speak a message").click()
  await expect(problem(page).filter({ hasText: "Your browser doesn’t let Fenir use the microphone." })).toBeVisible()
  await expect(button(page, "Speak a message")).toBeVisible()
  await page.unroute("**/v1/hearing")
  await page.route("**/v1/hearing", (r) => r.fulfill({ json: { ...known, on: false } }))
  server.tell({ kind: "changed", what: "files" })
  await expect(button(page, "Speak a message")).toHaveCount(0)
})

test("a recording says how far it is, can go on without, be read, and be heard in another language", { tag: "@file.heard" }, async ({ page, open }) => {
  const server = await open("files", inChat), asked: unknown[] = []
  let n = 100
  await recordings.say(page, server)
  await page.route("**/v1/hearing", (r) => r.fulfill({ json: known }))
  await page.route("**/v1/files/clip-1/heard", (r) => { if (r.request().method() === "GET") return r.fulfill({ json: { text: "[0:03] Please call me back.\n[1:05] It is about the boat." } }); asked.push(r.request().postDataJSON()); return r.fulfill({ json: { file: {} } }) })
  const show = (heard: Extract<AddedFile, { id: string }>["heard"] & {}) => server.tell({ kind: "message", message: { id: "clips", chat: "chat-2", n: ++n, created: 1767704620000, text: "Look at this", from: "person", files: [{ id: "clip-1", name: "A note.wav", type: "audio/wav", size: 21_602, state: "ready", heard }] } })
  show({ state: "waits", through: 35 })
  await expect(chat(page).getByText("Writing out what is said, 35%.")).toBeVisible()
  await button(page, "Go on without it").click()
  await expect.poll(() => asked).toEqual([{ language: null }])
  show({ state: "failed", problem: "You went on without it." })
  await expect(chat(page).getByText("You went on without it.")).toBeVisible()
  await button(page, "Write it out: A note.wav").click()
  await expect.poll(() => asked.length).toBe(2)
  show({ state: "done", language: "en" })
  await chat(page).getByText("What is said in it").click()
  await expect(chat(page).getByRole("group", { name: "What is said in A note.wav" })).toHaveText("[0:03] Please call me back.\n[1:05] It is about the boat.")
  await chat(page).getByLabel("Language of A note.wav").selectOption({ label: "Mandarin, simplified" })
  await expect.poll(() => asked.at(-1)).toEqual({ language: "zh-Hans" })
  show({ state: "none" })
  await expect(chat(page).getByText("Nobody was heard in it.")).toBeVisible()
})

test("which languages one speaks begins with the browser’s, and is changed in the settings", { tag: "@file.heard" }, async ({ browser, page, open }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "languages", { value: ["zh-HK", "en-GB", "tlh"] }))
  const server = await open("files", inChat), h = await hears(page, server, { ...known, mine: [] })
  server.tell({ kind: "changed", what: "files" })
  await speak(page)
  await button(page, "Send voice message").click()
  await expect.poll(() => h.asked).toEqual([{ mine: ["yue", "en"] }])
  await page.goto(`${server.url}/settings/about`)
  const mine = page.getByRole("list", { name: "Languages you speak" })
  await expect(mine.getByRole("listitem")).toHaveText(["Cantonese", "English"])
  await page.getByLabel("Add a language").selectOption("de")
  await expect(mine.getByRole("listitem")).toHaveText(["Cantonese", "English", "German"])
  await button(page, "Take out English").click()
  await expect(mine.getByRole("listitem")).toHaveText(["Cantonese", "German"])
  await expect(page.getByLabel("Add a language")).toBeFocused()
  expect(h.asked.slice(1)).toEqual([{ mine: ["yue", "en", "de"] }, { mine: ["yue", "de"] }])
})

test("the owner turns writing out recordings off and on, and sees what is downloaded", { tag: "@file.heard" }, async ({ page, open }) => {
  const server = await open("files", { signedIn: true, after: "POST /v1/chats", path: "/settings/models" }), h = await hears(page, server, { ...known, fetching: { size: 80_000_000, got: 20_000_000 } })
  server.tell({ kind: "changed", what: "files" })
  await expect(page.getByText("Downloading, 20 of 80 MB.")).toBeVisible()
  await page.getByRole("switch", { name: "Write out what is said" }).click()
  await expect.poll(() => h.asked).toEqual([{ on: false }])
})

test("the owner keeps recordings from going to models that hear", { tag: "@file.listened" }, async ({ page, open }) => {
  const h = await hears(page, await open("files", { signedIn: true, after: "POST /v1/chats", path: "/settings/models" })), turn = page.getByRole("switch", { name: "Let bots hear recordings" })
  await expect(turn).toBeChecked()
  await turn.click()
  await expect(turn).not.toBeChecked()
  expect(h.asked).toEqual([{ sounds: false }])
})

test("the owner says how much memory has to be free for more recordings at once, and takes that limit away", { tag: "@file.heard" }, async ({ page, open }) => {
  const h = await hears(page, await open("files", { signedIn: true, after: "POST /v1/chats", path: "/settings/models" }))
  await expect(page.getByText("More at once for one person: while 1,000 MB of memory are free")).toBeVisible()
  await button(page, "Change this limit").click()
  const field = page.getByLabel("MB that must be free for one more")
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("1000")
  await field.fill("0.5")
  await button(page, "Save this limit").click()
  await expect(problem(page)).toHaveText("This is a whole number from 1 on, or empty for no limit.")
  await field.fill("")
  await button(page, "Save this limit").click()
  await expect(page.getByText("More at once for one person: no limit")).toBeVisible()
  await expect(button(page, "Change this limit")).toBeFocused()
  expect(h.asked).toEqual([{ keeps: null }])
})

test("with ten files in the box nothing is recorded, and it says why", { tag: "@chat.voice" }, async ({ page, open }) => {
  await hears(page, await open("files", inChat))
  await page.locator("input[type=file]").setInputFiles(Array.from({ length: 10 }, (_, i) => ({ name: `${i}.txt`, mimeType: "text/plain", buffer: Buffer.from("a") })))
  await expect(added(page).getByRole("listitem")).toHaveCount(10)
  await button(page, "Speak a message").click()
  await expect(problem(page)).toContainText("A message can have up to 10 files")
  await expect(page.getByRole("group", { name: "Voice message" })).toHaveCount(0)
})

test("one that couldn’t be written out can be heard as another language", { tag: "@file.heard" }, async ({ page, open }) => {
  const server = await open("files", inChat), h = await hears(page, server)
  await speak(page)
  await button(page, "Send voice message").click()
  await expect.poll(() => h.sent.length).toBe(1)
  const f = h.one(), comes = (n: number, text: string, heard: KeptFile["heard"] & {}) => server.tell({ kind: "message", message: { id: h.sent[0]!.id, chat: "chat-2", n, created: 1767704620000, text, from: "person", files: [{ id: f.id, name: f.name, type: "audio/webm", size: f.size, state: "ready", voice: true, heard }] } })
  comes(60, "", { state: "failed", problem: "Something went wrong while it was written out." })
  await expect(chat(page).getByText("Something went wrong while it was written out.")).toBeVisible()
  await chat(page).getByLabel(`Language of ${f.name}`).selectOption("yue")
  // It fails once more with words from before: both are there.
  comes(61, "Wake me at eight", { state: "done", language: "en", problem: "Something went wrong while it was written out." })
  await expect(chat(page).getByText("Wake me at eight")).toBeVisible()
  await expect(chat(page).getByText("Something went wrong while it was written out.")).toBeVisible()
})

test.describe("with a new version of the app", () => {
  test.use({ serviceWorkers: "allow" })
  test("a recording isn’t cut off by it, neither by going elsewhere nor by its button without a question", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("files", inChat), old = () => page.evaluate(() => (window as any).old === true).catch(() => true)
    await hears(page, server)
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => { (window as any).old = true })
    await speak(page)
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await button(page, "Load the new version").click()
    await expect(page.getByText("What you haven’t finished on this page would be lost.")).toBeVisible()
    expect(await old()).toBe(true)
    await page.evaluate(() => { history.pushState(null, "", "/"); dispatchEvent(new PopStateEvent("popstate")) })
    // It is kept for the chat first. The next time someone goes elsewhere, the new version comes.
    await expect.poll(() => page.evaluate(() => new Promise<number>((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { const db = r.result, all = [...db.objectStoreNames]; if (!all.length) return done(0); let n = 0, left = all.length; for (const s of all) { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => { if (JSON.stringify(q.result).includes("Voice message")) n++; if (!--left) { db.close(); done(n) } } } } })).catch(() => 0)).toBeGreaterThan(0)
  })
  test("one that begins while the new version waits for a request isn’t cut off either", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("files", inChat), old = () => page.evaluate(() => (window as any).old === true).catch(() => true), answer = Promise.withResolvers<void>()
    await hears(page, server)
    await page.route("**/v1/chats/chat-2/messages", async (r) => { if (r.request().method() === "POST") await answer.promise; await r.fallback() })
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => { (window as any).old = true })
    await page.getByLabel("Message", { exact: true }).fill("Hello")
    await button(page, "Send").click()
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await button(page, "Load the new version").click()
    await expect(button(page, "Loading the new version")).toBeVisible()
    await speak(page)
    answer.resolve()
    await expect(page.getByText("What you haven’t finished on this page would be lost.")).toBeVisible()
    expect(await old()).toBe(true)
    await expect(page.getByRole("group", { name: "Voice message" })).toBeVisible()
    await button(page, "Load it anyway").click()
    await expect.poll(old).toBe(false)
  })
})
