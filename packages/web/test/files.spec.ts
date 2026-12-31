// Files: into a message by button, dropping and pasting, on their way with it, and on the page that has them all.
import type { Page } from "@playwright/test"
import { answers, box, button, chat, expect, problem, test, write } from "./app.ts"

const inChat = { signedIn: true, after: "POST /v1/chats", path: "/chat/chat-2" }
const garden = { name: "garden.txt", mimeType: "text/plain", buffer: Buffer.from("Sow the beans from the middle of May.\n".repeat(40)) }
const program = { name: "setup.exe", mimeType: "", buffer: Buffer.from("MZ\0\0\0 a program") }
const add = (page: Page, ...files: (typeof garden)[]) => page.locator("input[type=file]").setInputFiles(files)
const added = (page: Page) => page.getByRole("list", { name: "Files that go with it" })
const sent = (page: Page) => chat(page).getByRole("list", { name: /^Its files?$/ })
const files = (asked: string[]) => asked.filter((a) => a.includes("/files") && !a.startsWith("GET")).map((a) => a.replace(/files\/[0-9a-f-]{36}/, "files/ID"))
/** Lets files go over the page, or puts them in from what was copied. */
const give = (page: Page, how: "drop" | "paste", names: string[], also: { text?: string; size?: number } = {}) => page.evaluate(([how, names, also]) => {
  const data = new DataTransfer(), box = document.querySelector("#message")!
  for (const n of names) data.items.add(new File([new Uint8Array(also.size ?? 5).fill(97)], n))
  if (also.text) data.setData("text/plain", also.text)
  if (how === "drop") { for (const e of ["dragover", "drop"]) document.querySelector("main")!.dispatchEvent(new DragEvent(e, { dataTransfer: data, bubbles: true, cancelable: true })) } else box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
}, [how, names, also] as const)
/** The server takes any file, and never says that it was read. */
const taken = (page: Page) => page.route(/\/v1\/files(\/|$)/, async (r) => {
  const q = r.request(), id = /files\/([^/]+)/.exec(q.url())?.[1], sent = q.method() === "POST" ? q.postDataJSON() : undefined
  if (q.method() === "DELETE") return r.fulfill({ json: {} })
  await r.fulfill({ json: { file: { id: sent?.id ?? id, name: sent?.name ?? "x", type: null, size: sent?.size ?? 5, has: sent ? 0 : 5, created: 1, state: sent ? "arriving" : "reading", chats: [] } } })
})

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
  await open("files", { ...inChat, after: "PUT /v1/files/file-2/bytes?at=0" })
  await add(page, { name: "Shopping list for the weekend and the days after it.md", mimeType: "", buffer: Buffer.from("# Shopping\n\n- Milk\n- Bread\n") })
  await button(page, "Send").click()
  await expect(answers(page)).toHaveCount(2)
  await expect(sent(page).last()).toContainText("Shopping list for the weekend")
})

test("a file that can’t be read says so before it is sent, and can be taken out", async ({ page, open }) => {
  const server = await open("files", { ...inChat, after: "POST /v1/chats/chat-2/messages #1" })
  await page.route("**/v1/files/*", (r) => (r.request().method() === "DELETE" ? r.fulfill({ json: {} }) : r.fallback()))
  await add(page, program)
  await expect(added(page).getByRole("alert")).toContainText("Fenir can't read this kind of file.")
  await write(page, "What is this?")
  await expect(problem(page).filter({ hasText: "Take out “setup.exe” first" })).toBeVisible()
  await expect(box(page)).toHaveValue("What is this?")
  await button(page, "Take out setup.exe").click()
  await expect(added(page)).toHaveCount(0)
  await expect(box(page)).toBeFocused()
  expect(server.asked.filter((a) => a.includes("/messages") && a.startsWith("POST"))).toEqual([])
})

test("files are dropped and pasted, and what doesn’t fit is said", async ({ page, open }) => {
  await open("files", inChat)
  await taken(page)
  await expect(chat(page).getByText("Nothing said yet")).toBeVisible()
  await give(page, "drop", ["one.txt", "two.txt"])
  await give(page, "paste", ["three.png"])
  await expect(added(page).getByRole("listitem")).toHaveCount(3)
  // A table that is copied from an office program comes with a picture of itself, and the text is what one wants.
  await give(page, "paste", ["table.png"], { text: "Beans" })
  await expect(added(page).getByRole("listitem")).toHaveCount(3)
  await give(page, "drop", ["empty.txt"], { size: 0 })
  await expect(problem(page).filter({ hasText: "“empty.txt” is empty." })).toBeVisible()
  await give(page, "drop", ["film.mov"], { size: 25 * 2 ** 20 + 1 })
  await expect(problem(page).filter({ hasText: "“film.mov” is too large. A file can have up to 25 MB." })).toBeVisible()
  await give(page, "drop", Array.from({ length: 9 }, (_, i) => `more ${i}.txt`))
  await expect(added(page).getByRole("listitem")).toHaveCount(10)
  await expect(problem(page).filter({ hasText: "A message can have up to 10 files." })).toBeVisible()
  // Each page has its own, as with what one writes.
  await page.goto(new URL("/", page.url()).href)
  await expect(added(page)).toHaveCount(0)
  await page.goBack()
  await expect(added(page).getByRole("listitem")).toHaveCount(10)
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
  await expect(button(page, "Send")).toBeVisible()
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
})
