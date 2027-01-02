// The screens that can be translated, in two languages that nobody speaks: one with much longer words, and one that is
// read from the right. They show what was forgotten, what doesn't fit and what doesn't turn around.
import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser"
import { printAST } from "@formatjs/icu-messageformat-parser/printer.js"
import type { Page } from "@playwright/test"
import { expect, password, test } from "./app.ts"
import type { Open } from "./browsing.ts"
import { find } from "./texts.ts"

const longer: Record<string, string> = { a: "á", e: "é", i: "í", o: "ó", u: "ú", A: "Á", E: "É", I: "Í", O: "Ó", U: "Ú" }
const letters = "ابتثجحخدذرزسشصضطظعغفقكلمنه"
const made = {
  // Every vowel is another letter, so a word that still has a plain one was forgotten.
  "en-XA": (s: string) => s.replace(/[aeiou]/gi, (c) => longer[c]!) + "~".repeat(Math.ceil(s.replace(/\s/g, "").length * 0.4)).replace(/~{7}/g, "$& "),
  "ar-XB": (s: string) => s.replace(/[a-z]/gi, (c) => letters[c.toLowerCase().charCodeAt(0) - 97]!),
}
type Made = keyof typeof made
const web = [...find().texts].filter(([, ways]) => ways.has("web")).map(([text]) => text)
function wordsIn(language: Made): Record<string, string> {
  const go = (parts: MessageFormatElement[]): MessageFormatElement[] => parts.map((p) =>
    p.type === TYPE.literal ? { ...p, value: made[language](p.value) }
      : p.type === TYPE.tag ? { ...p, children: go(p.children) }
      : p.type === TYPE.plural || p.type === TYPE.select ? { ...p, options: Object.fromEntries(Object.entries(p.options).map(([k, o]) => [k, { ...o, value: go(o.value) }])) } as MessageFormatElement : p)
  return Object.fromEntries(web.map((text) => [text, printAST(go(parse(text.split(" // ")[0]!)))]))
}
async function speaks(page: Page, language: Made): Promise<void> {
  const words = wordsIn(language)
  await page.route(`**/words/${language}.json`, (r) => r.fulfill({ json: words }))
  await page.addInitScript((l) => { if (!localStorage.getItem("fenir.language")) localStorage.setItem("fenir.language", l) }, language)
}

const next = (page: Page) => page.locator("form .button.first").click()
const inside = { after: "PUT /v1/me/password", signedIn: true }
const yourself = async (page: Page, open: Open) => { await open("set-up"); await page.locator("input").fill("code-1"); await next(page); await page.locator("input[type=password]").waitFor() }
const first = async (page: Page, open: Open) => { await yourself(page, open); await page.locator("input").first().fill("Ana"); await page.locator("input[type=password]").fill(password); await next(page); await page.locator(".offers").waitFor() }
const screens: Record<string, (page: Page, open: Open) => Promise<unknown>> = {
  "a new server": (_, open) => open("set-up"),
  "who you are": async (page, open) => { await yourself(page, open); await page.locator("input[type=password]").fill("short"); await next(page) },
  "the first model": first,
  "a key": async (page, open) => { await first(page, open); await page.locator(".offers [aria-expanded]").click(); await page.locator("[data-from=openrouter]").click() },
  "an address": async (page, open) => { await first(page, open); await page.locator(".offers [aria-expanded]").click(); await page.locator("[data-from=address]").click() },
  "signing in": async (page, open) => { await open("sign-in"); await page.locator(".submit .text-button").click(); await page.locator(".forgot").waitFor() },
  "a code": async (page, open) => { await open("sign-in"); await page.locator(".submit .text-button").click(); await page.locator(".forgot .text-button").click() },
  "an invitation": (_, open) => open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-1" }),
  "a dead link": (_, open) => open("invite-and-join", { after: "DELETE /v1/sign-in", path: "/join#code-3" }),
  "the look": async (page, open) => { await open("sign-in", { ...inside, path: "/settings/look" }); await page.locator(".look summary").click() },
}
/** What is on the screen as it was written: words, and what a screen reader says instead. Names, commands and brands stay as they are. */
const seen = (page: Page) => page.evaluate(() => {
  const root = document.querySelector(".look") ?? document.querySelector(".gate")!, all: string[] = []
  for (const e of root.querySelectorAll<HTMLElement>("*")) {
    if (!e.checkVisibility() || e.closest("code, textarea, svg, .gate-word, .schemes .pick:not(:last-child), option[lang]")) continue
    for (const n of e.childNodes) if (n.nodeType === 3) all.push(n.textContent!)
    for (const a of ["aria-label", "title", "placeholder"]) if (e.getAttribute(a)) all.push(e.getAttribute(a)!)
  }
  return all.map((s) => s.replace(/\u2068.*?\u2069/g, "").trim()).filter(Boolean)
})
const names = /^(Ana|Ben|Anthropic|OpenAI|Google|OpenRouter|en-XA|ar-XB|http:.*|qwen.*|Home server)$|\b(Ana|Ben)\b/g
const tooWide = (page: Page) => page.evaluate(() => {
  const root = document.querySelector(".look") ?? document.querySelector(".gate")!
  return [...root.querySelectorAll<HTMLElement>("h1, h2, h3, p, b, label, button, select, .small")].filter((e) => {
    const r = e.getBoundingClientRect()
    return e.checkVisibility() && r.width > 1 && !e.closest("code") && (r.right > innerWidth + 1 || r.left < -1 || e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== "inline")
  }).map((e) => e.outerHTML.slice(0, 160))
})

for (const language of Object.keys(made) as Made[]) for (const [name, go] of Object.entries(screens)) {
  test(`${name} in ${language}: all of it is translated, and it fits`, { tag: "@app.language" }, async ({ page, open }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await speaks(page, language)
    await go(page, open)
    await expect(page.locator("html")).toHaveAttribute("lang", language)
    await expect(page.locator("html")).toHaveAttribute("dir", language === "ar-XB" ? "rtl" : "ltr")
    const forgotten = (await seen(page)).filter((s) => (language === "en-XA" ? /[aeiou]/i : /[a-z]/i).test(s.replace(names, "")))
    expect(forgotten).toEqual([])
    expect(await tooWide(page)).toEqual([])
    await page.setViewportSize({ width: 360, height: 740 })
    expect(await tooWide(page)).toEqual([])
    if (process.env.SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.screenshot({ path: `${process.env.SHOTS}/${language}-${name.replaceAll(" ", "-")}.png` }) }
  })
}

test("read from the right, a page is the other way around", { tag: "@app.language" }, async ({ page, open }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await speaks(page, "ar-XB")
  await open("sign-in", { path: "/" })
  const at = async (what: string) => (await page.locator(what).boundingBox())!
  const [send, forgot, field, show] = [await at(".submit .button"), await at(".submit .text-button"), await at(".password .input"), await at(".password .text-button")]
  expect(send.x).toBeGreaterThan(forgot.x)
  expect(send.x + send.width).toBeCloseTo(field.x + field.width, 0)
  expect(show.x - field.x).toBeLessThan(10)
  // There from the first picture, before the app itself has come.
  await page.route("**/assets/*.js", (r) => r.abort())
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
})

test("another language is chosen in the settings, for this device", { tag: "@app.language" }, async ({ page, open }) => {
  await speaks(page, "en-XA")
  await open("sign-in", { ...inside, path: "/settings/look" })
  const language = page.locator("[data-glide=language] select")
  await expect(page.getByRole("heading", { name: /^Bríghtnéss/ })).toBeVisible()
  await language.focus()
  await language.selectOption({ label: "English" })
  await expect(page.getByRole("heading", { name: "Brightness" })).toBeVisible()
  await expect(language).toBeFocused()
  await page.reload()
  await expect(page.getByRole("heading", { name: "Brightness" })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe("/settings/look")
})

test("where people read from the right, the list is at the right, and its edge goes the way it is dragged", { tag: "@app.language" }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "it has no list at the side")
  await speaks(page, "ar-XB")
  await open("sign-in", inside)
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
  const edge = page.getByRole("separator"), list = async () => (await page.locator(".list").boundingBox())!
  const was = await list(), box = (await edge.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2
  expect(Math.abs(x - was.x)).toBeLessThan(3)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 60, y, { steps: 4 })
  await page.mouse.up()
  expect((await list()).width).toBe(was.width + 60)
  await edge.press("ArrowRight")
  expect((await list()).width).toBe(was.width + 36)
})

test("a language that Fenir no longer has can be left", { tag: "@app.language" }, async ({ page, open }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("was")) { localStorage.setItem("fenir.language", "en-XA"); sessionStorage.setItem("was", "1") } })
  await open("sign-in", { ...inside, path: "/settings/look" })
  const language = page.locator("[data-glide=language] select")
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
  await language.selectOption({ label: "Like my device" })
  await expect(language).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem("fenir.language"))).toBeNull()
})

test("the language chosen last stays, also if the one before comes later", { tag: "@app.language" }, async ({ page, open }) => {
  await speaks(page, "ar-XB")
  await open("sign-in", { ...inside, path: "/settings/look" })
  const language = page.locator("[data-glide=language] select"), saved = () => page.evaluate(() => localStorage.getItem("fenir.language"))
  await language.evaluate((s: HTMLSelectElement) => { const o = new Option("en-XA", "en-XA"); s.add(o) })
  let go = () => {}
  const held = new Promise<void>((done) => { go = done })
  await page.route("**/words/en-XA.json", async (r) => { await held; await r.fulfill({ json: wordsIn("en-XA") }) })
  const came = page.waitForResponse("**/words/en-XA.json")
  await language.selectOption("en-XA")
  await language.selectOption("en")
  await expect.poll(saved).toBe("en")
  go()
  await (await came).finished()
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)))
  expect(await saved()).toBe("en")
})

test("without its words Fenir is in English, and the server is asked in the app's language", { tag: "@app.language" }, async ({ page, open }) => {
  await speaks(page, "en-XA")
  await page.route("**/words/en-XA.json", (r) => r.abort())
  const asked: (string | undefined)[] = []
  page.on("request", (q) => { if (q.url().includes("/v1/")) asked.push(q.headers()["accept-language"]) })
  await open("sign-in")
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible()
  await expect(page.locator("html")).toHaveAttribute("lang", "en")
  expect(new Set(asked)).toEqual(new Set(["en"]))
  await page.unroute("**/words/en-XA.json")
  await speaks(page, "en-XA")
  asked.length = 0
  await page.reload()
  await expect(page.getByRole("heading", { name: /^Sígn ín/ })).toBeVisible()
  expect(new Set(asked)).toEqual(new Set(["en-XA"]))
})

test.describe("with the app kept on the device", () => {
  test.use({ serviceWorkers: "allow" })
  test("a language stays without a connection, and a new version brings its new words", { tag: ["@app.language", "@app.saved-copy"] }, async ({ page, open }) => {
    const file = "/words/en-XA.json", server = await open("sign-in"), heading = (name: RegExp) => expect(page.getByRole("heading", { name })).toBeVisible()
    const controlled = () => page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    server.words = { [file]: wordsIn("en-XA") }
    await controlled()
    await page.evaluate(() => localStorage.setItem("fenir.language", "en-XA"))
    await page.reload()
    await heading(/^Sígn ín/)
    await expect.poll(() => page.evaluate(async (f) => !!await caches.match(f), file)).toBe(true)
    server.words = { [file]: { ...wordsIn("en-XA"), "Sign in": "Newer" } }
    server.newer = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
    await expect.poll(() => page.evaluate(async (f) => (await (await caches.match(f))?.json())?.["Sign in"], file).catch(() => undefined)).toBe("Newer")
    // The newer app of these tests is an empty one, so what an older app would show is asked of the kept file.
    server.down = server.gone = true
    expect(await page.evaluate(async (f) => (await (await fetch(f)).json())["Sign in"], file)).toBe("Newer")
  })
  test("the language of a first visit is kept too", { tag: ["@app.language", "@app.saved-copy"] }, async ({ page, open }) => {
    await speaks(page, "ar-XB")
    const server = await open("sign-in")
    server.words = { "/words/ar-XB.json": wordsIn("ar-XB") }
    await page.unroute("**/words/ar-XB.json")
    await expect(page.locator("html")).toHaveAttribute("lang", "ar-XB")
    await expect.poll(() => page.evaluate(async () => !!await caches.match("/words/ar-XB.json"))).toBe(true)
    server.down = server.gone = true
    await page.reload({ waitUntil: "commit" })
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
  })
  test("a language opens without a connection", { tag: ["@app.language", "@app.saved-copy"] }, async ({ page, open }) => {
    const server = await open("sign-in")
    server.words = { "/words/ar-XB.json": wordsIn("ar-XB") }
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await page.evaluate(() => localStorage.setItem("fenir.language", "ar-XB"))
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
    await expect.poll(() => page.evaluate(async () => !!await caches.match("/words/ar-XB.json"))).toBe(true)
    server.down = server.gone = true
    await page.reload({ waitUntil: "commit" })
    await expect(page.locator("html")).toHaveAttribute("lang", "ar-XB")
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl")
  })
})
