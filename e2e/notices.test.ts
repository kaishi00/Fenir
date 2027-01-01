// Notifications with the real server, the real app and its real worker. Only the browser's own service is a stand-in: a
// browser under test has none, so the test carries what the server sent there to the worker itself.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { describe, test, type TestContext } from "node:test"
import type { CDPSession } from "@playwright/test"
import { parseBots, parseModels } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { expect, home, house, type Client, type Page } from "./house.ts"
import { provider } from "./provider.ts"
import { pushService, type Pushed, type subscriber } from "./push.ts"

type Browser = { page: Page; cdp: CDPSession; mine: ReturnType<typeof subscriber>[]; registration: () => string }
/** In its turn, as the app does (notices.ts says why). */
const shown = (page: Page) => page.evaluate(() => navigator.locks.request("fenir.notices", async () => (await (await navigator.serviceWorker.getRegistration())!.getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, silent: n.silent }))))
const settings = async (page: Page) => { await page.getByRole("link", { name: /Settings$/ }).click(); await page.getByRole("link", { name: /^Notifications/ }).click(); await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible() }
const turn = (page: Page) => page.getByRole("switch", { name: "Tell me on this device" })
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function setting(t: TestContext) {
  const [p, service] = await Promise.all([provider(), pushService()])
  t.after(() => Promise.all([p.close(), service.close()]))
  const h = await house(t, "--push-at", service.origin, "--settle", "0.3")
  const ana = await h.owner("Ana")
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await ana.ok("GET", "/v1/models")).models[0]!.ref, fenir = parseBots(await ana.ok("GET", "/v1/bots"))[0]!
  await ana.ok("PATCH", `/v1/bots/${fenir.id}`, { model })
  await ana.listen(t)

  async function browser(): Promise<Browser> {
    const page = await h.browser("computer", { notifications: true }), mine: Browser["mine"] = [], versions = new Map<string, string>()
    await page.context().grantPermissions(["notifications"], { origin: h.base })
    await page.exposeFunction("subscribeThere", () => { const s = service.subscriber(); mine.push(s); return s.subscription })
    // What a browser does with its service. Its subscription outlives the page.
    await page.addInitScript(() => {
      const w = window as unknown as { subscribeThere(): Promise<PushSubscriptionJSON> }, name = "test.subscription"
      const have = () => { const s = localStorage.getItem(name); return s ? { ...JSON.parse(s), toJSON: () => JSON.parse(s), unsubscribe: async () => { localStorage.removeItem(name); return true } } : null }
      PushManager.prototype.getSubscription = async () => have()
      PushManager.prototype.subscribe = async () => { if (!have()) localStorage.setItem(name, JSON.stringify(await w.subscribeThere())); return have() }
    })
    const cdp = await page.context().newCDPSession(page)
    cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => { for (const r of registrations) versions.set(r.scopeURL, r.registrationId) })
    await cdp.send("ServiceWorker.enable")
    await page.goto(h.base)
    return { page, cdp, mine, registration: () => versions.get(`${h.base}/`)! }
  }
  const signIn = async ({ page }: Browser, name: string) => {
    const other = page.getByRole("button", { name: /someone else/i })
    // Until the app knows who is signed in, neither of them is there to look for.
    await expect(other.or(page.getByLabel("Password", { exact: true })).first()).toBeVisible()
    if (await other.isVisible()) await other.click()
    const field = page.getByLabel("Name")
    if (await field.isVisible()) await field.fill(name)
    await page.getByLabel("Password", { exact: true }).fill(`${name}'s own password`)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await home(page, name)
  }
  const turnOn = async ({ page }: Browser) => { await settings(page); await turn(page).click(); await expect(page.getByRole("button", { name: "Send a test" })).toBeVisible(); await expect(turn(page)).toHaveAttribute("aria-checked", "true") }
  /** Brings to the worker what the service got, as the browser does. */
  const deliver = async (b: Browser, push: Pushed) => {
    const to = b.mine.find((s) => s.subscription.endpoint === push.to)!
    await b.cdp.send("ServiceWorker.deliverPushMessage", { origin: h.base, registrationId: b.registration(), data: to.open(push.body) })
  }
  const next = async (n: number) => { await until(`push ${n}`, () => service.got.length >= n); return service.got[n - 1]! }
  const say = async (c: Client, text: string) => { await c.ok("POST", `/v1/chats/${fenir.chat}/messages`, { id: randomUUID(), text }); }
  return { h, service, ana, fenir, browser, signIn, turnOn, deliver, next, say }
}

test("Ana is told of an answer she hasn't read, a second one takes its place, the same one twice shows once, and reading it takes it away", { tags: ["notify.answer"] }, async (t) => {
  const { ana, fenir, browser, signIn, turnOn, deliver, next, say, service } = await setting(t), b = await browser()
  await signIn(b, "Ana")
  await turnOn(b) // she stays there, which reads nothing
  await say(ana, "say Tea is **ready**")
  await deliver(b, await next(1))
  await expect.poll(() => shown(b.page)).toEqual([{ title: "Fenir", body: "Tea is ready", tag: fenir.chat, silent: false }])
  await say(ana, "say And cake")
  await deliver(b, await next(2))
  await expect.poll(() => shown(b.page)).toEqual([{ title: "Fenir", body: "And cake", tag: fenir.chat, silent: false }])
  await deliver(b, await next(2))
  await expect.poll(async () => (await shown(b.page)).map((n) => [n.body, n.silent])).toEqual([["And cake", true]])
  // Without its words, from now on.
  await b.page.getByRole("switch", { name: "Show the beginning of the answer" }).click()
  await expect(b.page.getByRole("switch", { name: "Show the beginning of the answer" })).toHaveAttribute("aria-checked", "false")
  // It shows the choice at once, and the server has it a moment later.
  await expect(b.page.getByRole("switch", { name: "Show the beginning of the answer" })).toHaveAttribute("aria-disabled", "false")
  await say(ana, "say A secret recipe")
  const hidden = await next(3)
  assert.ok(!b.mine[0]!.open(hidden.body).includes("recipe"))
  await deliver(b, hidden)
  await expect.poll(async () => (await shown(b.page)).map((n) => n.body)).toEqual(["New answer"])
  // A tap on it opens the chat in the window that is there, and reading it takes it off the screen.
  const [worker] = b.page.context().serviceWorkers()
  await worker!.evaluate((chat) => (globalThis as unknown as { tapped(chat: string): Promise<void> }).tapped(chat), fenir.chat)
  await expect(b.page.getByRole("region", { name: "Chat" }).getByRole("article").last()).toContainText("A secret recipe")
  await expect.poll(() => shown(b.page)).toEqual([])
  await pause(600)
  assert.equal(service.got.length, 3)
})

test("a test notification arrives, and turning it off ends it", { tags: ["notify.answer"] }, async (t) => {
  const { ana, browser, signIn, turnOn, deliver, next, say, service } = await setting(t), b = await browser()
  await signIn(b, "Ana")
  await turnOn(b)
  await b.page.getByRole("button", { name: "Send a test" }).click()
  await deliver(b, await next(1))
  await expect.poll(async () => (await shown(b.page)).map((n) => n.title)).toEqual(["Fenir"])
  await expect(b.page.getByText("It’s on its way.")).toBeVisible()
  await b.page.reload()
  await expect(turn(b.page)).toHaveAttribute("aria-checked", "true")
  await turn(b.page).click()
  await expect(turn(b.page)).toHaveAttribute("aria-checked", "false")
  await expect.poll(() => shown(b.page)).toEqual([])
  await say(ana, "say Tea")
  await pause(1000)
  assert.equal(service.got.length, 1)
})

test("one that comes late neither covers a newer one, nor shows what was read or hidden by then", { tags: ["notify.answer"] }, async (t) => {
  const { h, ana, fenir, browser, signIn, turnOn, deliver, next, say } = await setting(t), b = await browser(), bodies = async () => (await shown(b.page)).map((n) => n.body)
  await signIn(b, "Ana")
  await turnOn(b)
  await say(ana, "say Older")
  const older = await next(1)
  await say(ana, "say Newer")
  await deliver(b, await next(2))
  await expect.poll(bodies).toEqual(["Newer"])
  await deliver(b, older)
  await pause(500)
  assert.deepEqual(await bodies(), ["Newer"])
  // Hidden from now on, also on the screen and on its way.
  await say(ana, "say Private")
  const words = await next(3)
  assert.match(b.mine[0]!.open(words.body), /Private/)
  await deliver(b, words)
  await expect.poll(bodies).toEqual(["Private"])
  await b.page.getByRole("switch", { name: "Show the beginning of the answer" }).click()
  await expect.poll(bodies).toEqual(["New answer"])
  await deliver(b, words)
  await pause(500)
  assert.deepEqual(await bodies(), ["New answer"])
  // Read on another device, while one is on its way.
  await say(ana, "say Read elsewhere")
  const late = await next(4), { answered } = (await ana.ok("GET", "/v1/chats")).chats.find((c: { id: string }) => c.id === fenir.chat)
  const last = (await ana.ok("GET", `/v1/chats/${fenir.chat}/messages`)).messages.find((m: { created: number; from: string }) => m.from === "model" && m.created === answered)
  await ana.ok("PUT", `/v1/chats/${fenir.chat}/read`, { message: last.id })
  await expect.poll(bodies).toEqual([])
  await deliver(b, late)
  await pause(500)
  assert.deepEqual(await bodies(), [])
  // Another window shows the same, and what is turned off there is off here.
  const other = await b.page.context().newPage()
  await other.goto(`${h.base}/settings/notify`)
  await expect(turn(other)).toHaveAttribute("aria-checked", "true")
  await turn(other).click()
  await expect(turn(b.page)).toHaveAttribute("aria-checked", "false")
})

/** What an iPhone does differently: one with the same tag doesn't take the place of the one before, and none can be taken away in its first 30 seconds, which nobody is told. */
const likeAnIPhone = () => {
  const w = globalThis as unknown as { young: boolean; later: (() => void)[] }, P = ServiceWorkerRegistration.prototype, show = P.showNotification, get = P.getNotifications
  w.young = true
  P.showNotification = function (title, o) { return show.call(this, title, { ...o, tag: `${o!.tag} ${crypto.randomUUID()}` }) }
  P.getNotifications = async function () { return (await get.call(this)).map((n) => ({ title: n.title, body: n.body, tag: n.tag.split(" ")[0], data: n.data, icon: n.icon, silent: n.silent, close: () => { if (!w.young) n.close() } }) as unknown as Notification) }
}
test("on an iPhone, which takes nothing away in its first 30 seconds, what is out of date goes as soon as it can", { tags: ["notify.answer", "household.isolation"] }, async (t) => {
  const { h, ana, fenir, browser, signIn, turnOn, deliver, next, say } = await setting(t), b = await browser(), bodies = async () => (await shown(b.page)).map((n) => n.body).sort()
  await b.page.addInitScript(likeAnIPhone)
  await b.page.clock.install()
  await b.page.goto(h.base)
  await signIn(b, "Ana")
  await turnOn(b)
  const worker = b.page.context().serviceWorkers()[0]!
  await worker.evaluate(likeAnIPhone)
  await worker.evaluate(() => { const w = globalThis as unknown as { later: (() => void)[] }; w.later = []; globalThis.setTimeout = ((f: () => void) => w.later.push(f)) as unknown as typeof setTimeout })
  const old = async (yes: boolean) => { const set = (young: boolean) => { (globalThis as unknown as { young: boolean }).young = young }; await worker.evaluate(set, !yes); await b.page.evaluate(set, !yes) }
  /** The app has set its second try by the first or a later look. */
  const later = async (left: string[]) => { await old(true); await expect.poll(async () => { await b.page.clock.fastForward(32_000); return bodies() }).toEqual(left) }
  const again = () => worker.evaluate(() => { for (const f of (globalThis as unknown as { later: (() => void)[] }).later.splice(0)) f() })
  // A newer answer. Fenir may be closed, so the worker tries again by itself.
  await say(ana, "say One")
  await deliver(b, await next(1))
  await expect.poll(bodies).toEqual(["One"])
  await say(ana, "say Two")
  const two = await next(2)
  await deliver(b, two)
  await expect.poll(bodies).toContain("Two")
  await old(true)
  await again()
  await expect.poll(bodies).toEqual(["Two"])
  // She swipes the newer one away, and the one before is out of date all the same.
  await old(false)
  await say(ana, "say Three")
  await deliver(b, await next(3))
  await expect.poll(bodies).toEqual(["Three", "Two"])
  await old(true)
  await b.page.evaluate(() => navigator.locks.request("fenir.notices", async () => { for (const n of await (await navigator.serviceWorker.getRegistration())!.getNotifications()) if (n.body === "Three") n.close() }))
  await again()
  await expect.poll(bodies).toEqual([])
  await say(ana, "say Four")
  await deliver(b, await next(4))
  await expect.poll(bodies).toEqual(["Four"])
  // Its key couldn't be written down: it still isn't taken for an older one.
  await worker.evaluate(() => { const P = IDBObjectStore.prototype, put = P.put; P.put = function (v, k) { const r = put.call(this, v, k); if (k === "ids") { P.put = put; this.transaction.abort() } return r } })
  await say(ana, "say Five")
  await deliver(b, await next(5)).catch(() => {})
  await expect.poll(bodies).toContain("Five")
  await again()
  await b.page.reload()
  await expect(turn(b.page)).toHaveAttribute("aria-checked", "true")
  await pause(300)
  assert.ok((await bodies()).includes("Five"))
  await old(true)
  await say(ana, "say Six")
  await deliver(b, await next(6))
  await expect.poll(bodies).toEqual(["Six"])
  // Hidden from now on: the words go, and that there is an answer stays.
  await old(false)
  await b.page.getByRole("switch", { name: "Show the beginning of the answer" }).click()
  await expect.poll(bodies).toEqual(["New answer", "Six"])
  await later(["New answer"])
  // Read on another device.
  await old(false)
  const { answered } = (await ana.ok("GET", "/v1/chats")).chats.find((c: { id: string }) => c.id === fenir.chat)
  const last = (await ana.ok("GET", `/v1/chats/${fenir.chat}/messages`)).messages.find((m: { created: number; from: string }) => m.from === "model" && m.created === answered)
  await ana.ok("PUT", `/v1/chats/${fenir.chat}/read`, { message: last.id })
  await pause(500)
  assert.deepEqual(await bodies(), ["New answer"])
  await later([])
  // She signs out, and the page stays open for whoever comes next.
  await old(false)
  await say(ana, "say Seven")
  await deliver(b, await next(7))
  await expect.poll(bodies).toEqual(["New answer"])
  await b.page.getByRole("button", { name: "Sign out", exact: true }).click()
  await expect(b.page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  // The page closes before it could try again.
  await b.page.reload()
  await later([])
})

test("someone who left while the page closed is still forgotten the next time that Fenir opens", { tags: ["notify.answer", "household.isolation"] }, async (t) => {
  const { h, ana, browser, signIn, turnOn, deliver, next, say } = await setting(t), b = await browser()
  await signIn(b, "Ana")
  await turnOn(b)
  await say(ana, "say Ana's secret")
  const held = await next(1)
  // As it is when the page closes before the worker has been told.
  await b.page.evaluate(() => { localStorage.setItem("fenir.notices.over", "1"); localStorage.removeItem("fenir.notices") })
  await b.page.goto(`${h.base}/settings/notify`)
  await expect(turn(b.page)).toHaveAttribute("aria-checked", "false")
  await expect.poll(() => b.page.evaluate(() => localStorage.getItem("fenir.notices.over"))).toBeNull()
  await deliver(b, held)
  await pause(500)
  assert.deepEqual(await shown(b.page), [])
})

describe("a notification for Ana that was still on its way is never shown to whoever has the browser next", { tags: ["notify.answer", "household.isolation"] }, () => {
  type S = Awaited<ReturnType<typeof setting>>
  const signOut = async ({ page }: Browser) => { await page.getByRole("button", { name: "Sign out", exact: true }).click(); await expect(page.getByRole("heading", { name: "Who’s here?" })).toBeVisible() }
  const ways: Record<string, (s: S, b: Browser) => Promise<void>> = {
    "she signs out": async (s, b) => { await signOut(b); await s.signIn(b, "Ben") },
    "Ben follows a link of his without her signing out": async (s, b) => {
      const { code } = await s.ana.ok("POST", "/v1/invites", { name: "Cleo", role: "member" })
      await b.page.goto(`${s.h.base}/join#${code}`)
      await b.page.getByLabel("Choose a password").fill("Cleo's own password")
      await b.page.getByRole("button", { name: "Join", exact: true }).click()
      await home(b.page, "Cleo")
    },
    "her session is ended from another device": async (s, b) => {
      const { devices } = await s.ana.ok("GET", "/v1/devices")
      await s.ana.ok("DELETE", `/v1/devices/${devices.find((d: { device: string }) => /Chrome/.test(d.device)).id}`)
      await expect(b.page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
      await s.signIn(b, "Ben")
    },
    "she signs out without a connection": async (s, b) => {
      await s.h.kill()
      await b.page.getByRole("button", { name: "Sign out", exact: true }).click()
      await expect(b.page.getByText("Notifications are off here already.")).toBeVisible()
    },
  }
  for (const [name, leave] of Object.entries(ways)) test(name, async (t) => {
    const s = await setting(t), b = await s.browser()
    await s.h.join(s.ana, "Ben")
    await s.signIn(b, "Ana")
    await s.turnOn(b)
    await s.say(s.ana, "say One that was shown")
    await s.deliver(b, await s.next(1))
    await expect.poll(async () => (await shown(b.page)).length).toBe(1)
    await s.say(s.ana, "say Ana's secret")
    const held = await s.next(2)
    await leave(s, b)
    assert.deepEqual(await shown(b.page), []) // nor does the one from before stay
    await s.deliver(b, held)
    await pause(700)
    assert.deepEqual(await shown(b.page), [])
    if (name.includes("without a connection")) return
    // Nor once the next person is told things there, whose own do come.
    await s.turnOn(b)
    assert.equal(b.mine.length, 2)
    await s.deliver(b, held)
    await pause(700)
    assert.deepEqual(await shown(b.page), [])
    await b.page.getByRole("button", { name: "Send a test" }).click()
    await s.deliver(b, await s.next(3))
    await expect.poll(async () => (await shown(b.page)).length).toBe(1)
  })
})

test("a notification says what it is in the language of the app, also when the answer is hidden, and in the next language once that is changed", { tags: ["notify.answer", "app.language"] }, async (t) => {
  const { ana, browser, signIn, turnOn, deliver, next, say } = await setting(t), b = await browser()
  await signIn(b, "Ana")
  await turnOn(b)
  // A language that Fenir doesn't have, kept as one is that it has.
  const speak = async (language: string, words: Record<string, string>) => {
    await b.page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await b.page.evaluate(async ({ language, words }) => {
      await (await caches.open((await caches.keys())[0]!)).put(`/words/${language}.json`, new Response(JSON.stringify(words), { headers: { "content-type": "application/json" } }))
      localStorage.setItem("fenir.language", language)
    }, { language, words })
    await b.page.reload()
    await expect(b.page.locator("html")).toHaveAttribute("lang", language)
  }
  await speak("en-XA", { "New answer": "Néw ánswér", "There’s no whole answer. Open the chat to go on.": "Nó whólé ánswér" })
  const hide = b.page.getByRole("switch", { name: "Show the beginning of the answer" })
  await hide.click()
  await expect(hide).toHaveAttribute("aria-checked", "false")
  const body = async () => (await shown(b.page)).map((n) => n.body)
  await say(ana, "say Tea is ready")
  await deliver(b, await next(1))
  await expect.poll(body).toEqual(["Néw ánswér"])
  await say(ana, "fail")
  await deliver(b, await next(2))
  await expect.poll(body).toEqual(["Nó whólé ánswér"])
  await speak("en-XB", { "New answer": "Another" })
  await say(ana, "say Cake is ready")
  await deliver(b, await next(3))
  await expect.poll(body).toEqual(["Another"])
})

test("whoever signs out leaves no notification behind, also if its words are still on their way", { tags: ["notify.answer", "app.language", "household.isolation"] }, async (t) => {
  const { ana, browser, signIn, turnOn, deliver, next, say } = await setting(t), b = await browser()
  await signIn(b, "Ana")
  await turnOn(b)
  // A language that isn't on this device yet, over a connection that doesn't answer.
  let asked = false
  await b.page.context().route("**/words/en-XC.json", () => { asked = true })
  await b.page.evaluate(() => new Promise<void>((done) => {
    const r = indexedDB.open("fenir.notices", 1)
    r.onsuccess = () => { const s = r.result.transaction("kept", "readwrite"); s.objectStore("kept").put("en-XC", "language"); s.oncomplete = () => { r.result.close(); done() } }
  }))
  await say(ana, "say Tea is ready")
  await deliver(b, await next(1))
  await until("the worker asks for the words", () => asked)
  // Nobody waits for them: the turn is free.
  assert.ok(await b.page.evaluate(() => navigator.locks.request("fenir.notices", { ifAvailable: true }, async (l) => l !== null)))
  await b.page.getByRole("button", { name: "Sign out", exact: true }).click()
  await expect(b.page.getByRole("heading", { name: "Who’s here?" })).toBeVisible()
  await pause(4500)
  assert.deepEqual(await shown(b.page), [])
})
