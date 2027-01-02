// What someone notices of a slow connection, or of none.
import { answers, atHome, box, button, chat, expect, listens, lists, password, says, secret, sent, settings, tab, test, write } from "./app.ts"

const inChat = { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }
const saved = (page: import("@playwright/test").Page) => page.evaluate(() => new Promise<unknown[]>((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { if (!r.result.objectStoreNames.contains("saved")) return done([]); const k = r.result.transaction("saved").objectStore("saved").getAllKeys(); k.onsuccess = () => { r.result.close(); done(k.result) } } }))
const isSaved = async (page: import("@playwright/test").Page) => expect.poll(() => saved(page)).toContain("chat chat-2")

test("the saved copy is there at once with a server that takes 3 seconds, and what changed follows", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toContainText("Hello Ana")
  await isSaved(page)
  server.slowMs = 3000
  await page.reload({ waitUntil: "commit" })
  await expect(answers(page)).toContainText("Hello Ana", { timeout: 1500 })
  await expect(page.getByText("Loading")).toHaveCount(0)
  // From one chat to another: what was clicked is in the next picture.
  const ms = (name: RegExp, shows: string) => page.evaluate(async ([name, shows]) => {
    const link = [...document.querySelectorAll<HTMLElement>("a.pick")].find((a) => new RegExp(name!).test(a.textContent!) && a.offsetParent)!, from = performance.now()
    link.click()
    while (!document.querySelector("main h1")!.textContent!.includes(shows!)) await new Promise(requestAnimationFrame)
    return performance.now() - from
  }, [name.source, shows])
  await lists(page)
  expect(await ms(/^Fenir/, "Fenir")).toBeLessThan(100)
  await expect(answers(page)).toHaveCount(0) // never the last chat's messages under this one's name
  server.tell({ kind: "chat", chat: { id: "chat-2", bot: "bot-1", kind: "session", n: 80, title: "Renamed elsewhere", model: null, created: 1767603960000, active: 1767604020000, doing: "nothing", ended: null, read: 0, answered: null } })
  await expect((await lists(page)).getByRole("link", { name: /Renamed elsewhere/ })).toBeVisible({ timeout: 8000 })
})

test("a list of the settings that an older version of this app saved in another shape leaves the others as they are", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  await open("sign-in", { signedIn: true, path: "/settings/account" })
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("fenir.lists") ?? "{}").devices?.length)).toBeGreaterThan(0)
  await page.evaluate(() => { const all = JSON.parse(localStorage.getItem("fenir.lists")!); localStorage.setItem("fenir.lists", JSON.stringify({ ...all, space: [] })) })
  await page.route("**/v1/**", (r) => r.abort())
  await page.reload()
  await expect(page.getByText("This device")).toBeVisible()
})
test("a message is in the chat at once, waits without a connection, and arrives once", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, after: "PATCH /v1/chats/chat-2" })
  await expect(answers(page)).toHaveCount(1)
  // The server has it only once both were seen, so neither can come from its answer.
  const seen = Promise.withResolvers<void>()
  await page.route("**/v1/chats/chat-2/messages", async (r) => { await seen.promise; await r.fallback() })
  await write(page, "And again?")
  await expect(chat(page).getByText("And again?").first()).toBeVisible()
  await expect(chat(page).getByText("Sending")).toBeVisible()
  expect(server.asked).not.toContain("POST /v1/chats/chat-2/messages")
  seen.resolve()
  await expect(answers(page)).toHaveCount(2)
  expect(server.asked.filter((a) => a === "POST /v1/chats/chat-2/messages")).toHaveLength(1)
  expect(server.zones).toEqual([await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)]) // so the model knows which day it is there
})

test("a message that waits can be taken back, and what was written since stays", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, after: "PATCH /v1/chats/chat-2" })
  await expect(answers(page)).toHaveCount(1)
  server.gone = true
  server.cut()
  await expect(page.getByText(/^No connection/).first()).toBeVisible({ timeout: 6000 })
  await write(page, "And again?")
  await expect(chat(page).getByText("Waits for the connection")).toBeVisible()
  await box(page).fill("Something else")
  await button(page, "Stop").click()
  await expect(box(page)).toHaveValue("And again?\n\nSomething else")
  await expect(chat(page).getByText("And again?")).toHaveCount(0)
  expect(server.asked.filter((a) => a.startsWith("POST"))).toEqual([])
})

test("models that change while they are on their way are asked for once more", async ({ page, open }) => {
  let asked = 0, go = () => {}
  await page.route("**/v1/models", async (r) => { if (++asked === 1) await new Promise<void>((done) => { go = done }); await r.fallback() })
  const server = await open("first-chat", inChat)
  await expect.poll(() => asked).toBe(1)
  server.tell({ kind: "changed", what: "models" })
  await page.waitForTimeout(200)
  expect(asked).toBe(1)
  go()
  await expect.poll(() => asked).toBe(2)
})

test("one whose answer was lost is asked for again with the same id, and is there once", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, after: "PATCH /v1/chats/chat-2", byHand: true })
  await expect(answers(page)).toHaveCount(1)
  server.lost = ["POST .*"]
  await write(page, "And again?")
  await expect(chat(page).getByText("Checking whether it arrived")).toBeVisible()
  await page.reload()
  await expect(chat(page).getByText("Checking whether it arrived")).toBeVisible() // it is kept over a reload too
  server.lost = []
  await expect(chat(page).getByText("Checking")).toHaveCount(0, { timeout: 12_000 })
  while (server.next());
  await expect(answers(page)).toHaveCount(2)
  await expect(chat(page).locator(".said")).toHaveCount(2)
  expect(server.unknown).toEqual([])
})

test("a lost connection stays quiet for 3 seconds, keeps everything, and catches up", { tag: "@chat.reconnect" }, async ({ page, open }) => {
  const server = await open("answer-in-pieces", { signedIn: true, after: "POST /v1/chats", byHand: true, path: "/chat/chat-2" })
  await write(page, "slow Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await says(server)
  await expect(answers(page)).toContainText("Once")
  server.down = true
  const from = Date.now()
  server.next() // the answer goes on without us
  await expect(page.getByText("No connection to Fenir.")).toBeVisible()
  expect(Date.now() - from).toBeGreaterThan(2500)
  await expect(answers(page)).toContainText("The answer goes on")
  await write(page, "say And then?")
  await expect(chat(page).getByText("Waits for the connection")).toBeVisible()
  server.down = false
  await expect(page.getByText("No connection to Fenir.")).toHaveCount(0, { timeout: 15_000 })
  await sent(server, 2)
  while (server.next());
  await expect(answers(page)).toHaveCount(2)
  await expect(answers(page).first()).toContainText("Once there was a wolf who counted to ten, slowly: é, 😀, three.")
  await expect(chat(page).locator(".said")).toHaveCount(2)
})

test("what someone is writing outlives a reload, and stays with its chat", async ({ page, open }) => {
  await open("first-chat", inChat)
  await box(page).fill("half a thought")
  await page.reload()
  await expect(box(page)).toHaveValue("half a thought")
  await (await lists(page)).getByRole("link", { name: /^Fenir/ }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Fenir" })).toBeVisible()
  await expect(box(page)).toHaveValue("")
  await page.goBack()
  if (test.info().project.name === "phone") await page.goBack()
  await expect(box(page)).toHaveValue("half a thought")
})

test("what is on the screen is asked for before the lists and the models", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toContainText("Hello Ana")
  await expect.poll(() => server.asked).toContain("GET /v1/models")
  const at = (what: string) => server.asked.indexOf(what)
  expect(at("GET /v1/chats/chat-2/messages")).toBeLessThan(at("GET /v1/chats"))
  expect(at("GET /v1/chats")).toBeLessThan(at("GET /v1/models"))
  expect(server.asked.filter((a) => a.endsWith("/messages"))).toHaveLength(1)
})

test("an app at rest asks for nothing, and one that hears nothing for 45 seconds connects again", async ({ page, open }) => {
  await page.clock.install()
  const server = await open("first-chat", inChat)
  await expect(answers(page)).toContainText("Hello Ana")
  await expect.poll(() => server.asked).toContain("GET /v1/models")
  await expect.poll(() => server.asked).toContain("PUT /v1/chats/chat-2/read") // the answer on the screen, once
  await expect.poll(() => server.asked).toContain("GET /v1/chats") // it asks for the list once it is connected
  // What is told comes in order. So once it asks for the models again, it also took the beginning of the updates, by which it asks for some things a second time. At rest is when nothing more came for a second after that. The app's own clock goes on only a little at each look, however slow this computer is, since it connects again 45 seconds after the last thing it was told
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000)
  const models = () => server.asked.filter((a) => a === "GET /v1/models").length, asked = models()
  server.tell({ kind: "changed", what: "models" })
  await expect.poll(async () => { await page.clock.runFor(50); return models() }).toBeGreaterThan(asked)
  let last = -1
  await expect.poll(async () => { await page.clock.runFor(50); const more = server.asked.length !== last; last = server.asked.length; return more }, { intervals: [1000] }).toBe(false)
  const before = server.asked.length
  await page.clock.runFor(38_000)
  expect(server.asked.slice(before)).toEqual([])
  await page.clock.runFor(8000)
  await expect.poll(() => server.asked.slice(before)).toContain("GET /v1/updates")
  await expect(page.getByText("No connection")).toHaveCount(0)
})

test("a copy that can't be read is loaded again", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  await open("first-chat", inChat)
  await isSaved(page)
  await page.evaluate(() => new Promise<void>((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { const t = r.result.transaction("saved", "readwrite"); t.objectStore("saved").put({ bots: 3, chats: { x: {} } }, "head"); t.objectStore("saved").put("no", "chat chat-2"); t.oncomplete = () => { r.result.close(); done() } } }))
  await page.reload()
  await expect(answers(page)).toContainText("Hello Ana")
})

test("nothing of someone is left for the next person", { tag: "@account.end-session" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, path: "/chat/chat-2" })
  await isSaved(page)
  server.end()
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByText("This device was signed out.")).toBeVisible()
  await expect.poll(() => saved(page)).toEqual([])
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(["fenir.names"])
})

test("the connection log says how long things took, and no word of a chat", async ({ page, open, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open("first-chat", inChat)
  await expect(answers(page)).toContainText("Hello Ana")
  await page.reload()
  await expect(answers(page)).toContainText("Hello Ana")
  if (test.info().project.name === "phone") await button(page, "Back to the chats").or(page.getByRole("link", { name: "Back to the chats" })).click()
  await settings(page).click()
  await tab(page, "Devices").click()
  await button(page, "Copy the connection log").click()
  await expect(page.getByText("Copied")).toBeVisible()
  const log = await page.evaluate(() => navigator.clipboard.readText())
  expect(log).toContain('"connection"')
  expect(log).not.toMatch(/Hello|chat-2|person-1/)
})

test("copying works on a page without HTTPS too, as in most homes", async ({ page, open, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }))
  await open("first-chat", { ...inChat, path: "/settings/account" })
  await button(page, "Copy the connection log").click()
  await expect(page.getByText("Copied", { exact: true })).toBeVisible()
  await expect(button(page, "Copy the connection log")).toBeFocused()
  await page.evaluate(() => { delete (navigator as { clipboard?: unknown }).clipboard })
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^\{/)
})

test("one can write in a chat that is still loading", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const server = await open("first-chat", { ...inChat, after: "PATCH /v1/chats/chat-2", path: "/" })
  await expect(page.getByRole("heading", { name: atHome })).toBeVisible()
  await page.evaluate(() => new Promise<void>((done) => { const r = indexedDB.deleteDatabase("fenir"); r.onsuccess = r.onblocked = () => done() }))
  server.slowMs = 1200
  await page.goto(`${server.url}/chat/chat-2`)
  await write(page, "And again?")
  await expect(chat(page).getByText("And again?").first()).toBeVisible({ timeout: 500 })
  await expect(answers(page)).toHaveCount(2, { timeout: 12_000 })
  await expect(chat(page).locator(".said")).toHaveCount(2)
})

test("what was said before is there too when one's own message was faster", { tag: "@app.slow-connection" }, async ({ page, open }) => {
  const before = Promise.withResolvers<void>()
  await page.route("**/v1/chats/chat-2/messages", async (r) => { if (r.request().method() === "GET") await before.promise; await r.fallback() })
  const server = await open("first-chat", { ...inChat, after: "PATCH /v1/chats/chat-2" })
  await listens(server) // or the answer comes with what was said before, which is held back here
  await write(page, "And again?")
  await expect(answers(page)).toHaveText([/And again\?/])
  before.resolve()
  await expect(answers(page)).toHaveText([/Hello Ana/, /And again\?/])
  await expect(chat(page).locator(".said")).toHaveCount(2)
  await expect(button(page, "Earlier messages")).toHaveCount(0)
})

/** As if an app that doesn't know files yet had saved what is on this device. */
const leaveOut = (page: import("@playwright/test").Page) => page.evaluate(() => new Promise<void>((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => {
  const t = r.result.transaction("saved", "readwrite"), s = t.objectStore("saved"), head = s.get("head"), all = s.get("chat chat-2")
  head.onsuccess = () => { delete head.result.by; s.put(head.result, "head") }
  all.onsuccess = () => s.put(all.result.map(({ files: _, did: __, ...m }: any) => m), "chat chat-2")
  t.oncomplete = () => { r.result.close(); done() }
} }))
for (const [of, after, role, name] of [["files", "POST /v1/chats/chat-2/messages", "link", "garden.txt"], ["made-files", "GET /v1/files/file-2/text", "button", "Open Garden plan.docx"]] as const) test(`what an older version of the app left out of its saved copy comes back by itself: ${of}`, { tag: "@app.saved-copy" }, async ({ page, open }) => {
  const server = await open(of, { signedIn: true, after, path: "/chat/chat-2" }), its = chat(page).getByRole(role, { name })
  await expect(its.first()).toBeVisible()
  await isSaved(page)
  await page.waitForTimeout(1500) // it saves once a second
  await leaveOut(page)
  server.slowMs = 1000
  await page.reload({ waitUntil: "commit" })
  await expect(answers(page).first()).toBeVisible({ timeout: 900 }) // the copy is still what shows first
  await expect(its).toHaveCount(0)
  await expect(its.first()).toBeVisible()
})
test("what an older version left out also comes back in a chat that is opened only later", { tag: "@app.saved-copy" }, async ({ page, open }) => {
  const server = await open("files", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }), its = chat(page).getByRole("link", { name: "garden.txt" })
  await expect(its.first()).toBeVisible()
  await isSaved(page)
  await page.waitForTimeout(1500)
  await page.goto(`${server.url}/settings/account`)
  await page.waitForTimeout(2500) // what this page still had to save itself
  await leaveOut(page)
  await page.reload()
  await expect.poll(() => page.evaluate(() => new Promise((done) => { const r = indexedDB.open("fenir"); r.onsuccess = () => { const head = r.result.transaction("saved").objectStore("saved").get("head"); head.onsuccess = () => { r.result.close(); done(typeof head.result.by) } } }))).toBe("string") // this version has saved it
  await page.goto(`${server.url}/chat/chat-2`)
  await expect(answers(page).first()).toBeVisible()
  await expect(its.first()).toBeVisible()
})

/** A new version, until the browser has changed to it, which it does in its own time. */
async function comes(page: import("@playwright/test").Page, server: { newer?: boolean }): Promise<void> {
  test.setTimeout(45_000)
  server.newer = true
  await page.evaluate(async () => {
    navigator.serviceWorker.addEventListener("controllerchange", () => { (window as any).came = true })
    await (await navigator.serviceWorker.getRegistration())!.update()
  })
  await page.waitForFunction(() => (window as any).came, null, { timeout: 25_000 })
}

test.describe("with the app kept on the device", () => {
  test.use({ serviceWorkers: "allow" })
  test("Fenir opens at once when the server takes 3 seconds for everything, and without one", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    await expect(answers(page)).toContainText("Hello Ana")
    await isSaved(page)
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    server.slowMs = server.slowFilesMs = 3000
    await page.reload({ waitUntil: "commit" })
    await expect(answers(page)).toContainText("Hello Ana", { timeout: 1500 })
    server.down = server.gone = true
    await page.reload({ waitUntil: "commit" })
    await expect(answers(page)).toContainText("Hello Ana", { timeout: 1500 })
    expect(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (n) => (await (await caches.open(n)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((p) => p.startsWith("/v1")))).toEqual([])
  })
  for (const busy of [false, true]) test(`an open page moves to a new version of the app${busy ? " once its person goes elsewhere" : " by itself"}`, { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("first-chat", inChat), old = () => page.evaluate(() => (window as any).old === true).catch(() => true)
    await expect(answers(page)).toContainText("Hello Ana")
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.reload()
    await expect(answers(page)).toContainText("Hello Ana")
    await page.evaluate(() => { (window as any).old = true; navigator.serviceWorker.addEventListener("controllerchange", () => { (window as any).came = true }) })
    if (busy) { await box(page).click(); await box(page).pressSequentially("half a thought") }
    await page.waitForTimeout(2500) // it looks for one from then on
    server.newer = true
    server.cut()
    if (busy) {
      await page.waitForFunction(() => (window as any).came)
      await expect(box(page)).toHaveValue("half a thought")
      expect(await old()).toBe(true)
      await (await lists(page)).getByRole("link", { name: /^Fenir/ }).click()
    }
    await expect.poll(old).toBe(false)
    if (busy) await page.goto(`${server.url}/chat/chat-2`)
    await expect(answers(page)).toContainText("Hello Ana")
    if (busy) await expect(box(page)).toHaveValue("half a thought")
  })
  test("the settings say which version this is, and get a newer one at once", async ({ page, open }) => {
    const server = await open("first-chat", { ...inChat, path: "/settings/account" })
    await expect(page.getByText("This is the newest version.")).toBeVisible()
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    const script = (await page.evaluate(() => document.querySelector<HTMLScriptElement>("script[type=module]")!.src)).split("/").at(-1)!
    await expect(page.getByText(`Version ${/-([\w-]{8})\.js$/.exec(script)![1]}`)).toBeVisible()
    server.newer = true
    await page.reload()
    await expect(page.getByText("There’s a newer version.")).toBeVisible()
    await page.evaluate(() => { (window as any).old = true })
    await button(page, "Use the new version").click()
    await expect.poll(() => page.evaluate(() => (window as any).old === true).catch(() => true)).toBe(false)
  })
  test("a page of someone's first visit moves to a new version too", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("first-chat", inChat), old = () => page.evaluate(() => (window as any).old === true).catch(() => true)
    await expect(answers(page)).toContainText("Hello Ana")
    await page.evaluate(() => { (window as any).old = true })
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.waitForTimeout(500)
    expect(await old()).toBe(true) // the first one is no newer than the page
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await expect.poll(old).toBe(false)
  })
  for (const writes of [false, true]) test(`back after ten minutes, a page ${writes ? "with something half written stays as it is" : "moves to a new version"}`, { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer", path: "/coming-up" }), old = () => page.evaluate(() => (window as any).old === true).catch(() => true), words = page.getByLabel("What to remind you of")
    await button(page, "Add a reminder").click()
    if (writes) {
      await words.pressSequentially("Water the")
      // A field that one wrote in later, and that is gone again.
      await page.evaluate(() => { const e = document.body.appendChild(document.createElement("input")); e.dispatchEvent(new Event("input", { bubbles: true })); e.remove() })
    }
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => { (window as any).old = true; navigator.serviceWorker.addEventListener("controllerchange", () => { (window as any).came = true }) })
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await page.waitForFunction(() => (window as any).came)
    const turn = (to: string, later: number) => page.evaluate(([to, later]) => {
      const now = Date.now
      Date.now = () => now() + (later as number)
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => to })
      document.dispatchEvent(new Event("visibilitychange"))
    }, [to, later] as const).catch(() => {}) // it may be loading already
    await turn("hidden", 0)
    await turn("visible", 660_000)
    if (!writes) return expect.poll(old).toBe(false)
    await page.waitForTimeout(1000)
    expect(await old()).toBe(true)
    await expect(words).toHaveValue("Water the")
    await page.getByRole("link", { name: "Home", exact: true }).click()
    await expect.poll(old).toBe(false)
  })
  for (const step of ["first", "set-up", "in"] as const) test(`a new version that came while someone is setting Fenir up opens ${{ first: "after the code", "set-up": "once the server is set up", in: "on coming in" }[step]}`, { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("set-up"), old = () => page.evaluate(() => (window as any).old === true).catch(() => true), note = page.getByText("Fenir was updated, and this page is still the old version.")
    const comes = async () => {
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
      await page.evaluate(() => { (window as any).old = true })
      server.newer = true
      await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
      await expect(note).toBeVisible()
      expect(await old()).toBe(true)
    }
    await page.getByLabel("Set-up code").fill("WRONG-CODE")
    if (step === "first") { await comes(); await button(page, "Continue").click(); return expect.poll(old).toBe(false) }
    await button(page, "Continue").click()
    await page.getByLabel("Name").fill("Ana")
    await secret(page, "Choose a password").fill(password)
    await button(page, "Continue").click()
    await page.getByLabel("Set-up code").fill("code-1")
    await button(page, "Continue").click()
    await secret(page, "Choose a password").fill(password)
    if (step === "set-up") await comes()
    await button(page, "Continue").click()
    if (step === "set-up") return expect.poll(old).toBe(false)
    await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
    await comes()
    await button(page, "Later").click()
    await expect.poll(old).toBe(false)
  })
  test("where a page can’t move to a new version by itself, it says so, and asks before something half written is lost", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("reminders", { signedIn: true, after: "POST /v1/schedules/schedule-2/answer", path: "/coming-up" }), old = () => page.evaluate(() => (window as any).old === true).catch(() => true)
    await button(page, "Add a reminder").click()
    await page.getByLabel("What to remind you of").pressSequentially("Water the")
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => { (window as any).old = true })
    await expect(page.getByText("Fenir was updated")).toHaveCount(0)
    await comes(page, server)
    await button(page, "Load the new version").click()
    await expect(page.getByText("What you haven’t finished on this page would be lost.")).toBeVisible()
    await expect(page.getByLabel("What to remind you of")).toHaveValue("Water the")
    expect(await old()).toBe(true)
    await button(page, "Load it anyway").click()
    await expect.poll(old).toBe(false)
  })
  test("the new version waits for a request that is on its way, and the set-up goes on behind it", { tag: "@app.saved-copy" }, async ({ page, open }) => {
    const server = await open("set-up"), old = () => page.evaluate(() => (window as any).old === true).catch(() => true), answer = Promise.withResolvers<void>()
    await page.getByLabel("Set-up code").fill("WRONG-CODE")
    await button(page, "Continue").click()
    await page.getByLabel("Name").fill("Ana")
    await secret(page, "Choose a password").fill(password)
    await button(page, "Continue").click()
    await page.getByLabel("Set-up code").fill("code-1")
    await button(page, "Continue").click()
    await secret(page, "Choose a password").fill(password)
    server.holds = { ask: "POST /v1/set-up", until: answer.promise }
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => { (window as any).old = true })
    await button(page, "Continue").click()
    await comes(page, server)
    await button(page, "Load the new version").click()
    await expect(button(page, "Loading the new version")).toBeVisible()
    await page.waitForTimeout(300)
    expect(await old()).toBe(true)
    answer.resolve()
    await expect.poll(old).toBe(false)
    await expect(page.getByRole("heading", { name: "What should answer?" })).toBeVisible()
  })
  test("a newer version that already came opens without waiting for another", async ({ page, open }) => {
    const server = await open("first-chat", { ...inChat, path: "/settings/account" })
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.reload()
    await expect(page.getByText("This is the newest version.")).toBeVisible()
    await page.getByRole("heading", { name: "This app" }).click() // someone is busy here, so it doesn't move by itself
    await page.evaluate(() => { (window as any).old = true; navigator.serviceWorker.addEventListener("controllerchange", () => { (window as any).came = true }) })
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await page.waitForFunction(() => (window as any).came)
    await expect(page.getByText("There’s a newer version.")).toBeVisible()
    await button(page, "Use the new version").click()
    await expect.poll(() => page.evaluate(() => (window as any).old === true).catch(() => true)).toBe(false)
  })
})
