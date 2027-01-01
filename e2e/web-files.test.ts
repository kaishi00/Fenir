// Ana adds files in a real browser, on a connection that breaks and with the app closed in between, and the real server keeps them.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { test } from "node:test"
import { parseModels, type AddedFile } from "@fenir/protocol"
import { answers, asked, expect, home, house, write, type Page } from "./house.ts"
import { painted } from "./paint.ts"
import { provider } from "./provider.ts"

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true })
const add = (page: Page, ...files: { name: string; text: string }[]) => page.locator("input[type=file]").setInputFiles(files.map(({ name, text }) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) })))
const chat = (page: Page) => page.getByRole("region", { name: "Chat" })

test("Ana sends a file while it still goes, closes the app, and it arrives whole and is answered once", { tags: ["file.add", "file.read"] }, async (t) => {
  const p = await provider()
  t.after(() => p.close())
  const h = await house(t), client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  await h.bot((await client.ok("GET", "/v1/me")).person, "Kiki")
  let page = await h.enter("Ana")
  const context = page.context(), garden = `The key to the shed is under the third pot.\n${"Beans like it warm.\n".repeat(30_000)}`
  // Every second piece breaks off, and none is fast.
  let n = 0, open = true
  await context.route("**/bytes?at=*", async (r) => { await new Promise((go) => setTimeout(go, 150)); if (!open || ++n % 2 === 0) return r.abort("connectionreset").catch(() => {}); await r.continue().catch(() => {}) })

  await add(page, { name: "garden.txt", text: garden })
  const inBox = page.getByRole("list", { name: "Files that go with it" })
  await expect(inBox).toContainText("garden.txt")
  await expect(inBox).toContainText(/Sending, \d+%/)
  await expect.poll(() => n).toBeGreaterThan(1)
  open = false
  await write(page, "Where is the key?")
  // The message is there at once, on a page that shows how far its file is.
  await expect(chat(page)).toContainText("Where is the key?")
  await expect(chat(page).getByRole("list", { name: "Its file" })).toContainText(/garden\.txt\s*Sending, \d+%/)
  const at = page.url().split("/").at(-1)!
  await expect.poll(async () => (await client.ok("GET", `/v1/chats/${at}/messages`)).messages.length).toBe(1)
  await expect(chat(page)).toContainText("Fenir answers once the file is there.")

  // Closed and opened again, it goes on where it was.
  await page.close()
  open = true
  page = await context.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(h.base)
  await home(page, "Ana")
  const all = async (): Promise<{ from: string; files?: AddedFile[] }[]> => (await client.ok("GET", `/v1/chats/${at}/messages`)).messages
  await expect.poll(async () => (await all()).length, { timeout: 30_000 }).toBe(2)
  await page.goto(`${h.base}/chat/${at}`)
  await expect(answers(page)).toHaveCount(1)
  const link = chat(page).getByRole("link", { name: "garden.txt" })
  const saved = page.waitForEvent("download")
  await link.click()
  assert.equal(fs.readFileSync(await (await saved).path(), "utf8"), garden)
  assert.deepEqual((await all()).map((m) => [m.from, m.files?.map((f) => f.state)]), [["person", ["ready"]], ["model", undefined]])
  assert.deepEqual((await client.ok("GET", "/v1/files")).files.map((f: { name: string; size: number; has: number }) => [f.name, f.size === f.has]), [["garden.txt", true]])
  // And nothing of it stays on this device.
  assert.deepEqual(await page.evaluate(() => new Promise((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { const k = r.result.transaction("saved").objectStore("saved").getAllKeys(); k.onsuccess = () => done((k.result as string[]).filter((x) => /^(file|bytes|unsent) /.test(x))) } })), [])

  // The same bot reads on in another of its chats, and the other bot doesn't find it by itself.
  const read = 'use read {"what":"garden.txt"}'
  await page.goto(`${h.base}/new/${fenir.id}`)
  await write(page, read)
  await expect(answers(page).last()).toContainText("under the third pot")
  const kiki = (await client.ok("GET", "/v1/bots")).bots.find((b: { name: string }) => b.name === "Kiki")
  await client.ok("PATCH", `/v1/bots/${kiki.id}`, { model: fenir.model ?? parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  await page.goto(`${h.base}/new/${kiki.id}`)
  await write(page, 'use read {"what":"garden"}')
  await expect(answers(page).last().getByText(/tokens$/)).toBeVisible()
  await expect(answers(page).last()).not.toContainText("under the third pot")
  // Until Ana names it to that one.
  await write(page, read)
  await expect(answers(page)).toHaveCount(2)
  await expect(answers(page).last()).toContainText("under the third pot")

  // On the page for files it is found and deleted, and the chat still says that it was there.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Files" }).click()
  const files = page.getByRole("list", { name: "Your files" })
  await expect(files.getByRole("listitem")).toHaveCount(1)
  await page.getByRole("searchbox", { name: "Search your files by name" }).fill("roses")
  await expect(page.getByText("No file is called “roses”.")).toBeVisible()
  await page.getByRole("searchbox", { name: "Search your files by name" }).fill("gard")
  await button(page, "Delete garden.txt").click()
  await button(page, "Delete it").click()
  await expect(files.getByRole("listitem")).toHaveCount(0)
  await page.goto(`${h.base}/chat/${at}`)
  await expect(chat(page).getByRole("list", { name: "Its file" })).toContainText(/garden\.txt\s*Deleted/)
  assert.equal((await asked(page, "GET", "/v1/files")).answer.files.length, 0)
})

test("Ana sends a photo on a slow connection: it shows at once, is there once, and the model gets a small copy of it", { tags: ["file.add", "file.read"] }, async (t) => {
  const p = await provider()
  t.after(() => p.close())
  const h = await house(t), client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  let page = await h.enter("Ana"), open = true, n = 0
  const context = page.context(), photo = painted(2400, 1800)
  // Only the first piece goes, so that the copy, or some of the picture, is still missing.
  await context.route("**/bytes?at=*", async (r) => { await new Promise((go) => setTimeout(go, 200)); if (!open) return r.abort("connectionreset").catch(() => {}); if (!n++) open = false; await r.continue().catch(() => {}) })
  await page.locator("input[type=file]").setInputFiles({ name: "bean.png", mimeType: "image/png", buffer: photo })
  await expect.poll(() => n).toBeGreaterThan(0)
  await write(page, "What is this?")
  const picture = () => button(page, "Open bean.png").locator("img")
  await expect(picture()).toBeVisible({ timeout: 1000 })
  const at = page.url().split("/").at(-1)!, all = async (): Promise<{ from: string; files?: AddedFile[] }[]> => (await client.ok("GET", `/v1/chats/${at}/messages`)).messages
  await expect.poll(async () => (await all()).length).toBe(1)

  await page.close()
  open = true
  page = await context.newPage()
  page.setDefaultTimeout(10_000)
  await page.goto(`${h.base}/chat/${at}`)
  await expect(picture()).toBeVisible()
  await expect(answers(page)).toHaveCount(1, { timeout: 30_000 })
  await expect.poll(async () => (await all()).map((m) => [m.from, m.files?.map((f) => [f.state, "wide" in f && f.wide])])).toEqual([["person", [["ready", 1600]]], ["model", undefined]])
  assert.deepEqual((await client.ok("GET", "/v1/files")).files.map((f: { name: string; size: number }) => [f.name, f.size]), [["bean.png", photo.length]])

  // The model got the picture once, as a JPEG that is smaller than the photo.
  const sent = () => p.asked.map((a) => /data:image\/jpeg;base64,([^"]+)"/.exec(JSON.stringify(a.body))?.[1]).filter(Boolean)
  await expect.poll(() => sent().length).toBe(1)
  const got = sent()
  assert.equal(got.length, 1)
  assert.equal(Buffer.from(got[0]!, "base64").subarray(0, 3).toString("hex"), "ffd8ff")

  // Another device gets the copy, and the photo itself only for saving it.
  const other = await h.enter("Ana")
  await other.goto(`${h.base}/chat/${at}`)
  const there = button(other, "Open bean.png")
  await expect(there.locator("img")).toBeVisible()
  await there.click()
  const saved = other.waitForEvent("download")
  await other.getByRole("dialog", { name: "bean.png" }).getByRole("link", { name: "Download" }).click()
  assert.equal(Buffer.compare(fs.readFileSync(await (await saved).path()), photo), 0)
})
