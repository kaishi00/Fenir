// Files: into a message by button, dropping and pasting, on their way with it, and on the page that has them all.
import type { KeptFile } from "@fenir/protocol"
import type { Page } from "@playwright/test"
import { clip } from "../../../e2e/clips.ts"
import { painted } from "../../../e2e/paint.ts"
import { answers, blind, box, button, chat, expect, problem, taken, test, write } from "./app.ts"
import * as recordings from "./recordings.ts"

const inChat = { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" }
const garden = { name: "garden.txt", mimeType: "text/plain", buffer: Buffer.from("Sow the beans from the middle of May.\n".repeat(40)) }
const program = { name: "setup.exe", mimeType: "", buffer: Buffer.from("MZ\0\0\0 a program") }
const add = (page: Page, ...files: { name: string; mimeType: string; buffer: Buffer<ArrayBufferLike> }[]) => page.locator("input[type=file]").setInputFiles(files)
const added = (page: Page) => page.getByRole("list", { name: "Files that go with it" })
const sent = (page: Page) => chat(page).getByRole("list", { name: /^Its files?$/ })
const files = (asked: string[]) => asked.filter((a) => a.includes("/files") && !a.startsWith("GET")).map((a) => a.replace(/files\/[0-9a-f-]{36}/, "files/ID"))
/** Lets files go over the page, or puts them in from what was copied. */
const give = (page: Page, how: "drop" | "paste", names: string[], also: { text?: string; html?: string; size?: number } = {}) => page.evaluate(([how, names, also]) => {
  const data = new DataTransfer(), box = document.querySelector("#message")!
  for (const n of names) data.items.add(new File([new Uint8Array(also.size ?? 5).fill(97)], n))
  if (also.text) data.setData("text/plain", also.text)
  if (also.html) data.setData("text/html", also.html)
  if (how === "drop") { for (const e of ["dragover", "drop"]) document.querySelector("main")!.dispatchEvent(new DragEvent(e, { dataTransfer: data, bubbles: true, cancelable: true })) } else box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
}, [how, names, also] as const)
test("a file goes while one still writes, and its message shows at once", { tag: "@file.add" }, async ({ page, open }) => {
  const server = await open("files", inChat)
  server.slowMs = 400
  await add(page, garden)
  await expect(added(page)).toContainText(/garden\.txt\s*Sending, 0%/)
  if (page.viewportSize()!.width > 760) await expect(box(page)).toBeFocused() // on a phone the keyboard would cover it
  await expect(added(page)).toContainText("2 KB")
  expect(files(server.asked)).toEqual(["POST /v1/files", "PUT /v1/files/ID/bytes?at=0"])
  await write(page, "say Sow them from the middle of May.")
  await expect(added(page)).toHaveCount(0)
  await expect(sent(page)).toContainText("garden.txt", { timeout: 200 })
  await expect(answers(page)).toHaveCount(1)
  await expect(sent(page).getByRole("link", { name: "garden.txt" })).toHaveAttribute("href", /^\/v1\/files\/[0-9a-f-]{36}\/content$/)
  expect(files(server.asked)).toHaveLength(2)
})

test("a message can be only a file", async ({ page, open }) => {
  const server = await open("files", { ...inChat, after: "PUT /v1/files/file-2/bytes?at=0" })
  await add(page, { name: "Shopping list for the weekend and the days after it.md", mimeType: "", buffer: Buffer.from("# Shopping\n\n- Milk\n- Bread\n") })
  await expect.poll(() => files(server.asked)).toHaveLength(2) // the recording has its bytes before the message, and the app waits for neither
  await button(page, "Send").click()
  await expect(answers(page)).toHaveCount(2)
  await expect(sent(page).last()).toContainText("Shopping list for the weekend")
})

test("a file that can’t be read says so before it is sent, and goes all the same", { tag: "@file.any" }, async ({ page, open }) => {
  const server = await open("any-file", inChat)
  await add(page, program)
  await expect(added(page).getByRole("status")).toHaveText("Fenir can't read this kind of file. You can send it all the same.")
  await write(page, "say I can’t read it.")
  await expect(added(page)).toHaveCount(0)
  await expect(answers(page)).toHaveCount(1)
  await expect(sent(page)).toContainText(/setup\.exe\s*15 bytes\s*Fenir can't read this kind of file\./)
  await expect.poll(() => server.asked.filter((a) => a.includes("/messages") && a.startsWith("POST")).length).toBe(1)
})

test("files are dropped and pasted", async ({ page, open }) => {
  await open("files", inChat)
  let looked = 0
  await taken(page, () => { looked++ })
  // A request that is on its way while the page changes isn't answered by the test.
  const still = () => expect.poll(async () => { const was = looked; await page.waitForTimeout(300); return looked - was }).toBe(0)
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  await give(page, "drop", ["one.txt", "two.txt"])
  await give(page, "paste", ["three.png"])
  await expect(added(page).getByRole("listitem")).toHaveCount(3)
  // A table that is copied from an office program comes with a picture of itself, and the text is what one wants.
  await give(page, "paste", ["table.png"], { text: "Beans", html: "<table></table>" })
  await expect(added(page).getByRole("listitem")).toHaveCount(3)
  // A file that is copied on a computer comes with its name as text. One with nothing in it goes too.
  await give(page, "paste", ["empty.txt"], { text: "empty.txt", size: 0 })
  await expect(added(page).getByRole("listitem")).toHaveCount(4)
  await give(page, "drop", Array.from({ length: 9 }, (_, i) => `more ${i}.txt`))
  await expect(added(page).getByRole("listitem")).toHaveCount(13)
  // Each page has its own, as with what one writes.
  await still()
  await page.goto(new URL("/", page.url()).href)
  await expect(added(page)).toHaveCount(0)
  await page.goBack()
  await expect(added(page).getByRole("listitem")).toHaveCount(13)
  await still()
})

test("without a connection a file waits, also after the app was closed, and goes once when it is back", { tag: ["@file.add", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("files", inChat)
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  server.down = true
  await expect(page.getByText("No connection to Fenir.")).toBeVisible({ timeout: 6000 })
  // The message goes ahead of the bytes, which the recording has the other way around.
  const pieces: number[] = []
  await page.route("**/bytes?at=*", async (r) => { if (server.down) return r.abort(); pieces.push(r.request().postDataBuffer()!.length); await r.fulfill({ json: { file: { id: /files\/([^/]+)/.exec(r.request().url())![1], name: garden.name, type: null, size: 1520, has: 1520, created: 1, state: "reading", chats: [] } } }) })
  await add(page, garden)
  await expect(added(page)).toContainText("Waits for the connection")
  await page.reload()
  await expect(added(page)).toContainText("garden.txt")
  await write(page, "say Sow them from the middle of May.")
  await expect(sent(page)).toContainText("garden.txt")
  await page.reload()
  await expect(sent(page)).toContainText("garden.txt")
  await expect(added(page)).toHaveCount(0)
  server.down = false
  await page.keyboard.press("Shift")
  await expect(answers(page)).toHaveCount(1, { timeout: 15_000 })
  await expect(chat(page).getByText("say Sow them")).toHaveCount(1)
  expect(server.asked.filter((a) => a.startsWith("POST") && a.endsWith("/messages"))).toHaveLength(1)
  await expect.poll(() => pieces).toEqual([1520])
})

test("a file waits while the disk is full, lets others go ahead, smaller and larger, and arrives once there is space", { tag: "@file.add" }, async ({ page, open }) => {
  await open("files", inChat)
  let full = true
  const arrived: string[] = [], deleted: string[] = [], names = new Map<string, { name: string; size: number }>()
  const file = (id: string, has: number) => ({ file: { id, name: names.get(id)!.name, type: null, size: names.get(id)!.size, has, created: 1, state: has ? "reading" : "arriving", chats: [] } })
  await page.route("**/v1/files", (r) => { if (r.request().method() !== "POST") return r.fallback(); const f = r.request().postDataJSON(); names.set(f.id, f); return r.fulfill({ json: file(f.id, 0) }) })
  await page.route("**/v1/files/*", (r) => { if (r.request().method() === "DELETE") deleted.push(r.request().url()); return r.fallback() })
  await page.route("**/bytes?at=*", (r) => {
    const id = /files\/([^/]+)/.exec(r.request().url())![1]!, f = names.get(id)!
    if (full && f.name === garden.name) return r.fulfill({ status: 507, json: { error: "There is no space left on Fenir's computer." } })
    arrived.push(f.name)
    return r.fulfill({ json: file(id, f.size) })
  })
  await add(page, garden)
  await expect(added(page)).toContainText("There is no space left on Fenir's computer. It goes on once there is some.")
  await add(page, { name: "small.txt", mimeType: "text/plain", buffer: Buffer.from("Water it.") })
  await expect.poll(() => arrived, { timeout: 15_000 }).toEqual(["small.txt"])
  await add(page, { name: "larger.txt", mimeType: "text/plain", buffer: Buffer.alloc(5000, "a") })
  await expect.poll(() => arrived, { timeout: 15_000 }).toEqual(["small.txt", "larger.txt"])
  full = false
  await expect.poll(() => arrived, { timeout: 15_000 }).toEqual(["small.txt", "larger.txt", "garden.txt"])
  await expect(added(page)).not.toContainText("no space")
  expect(deleted).toEqual([])
})

test("a file is refused only by the limit as it is now, not by one that was seen before", { tag: "@file.add" }, async ({ page, open }) => {
  await open("files", inChat)
  let file = 2 ** 20, media = 500 * 2 ** 20
  await page.route("**/v1/space", (r) => r.fulfill({ json: { people: [{ person: "person-1", name: "Ana", used: 0, limit: null }], largest: { file, media }, memory: null } }))
  await page.goto(new URL("/settings/people", page.url()).href)
  await expect(page.getByText("Up to 1 MB, for everyone")).toBeVisible()
  file = 25 * 2 ** 20
  await page.evaluate(() => { history.pushState(null, "", "/chat/chat-1"); dispatchEvent(new PopStateEvent("popstate")) })
  await expect(box(page)).toBeVisible()
  await page.route(/\/v1\/files(\/|$)/, (r) => { const f = r.request().method() === "POST" ? r.request().postDataJSON() : undefined; return f ? r.fulfill({ json: { file: { id: f.id, name: f.name, type: null, size: f.size, has: 0, created: 1, state: "arriving", chats: [] } } }) : r.abort() })
  const large = { ...garden, buffer: Buffer.alloc(2 * 2 ** 20, "a") }
  await add(page, large)
  await expect(added(page)).toContainText("Sending")
  await button(page, "Take out garden.txt").click()
  file = media = 2 ** 20
  await add(page, { ...large, buffer: Buffer.alloc(26 * 2 ** 20, "a") })
  await expect(added(page).getByRole("alert")).toHaveText("It is too large. Only sound and video can have more than 1 MB.")
  await button(page, "Take out garden.txt").click()
  await add(page, { name: "film.mp4", mimeType: "video/mp4", buffer: Buffer.concat([Buffer.from("\0\0\0\x18ftypisom"), large.buffer]) })
  await expect(added(page).getByRole("alert")).toHaveText("It is too large. Even sound and video can have only up to 1 MB.")
})

test("a message that is taken back brings its files", async ({ page, open }) => {
  const server = await open("files", inChat)
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  server.down = true
  await expect(page.getByText("No connection to Fenir.")).toBeVisible({ timeout: 6000 })
  await add(page, garden)
  await write(page, "What does it say?")
  await expect(sent(page)).toContainText("garden.txt")
  await button(page, "Stop").click()
  await expect(box(page)).toHaveValue("What does it say?")
  await expect(added(page)).toContainText("garden.txt")
  await expect(sent(page)).toHaveCount(0)
})

test("a chat says what it waits for, and what to do when a file won’t come", async ({ page, open }) => {
  const server = await open("files", { ...inChat, after: "POST /v1/chats/chat-2/messages #2" })
  await expect(answers(page)).toHaveCount(2)
  const file = (state: string, o: object = {}) => ({ id: "11111111-1111-4111-8111-111111111111", name: "plan.txt", type: null, size: 9_300_000, state, ...o })
  const tell = (n: number, ...files: object[]) => server.tell({ kind: "message", message: { id: "late", chat: "chat-2", n, created: 1767704620000, text: "And this?", from: "person", files } } as never, { kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: n + 1, title: "Beans", model: null, created: 1767603900000, active: 1767704620000, doing: "nothing", ended: "done", read: 1767704620001, answered: 1767604620001 } })
  tell(100, file("arriving"))
  await expect(sent(page).last()).toContainText(/plan\.txt\s*On its way/)
  await expect(chat(page).getByText("Fenir answers once the file is there.")).toBeVisible()
  await box(page).fill("And one more")
  await expect(button(page, "Send: Steer")).toBeVisible() // or it is queued
  await box(page).fill("")
  tell(110, file("stalled"))
  await expect(sent(page).last()).toContainText("Still on the device that it was added on")
  tell(120, file("failed", { problem: "Not all of it arrived. Add the file again." }))
  await expect(sent(page).last()).toContainText("Not all of it arrived.")
  await expect(chat(page).getByText("“plan.txt” isn’t there to read. Add it again with a new message, or have this one answered without it.")).toBeVisible()
  await expect(button(page, "Answer without")).toBeVisible()
  tell(130, { id: null, name: "plan.txt", state: "gone" })
  await expect(sent(page).last()).toContainText(/plan\.txt\s*Deleted/)
  tell(140, file("ready", { type: "text/plain", part: { tokens: 3000, of: 12_400 } }))
  await expect(sent(page).last()).toContainText("The model got only its beginning, about 3,000 of 12,400 tokens. It can’t read on by itself.")
})

test("all files are on a page of their own: found, saved and deleted", async ({ page, open }) => {
  await open("files", { signedIn: true, after: "PUT /v1/space", path: "/files" })
  const list = page.getByRole("list", { name: "Your files" }).getByRole("listitem")
  await expect(list).toHaveCount(3)
  await expect(page.getByText("They take 2 KB of the 5 GB that you have.")).toBeVisible()
  await expect(list.filter({ hasText: "setup.exe" })).toContainText("Fenir can't read this kind of file.")
  await expect(list.filter({ hasText: "garden.txt" }).getByRole("link", { name: "Download garden.txt" })).toHaveAttribute("download", "garden.txt")
  const search = page.getByRole("searchbox", { name: "Search your files by name" })
  await search.fill("garden")
  await expect(list).toHaveCount(1)
  await search.fill("")
  await expect(list).toHaveCount(3)
  const del = button(page, "Delete Shopping list for the weekend and the days after it.md")
  await del.click()
  await page.keyboard.press("Escape")
  await expect(del).toBeFocused()
  await del.click()
  await button(page, "Delete it").click()
  await expect(list).toHaveCount(2)
  await expect(button(page, "Delete setup.exe")).toBeFocused()
})

test("a session is deleted without its files, if the person says so", async ({ page, open }) => {
  const server = await open("files", { ...inChat, after: "DELETE /v1/files/file-3" })
  await button(page, "Profile").click()
  await button(page, "Delete this session").click()
  await expect(page.getByText("The file garden.txt goes with it.")).toBeVisible()
  await page.getByRole("checkbox", { name: "Keep this file, under Files" }).check()
  await button(page, "Delete").click()
  await expect(page).toHaveURL(/\/$/)
  expect(server.asked).toContain("DELETE /v1/chats/chat-2?files=keep")
})

test("the owner sets how much room each person has for files", async ({ page, open }) => {
  await open("files", { signedIn: true, after: "POST /v1/chats/chat-2/messages #2", path: "/settings/people" })
  await expect(page.getByRole("heading", { name: "Room for files" })).toBeVisible()
  await button(page, "Set a limit for Ana").click()
  await page.getByLabel("GB for Ana’s files").fill("a lot")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "Type how many GB" })).toBeVisible()
  await page.getByLabel("GB for Ana’s files").fill("5")
  await page.keyboard.press("Enter")
  await expect(page.getByText("2 KB of at most 5 GB")).toBeVisible()
  await expect(button(page, "Change the limit for Ana")).toBeFocused()
  // How large one file can be is for everyone.
  await expect(page.getByText("As large as there is space for", { exact: true })).toBeVisible()
  await button(page, "Change how large one file can be").click()
  await page.getByLabel("MB for one file").fill("100")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Up to 100 MB, for everyone")).toBeVisible()
  await expect(button(page, "Change how large one file can be")).toBeFocused()
  // From then on a message box says so at once.
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  await expect(box(page)).toBeVisible()
  await give(page, "drop", ["film.mov"], { size: 500 * 2 ** 20 + 1 })
  await expect(added(page).getByRole("alert")).toHaveText("It is too large. Only sound and video can have more than 100 MB.")
  await button(page, "Take out film.mov").click()
  await give(page, "drop", ["film.mov"], { size: 100 * 2 ** 20 + 1 })
  await expect(added(page).getByRole("alert")).toHaveText("It is too large. Only sound and video can have more than 100 MB.")
  // And how large one sound or video can be.
  await page.goto(new URL("/settings/people", page.url()).href)
  await expect(page.getByText("As large as there is space for", { exact: true })).toBeVisible()
  const now = { people: [], largest: { file: 100 * 2 ** 20, media: 500 * 2 ** 20 as number | null }, memory: 4 * 2 ** 30 as number | null, whole: false }, asked: unknown[] = []
  await page.route("**/v1/space", (r) => {
    if (r.request().method() !== "PUT") return r.fallback()
    const b = r.request().postDataJSON()
    asked.push(b)
    return r.fulfill({ json: Object.assign(now, { people: [{ person: "person-1", name: "Ana", used: 2000, limit: null }], largest: { ...now.largest, ...b.largest }, ...("memory" in b ? { memory: b.memory } : {}), ...("whole" in b ? { whole: b.whole } : {}) }) })
  })
  await button(page, "Change how large one sound or video can be").click()
  await page.getByLabel("MB for one sound or video").fill("50")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "It can’t be less than 100 MB." })).toBeVisible() // as any other file
  await page.getByLabel("MB for one sound or video").fill("2000")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Up to 2,000 MB, for everyone")).toBeVisible()
  await button(page, "Change how large one sound or video can be").click()
  await button(page, "No limit").click()
  await expect(page.getByText("As large as there is space for", { exact: true })).toBeVisible()
  await expect(button(page, "Change how large one sound or video can be")).toBeFocused()
  // And how much memory reading may take.
  await button(page, "Change how much memory reading a file may take").click()
  await page.getByLabel("MB of memory for reading a file").fill("100")
  await page.keyboard.press("Enter")
  await expect(problem(page).filter({ hasText: "It can’t be less than 256 MB." })).toBeVisible()
  await button(page, "No limit").click()
  await expect(page.getByText("As much as it needs")).toBeVisible()
  // And whether archives are read to the end, whatever they unpack to.
  const all = page.getByRole("switch", { name: "Read every archive to the end" })
  await expect(all).not.toBeChecked()
  await all.click()
  await expect(all).toBeChecked()
  expect(asked).toEqual([{ largest: { media: 2000 * 2 ** 20 } }, { largest: { media: null } }, { memory: null }, { whole: true }])
})

const photo = (name = "bean.png", wide = 2400, high = 1200) => ({ name, mimeType: "", buffer: painted(wide, high) })
test("a photo shows at once, goes with a small copy of itself, and opens large", { tag: "@file.add" }, async ({ page, open }) => {
  const server = await open("pictures", inChat), begun: { size: number; smallOf?: string; id: string }[] = [], copies: Buffer[] = []
  await taken(page, (q) => { if (q.method() === "POST") begun.push(q.postDataJSON()); else if (begun.some((b) => b.smallOf && q.url().includes(b.id))) copies.push(q.postDataBuffer()!) })
  server.slowMs = 1500
  server.holds = { ask: "POST /v1/chats/chat-2/messages", until: new Promise(() => {}) } // the recording doesn't have it, and a slow computer gets that far
  await add(page, photo())
  await expect(added(page).locator("img")).toHaveCount(1)
  await write(page, "What is this?")
  const picture = button(page, "Open bean.png")
  await expect(picture.locator("img")).toBeVisible({ timeout: 300 })
  const { width, height } = (await picture.boundingBox())!
  expect(Math.round((width / height) * 10)).toBe(20)
  await expect.poll(() => Buffer.concat(copies).length).toBe(begun[1]?.size ?? -1)
  expect([begun.length, begun[0]!.smallOf, begun[1]!.smallOf]).toEqual([2, undefined, begun[0]!.id])
  // The copy is a JPEG of at most 1,600 pixels a side.
  const copy = Buffer.concat(copies)
  expect(copy.subarray(0, 3).toString("hex")).toBe("ffd8ff")
  expect(await page.evaluate(async (bytes) => { const b = await createImageBitmap(new Blob([new Uint8Array(bytes)])); return [b.width, b.height] }, [...copy])).toEqual([1600, 800])
  await picture.click()
  const large = page.getByRole("dialog", { name: "bean.png" })
  await expect(large.getByRole("img", { name: "bean.png" })).toBeVisible()
  await page.goBack()
  await expect(large).toHaveCount(0)
  await page.goForward()
  await expect(large.getByRole("img", { name: "bean.png" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(large).toHaveCount(0)
  await expect(picture).toBeFocused()
})

test("a picture that was sent elsewhere is loaded once, and then shows without a connection", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  const server = await open("pictures", { signedIn: true, after: "GET /v1/files", path: "/chat/chat-2" }), picture = button(page, "Open IMG_2041.HEIC").locator("img")
  await expect(picture).toBeVisible()
  await page.waitForTimeout(1500) // the saved copy is written once a second
  server.down = true
  await page.reload()
  await expect(picture).toBeVisible()
  expect(server.asked.filter((a) => a.endsWith("/picture"))).toHaveLength(1)
})

test("a picture that the browser can’t open goes all the same, and the server hears that it has no copy", { tag: "@file.any" }, async ({ page, open }) => {
  await open("any-file", { ...inChat, after: "POST /v1/chats/chat-2/messages" })
  const begun: { id: string; size: number; smallOf?: string }[] = []
  page.on("request", (q) => { if (q.method() === "POST" && q.url().endsWith("/v1/files")) begun.push(q.postDataJSON()) })
  await add(page, { name: "IMG_1.HEIC", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(3000)]) })
  await expect(added(page)).toContainText("3 KB")
  await expect(added(page).getByRole("alert")).toHaveCount(0)
  await expect.poll(() => begun.map((b) => [b.size, b.smallOf])).toEqual([[3012, undefined], [0, begun[0]?.id]])
  await write(page, "say I can’t see it.")
  await expect(added(page)).toHaveCount(0)
  await expect(answers(page)).toHaveCount(2)
  await expect(sent(page).last()).toContainText("This picture couldn't be opened, so your bot can't see it.")
})

test("whoever adds a picture reads before sending that the model can’t see it", { tag: "@file.add" }, async ({ page, open }) => {
  await open("pictures", inChat)
  await blind(page)
  await taken(page)
  await add(page, garden)
  await expect(added(page)).toContainText("garden.txt")
  await expect(page.getByText(/can’t see pictures/)).toHaveCount(0)
  await add(page, photo())
  await expect(page.getByText(/can’t see pictures, so it only gets the name of this one/)).toBeVisible()
  await button(page, "Take out bean.png").click()
  await expect(page.getByText(/can’t see pictures/)).toHaveCount(0)
})

test("a photo that waited in the message box for days goes again, with its copy, once it is sent", { tag: "@file.add" }, async ({ page, open }) => {
  const begun: { id: string; size: number; smallOf?: string }[] = []
  let went = 0
  await open("pictures", inChat)
  const there = await taken(page, (q) => { if (q.method() === "POST") begun.push(q.postDataJSON()); if (q.method() === "PUT") went += q.postDataBuffer()!.length })
  await add(page, photo())
  const all = () => begun[0]!.size + begun[1]!.size
  await expect.poll(() => begun.length === 2 && went === all()).toBe(true)
  await expect(added(page)).not.toContainText("Sending")
  await page.route("**/v1/chats/chat-2/messages", (r) => (r.request().method() === "POST" ? r.abort() : r.fallback())) // only its files count here
  there.clear() // the server keeps what isn't sent for a day
  await page.clock.setFixedTime(Date.now() + 3 * 24 * 60 * 60_000)
  await write(page, "What is this?")
  await expect.poll(() => went).toBe(2 * all())
  expect(begun.map((b) => [b.id, b.smallOf])).toEqual([[begun[0]!.id, undefined], [begun[1]!.id, begun[0]!.id], [begun[0]!.id, undefined], [begun[1]!.id, begun[0]!.id]])
})

test("a file that is deleted on the files page is in no message box any more", async ({ page, open }) => {
  await open("files", { signedIn: true, after: "PUT /v1/space", path: "/chat/chat-2" })
  const there = await taken(page)
  await add(page, garden)
  await expect(added(page)).toContainText("2 KB")
  const id = [...there.keys()][0]!
  await page.route(/\/v1\/files$/, (r) => r.fulfill({ json: { files: [{ id, name: "garden.txt", size: 1480, has: 1480, type: "text/plain", created: 1767704620000, state: "ready", chats: ["22222222-2222-4222-8222-222222222222"] }], next: null, used: 1480, limit: null } }))
  await page.goto(new URL("/files", page.url()).href)
  await expect(page.getByRole("link", { name: "an older chat" })).toHaveAttribute("href", "/chat/22222222-2222-4222-8222-222222222222")
  await button(page, "Delete garden.txt").click()
  await button(page, "Delete it").click()
  await expect(button(page, "Delete garden.txt")).toHaveCount(0)
  await page.goto(new URL("/chat/chat-2", page.url()).href)
  await expect(box(page)).toBeVisible()
  await expect(added(page)).toHaveCount(0)
})

test("a session whose files can’t be looked up still offers to keep them", async ({ page, open }) => {
  const asked: string[] = []
  await open("files", { ...inChat, after: "DELETE /v1/files/file-3" })
  await page.route(/\/v1\/chats\/chat-2(\?.*)?$/, (r) => { asked.push(`${r.request().method()} ${new URL(r.request().url()).search}`); return r.request().method() === "GET" ? r.fulfill({ status: 400, json: { error: "Not now." } }) : r.fulfill({ json: {} }) })
  await button(page, "Profile").click()
  await button(page, "Delete this session").click()
  await expect(page.getByText("Files that only this session has go with it.")).toBeVisible()
  await page.getByRole("checkbox", { name: "Keep its files, under Files" }).check()
  await button(page, "Delete").click()
  await expect.poll(() => asked.at(-1)).toBe("DELETE ?files=keep")
})

test("a file that was deleted while it waited in a message box doesn’t come back", async ({ page, open }) => {
  let begun = 0
  const server = await open("files", inChat)
  const there = await taken(page, (q) => { if (q.method() === "POST") begun++ })
  await add(page, garden)
  await expect(added(page)).toContainText("2 KB")
  there.clear()
  await page.clock.setFixedTime(Date.now() + 14 * 60 * 60_000) // the server itself lets go of it after a day
  server.tell({ kind: "changed", what: "files" } as never)
  await expect(added(page)).toContainText("deleted")
  expect(begun).toBe(1)
})

test("Stop while a file is on its way doesn’t stop the answer that is asked for without it", { tag: "@chat.reply" }, async ({ page, open }) => {
  let stops = 0
  await page.route("**/stop", (r) => { stops++; return r.abort() })
  const server = await open("files", { ...inChat, after: "POST /v1/chats/chat-2/messages #2" })
  await expect(answers(page)).toHaveCount(2)
  const tell = (n: number, doing: string, state: string) => server.tell(
    { kind: "message", message: { id: "late", chat: "chat-2", n, created: 1767704620000, text: "And this?", from: "person", files: [{ id: "11111111-1111-4111-8111-111111111111", name: "plan.txt", type: null, size: 9_300_000, state }] } } as never,
    { kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: n + 1, title: "Beans", model: null, created: 1767603900000, active: 1767704620000, doing, ended: "done", read: 1767704620001, answered: 1767604620001 } } as never)
  tell(100, "thinking", "arriving")
  await button(page, "Stop").click()
  await expect(button(page, "Stop")).toHaveAttribute("aria-disabled", "true")
  tell(110, "nothing", "failed")
  await expect(button(page, "Answer without")).toBeVisible()
  tell(120, "thinking", "failed")
  await expect(button(page, "Stop")).not.toHaveAttribute("aria-disabled", "true")
  expect(stops).toBe(0)
})

const made = { signedIn: true, after: "GET /v1/files/file-2/text", path: "/chat/chat-2" }
test("a file or a task that a bot links by its code is a link, if this chat has it", { tag: ["@file.make", "@task.run"] }, async ({ page, open }, { project }) => {
  const server = await open("made-files", made), file = "0afa18c1-1111-4111-8111-111111111111", gone = "1afa18c1-1111-4111-8111-111111111111", task = "2afa18c1-1111-4111-8111-111111111111"
  const say = (id: string, n: number, text: string, did: object[] = []) => server.tell({ kind: "message", message: { id, chat: "chat-2", n, created: 1767704620000 + n, from: "model", model: { account: "stand-in", model: "stand-in" }, state: "done", text, did } } as never)
  say("one", 900, "Here it is.", [{ kind: "made", file, name: "Beds.docx", size: 2000, source: "text" }, { kind: "made", file: gone, name: null, size: 0, source: null }, { kind: "task", task, title: "Count the beds", state: "done" }])
  say("two", 901, "[Get **it**](f-0afa18c1), [the old one](f-1afa18c1), [not mine](f-3afa18c1), [the count](t-2afa18c1), [no task](t-0afa18c1) and `[code](f-0afa18c1)`.")
  const last = answers(page).last()
  await expect(last.getByRole("link")).toHaveText(["Get it", "the count"])
  await expect(last).toContainText("the old one, not mine, the count, no task and [code](f-0afa18c1).")
  const got = last.getByRole("link", { name: "Get it" })
  await expect(got).toHaveAttribute("href", `/v1/files/${file}/content`)
  await expect(got).toHaveAttribute("download", "Beds.docx")
  await last.getByRole("link", { name: "the count" }).click()
  if (project.name === "phone") await expect(page).toHaveURL(new RegExp(`/chat/${task}$`))
  else await expect(page.getByRole("complementary", { name: "Task" }).getByRole("link", { name: "Open it in a tab" })).toHaveAttribute("href", new RegExp(`/chat/${task}$`))
})
test("what a bot made opens without being saved, with its versions, and can be saved", { tag: "@file.make" }, async ({ page, open }) => {
  await open("made-files", made)
  const card = (name: string) => chat(page).getByRole("listitem").filter({ hasText: name })
  await expect(card("Garden plan.docx")).toHaveCount(2)
  await expect(card("Garden plan.docx").first()).toContainText("There is a newer version")
  await expect(card("Garden plan.docx").last()).not.toContainText("newer")
  await expect(card("Garden plan.docx").last().getByRole("link", { name: "Download Garden plan.docx" })).toHaveAttribute("href", /^\/v1\/files\/file-\d\/content$/)

  // By keyboard alone: it opens, another version is chosen, and Escape goes back to where one was.
  const opener = button(page, "Open Garden plan.docx").last(), shown = page.getByRole("dialog", { name: "Garden plan.docx" })
  await opener.focus()
  await page.keyboard.press("Enter")
  await expect(shown.getByRole("heading", { name: "Garden 2027" })).toBeVisible()
  await expect(shown).toContainText("Water")
  await shown.getByLabel("Version").selectOption({ index: 1 })
  await expect(shown).not.toContainText("Water")
  await expect(shown.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/v1/files/file-1/content")
  await page.goBack()
  await expect(shown).toHaveCount(0)
  await page.goForward()
  await expect(shown.getByRole("heading", { name: "Garden 2027" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(shown).toHaveCount(0)
  await expect(opener).toBeFocused()

  await button(page, "Open Costs.xlsx").click()
  await expect(page.getByRole("dialog").getByRole("row").last()).toContainText("Total€30.30")

  // Deleted on another device meanwhile: what was kept of it here doesn't show any more.
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.route(/\/v1\/files\/file-\d+$/, (r) => r.fulfill({ status: 404, json: { error: "not found" } }))
  await button(page, "Open Costs.xlsx").click()
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText("This file was deleted.")
  await expect(page.getByRole("dialog").getByRole("row")).toHaveCount(0)
})
test("the page of all files has those that a bot made, and once one is deleted its card says so", { tag: "@file.make" }, async ({ page, open }) => {
  await open("made-files", { ...made, path: "/files" })
  const row = page.getByRole("list", { name: "Your files" }).getByRole("listitem").filter({ has: page.getByText("Garden plan.docx", { exact: true }) })
  await expect(row).toContainText("made by a bot, 2 versions")
  await button(page, "Delete Garden plan.docx").click()
  await expect(row).toContainText("Delete this file, all 2 versions of it?")
  await button(page, "Delete it").click()
  await expect(row).toHaveCount(0)
})

test("one tap gives a file to another bot, and takes it back", { tag: "@file.read" }, async ({ page, open }) => {
  const server = await open("given-files", { signedIn: true, after: "POST /v1/chats/chat-3/messages", path: "/files" })
  const row = page.getByRole("list", { name: "Your files" }).getByRole("listitem").filter({ has: page.getByText("Rent.md", { exact: true }) }).first(), bots = button(page, "Bots that can read Rent.md")
  await bots.click()
  const own = row.getByRole("switch", { name: "Fenir" }), moss = row.getByRole("switch", { name: "Moss" })
  await expect(own).toBeChecked()
  await expect(own).toHaveAttribute("aria-disabled", "true")
  await expect(moss).not.toBeChecked()
  await moss.click()
  await expect(moss).toBeChecked()
  await moss.click()
  await expect(moss).not.toBeChecked()
  expect(server.asked.filter((a) => a.includes("/bots/"))).toEqual([expect.stringMatching(/^PUT .*\/bots\/bot-2$/), expect.stringMatching(/^DELETE .*\/bots\/bot-2$/)])
  // A second tap while the first is on its way counts too. In a search it is the same.
  const kept = async () => (await page.evaluate(() => JSON.parse(localStorage.getItem("fenir.files")!)) as { files: KeptFile[] }).files.find((f) => f.name === "Rent.md")!
  await expect.poll(async () => (await kept()).bots.length).toBe(1) // what was taken back is answered
  const asked: string[] = [], rent = await kept()
  let given = rent.bots
  await page.route(/\/v1\/files(\?words=|\/[^/]+\/bots\/)/, async (r) => {
    const how = r.request().method(), file = () => ({ ...rent, bots: given })
    if (how === "GET") return r.fulfill({ json: { files: [file()], next: null } })
    asked.push(how)
    await new Promise((done) => setTimeout(done, 300))
    given = how === "PUT" ? [...rent.bots, { id: "bot-2", given: true }] : rent.bots
    return r.fulfill({ json: { file: file() } })
  })
  await page.getByRole("searchbox", { name: "Search your files by name" }).fill("Rent")
  await expect(moss).not.toBeChecked()
  await moss.click()
  await expect(moss).toBeChecked()
  await moss.click()
  await expect(moss).not.toBeChecked()
  await expect.poll(() => asked).toEqual(["PUT", "DELETE"])
  await expect(moss).not.toBeChecked()
  await bots.click()
  await expect(moss).toBeHidden()
})

test("when a browser can’t play one, nothing below or above it moves", { tag: "@file.play" }, async ({ page, open }) => {
  const server = await open("files", inChat), gate = Promise.withResolvers<void>(), heights = () => chat(page).locator(".plays").evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().height)))
  await recordings.say(page, server)
  await page.route("**/v1/files/clip-*/content", async (r) => { await gate.promise; await r.fulfill({ body: "nothing that plays" }) })
  await expect(chat(page).locator(".plays")).toHaveCount(3)
  const before = await heights()
  gate.resolve()
  await expect(chat(page).getByText("This browser couldn’t play it.")).toHaveCount(3)
  expect(await heights()).toEqual(before)
})

test("sound and video play in the chat, one at a time, and what can’t be played says so", { tag: "@file.play" }, async ({ page, open }) => {
  await recordings.say(page, await open("files", inChat))
  const video = chat(page).locator("video").first(), sound = chat(page).locator("audio"), playing = () => page.evaluate(() => [...document.querySelectorAll<HTMLMediaElement>("audio, video")].map((e) => !e.paused))
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(192)
  await expect(video).toHaveAccessibleName("Garden in May.webm")
  await expect(chat(page).getByRole("link", { name: "A note.wav" })).toHaveAttribute("download", "A note.wav")
  await video.evaluate((v: HTMLVideoElement) => { v.muted = true; v.loop = true; return v.play() })
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(.2)
  await sound.evaluate((a: HTMLAudioElement) => { a.muted = true; a.loop = true; return a.play() })
  await expect.poll(playing).toEqual([false, true, false])
  await expect(chat(page).getByText("This browser couldn’t play it.")).toHaveCount(1)
  await expect(button(page, "Try again to play Old camera.avi")).toBeVisible()
})

test("whoever adds a recording reads that the bot can’t hear it where that is off, and a photo goes ahead of a video", { tag: ["@file.play", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("files", inChat)
  const order: string[] = [], names = new Map<string, string>(), both = Promise.withResolvers<void>()
  await page.route("**/v1/hearing", (r) => r.fulfill({ json: { on: false, languages: ["en"], mine: [] } }))
  server.tell({ kind: "changed", what: "files" })
  await page.route("**/v1/files", async (r) => { const b = r.request().postDataJSON(); names.set(b.id, b.name); await r.fulfill({ json: { file: { ...b, type: null, has: 0, created: 1, state: "arriving", chats: [] } } }) })
  await page.route("**/bytes?at=*", async (r) => {
    const id = /files\/([^/]+)/.exec(r.request().url())![1]!, at = Number(new URL(r.request().url()).searchParams.get("at")), n = r.request().postDataBuffer()!.length, name = names.get(id)!, size = name === "garden.txt" ? garden.buffer.length : film.length
    order.push(name)
    await both.promise
    await r.fulfill({ json: { file: { id, name, type: null, size, has: at + n, created: 1, state: at + n === size ? "reading" : "arriving", chats: [] } } })
  })
  const film = Buffer.concat([clip("clip.webm"), Buffer.alloc(3 * 2 ** 20)])
  await add(page, { name: "film.webm", mimeType: "video/webm", buffer: film })
  await expect(page.getByText("Writing out recordings is turned off on this Fenir, so Fenir only gets the name of this one.")).toBeVisible()
  await expect.poll(() => order).toEqual(["film.webm"])
  await add(page, garden)
  await expect(added(page).getByRole("listitem")).toHaveCount(2)
  both.resolve()
  await expect.poll(() => order.slice(0, 3)).toEqual(["film.webm", "garden.txt", "film.webm"])
})
