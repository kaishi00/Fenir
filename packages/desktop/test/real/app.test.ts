// The real app, with a real server behind it. It needs Electron's program, which a plain install doesn't get:
//   node packages/desktop/node_modules/electron/install.js
import assert from "node:assert/strict"
import { once } from "node:events"
import type { Server as Web } from "node:http"
import http from "node:http"
import type { AddressInfo } from "node:net"
import { createRequire } from "node:module"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { _electron, expect, type ElectronApplication, type Page } from "@playwright/test"
import { openPeople } from "../../../server/src/people.ts"
import { serve } from "../../../server/src/routes.ts"
import { openServer } from "../../../server/src/storage.ts"
import { folder } from "../../../runner/test/helpers.ts"

const main = path.join(import.meta.dirname, "..", ".."), password = "a password of Ana's"
const program = createRequire(import.meta.url)("electron") as unknown as string

async function fenir(t: TestContext) {
  const server = openServer(folder(t)), people = openPeople(server), f = { web: undefined as Web | undefined, port: 0, get at() { return `localhost:${f.port}` }, start, stop }
  await people.setUp(people.setUpCode()!, "Ana", password, "The start")
  async function start(): Promise<void> {
    f.web = serve(server, { people, web: path.join(main, "..", "web", "dist") })
    f.web.listen(f.port, "127.0.0.1")
    await once(f.web, "listening")
    f.port = (f.web.address() as AddressInfo).port
  }
  async function stop(): Promise<void> { const gone = once(f.web!, "close"); f.web!.close(); f.web!.closeAllConnections(); await gone }
  await start()
  t.after(async () => { await stop().catch(() => {}); server.close() })
  return f
}
/** `opened`: what it gave to the computer's own browser. */
async function start(t: TestContext, kept: string): Promise<{ app: ElectronApplication; page: Page; opened(): Promise<string[]> }> {
  const app = await _electron.launch({ executablePath: program, args: [main], env: { ...process.env as Record<string, string>, FENIR_APP_FOLDER: kept } })
  t.after(() => app.close().catch(() => {}))
  const page = await app.firstWindow()
  page.setDefaultTimeout(15_000)
  await app.evaluate(({ shell }) => { const all: string[] = (globalThis as any).opened = []; shell.openExternal = async (u) => { all.push(u) } })
  return { app, page, opened: () => app.evaluate(() => (globalThis as any).opened) }
}
const windows = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()))
async function connect(page: Page, at: string): Promise<void> { await page.getByLabel("Address").fill(at); await page.getByRole("button", { name: "Connect" }).click() }
async function signIn(page: Page): Promise<void> {
  await page.getByLabel("Name").fill("Ana")
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("link", { name: "Chats" }).first()).toBeVisible()
}

test("it finds the person's Fenir, shows their chats, and goes on without its window", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t)
  let { app, page } = await start(t, kept)
  await connect(page, "localhost:1")
  await expect(page.getByRole("alert")).toContainText("There’s no Fenir at localhost:1")
  await connect(page, f.at)
  await signIn(page)
  await page.evaluate(() => { (globalThis as any).same = true })

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(() => windows(app)).toEqual([false])
  assert.equal(await page.evaluate(async () => (await fetch("/v1/house")).ok), true, "it can't reach Fenir with its window closed")
  await app.evaluate(({ app }) => { app.emit("second-instance") })
  await expect.poll(() => windows(app)).toEqual([true])
  assert.equal(await page.evaluate(() => (globalThis as any).same), true, "the page isn't the same one")

  await app.evaluate(({ app }) => app.quit()).catch(() => {})
  ;({ app, page } = await start(t, kept))
  await expect(page.getByRole("link", { name: "Chats" }).first()).toBeVisible()
})

test("when Fenir doesn't answer it says so, and opens by itself once it does", { tags: ["desktop.open"] }, async (t) => {
  const f = await fenir(t), kept = folder(t), one = await start(t, kept)
  await connect(one.page, f.at)
  await expect(one.page.getByLabel("Name")).toBeVisible()
  await one.app.evaluate(({ app }) => app.quit()).catch(() => {})
  await f.stop()
  const { page } = await start(t, kept)
  // The web app keeps itself for when there's no connection, so either it or the app says it.
  await expect(page.getByText(/doesn’t answer|no connection/i).first()).toBeVisible()
  await f.start()
  await expect(page.getByLabel("Name")).toBeVisible({ timeout: 20_000 })
})

test("only Fenir's pages open in the app, and no page gets at the computer", { tags: ["desktop.own"] }, async (t) => {
  const f = await fenir(t), { app, page, opened } = await start(t, folder(t))
  const other = http.createServer((_, res) => res.end("<h1>Another site</h1>")).listen(0, "127.0.0.1")
  await once(other, "listening")
  t.after(() => { other.close(); other.closeAllConnections() })
  const there = `http://127.0.0.1:${(other.address() as AddressInfo).port}/`
  await connect(page, f.at)
  await expect(page.getByLabel("Name")).toBeVisible()
  assert.deepEqual(await page.evaluate(() => [typeof (globalThis as any).fenir, typeof (globalThis as any).require, typeof (globalThis as any).process]), ["undefined", "undefined", "undefined"])

  await page.evaluate((u) => { location.href = u }, there)
  await expect.poll(opened).toEqual([there])
  await page.evaluate((u) => { window.open(u); window.open("file:///etc/passwd"); location.href = "file:///etc/passwd" }, `${there}two`)
  await expect.poll(opened).toEqual([there, `${there}two`])
  assert.equal(new URL(page.url()).host, f.at)
  assert.equal((await windows(app)).length, 1)
})
