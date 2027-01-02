// A picture of one's own for a bot: choosing it, what is made of it, and how it comes to the screen.
import path from "node:path"
import type { Page } from "@playwright/test"
import { painted } from "../../../e2e/paint.ts"
import { button, expect, test } from "./app.ts"

const kiko = { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" }
const at = (name: string) => path.join(import.meta.dirname, "pictures", name)
const photo = (wide = 900, high = 600) => ({ name: "Kiko.png", mimeType: "image/png", buffer: painted(wide, high) })
const profile = (page: Page) => page.getByRole("complementary", { name: "About this chat" })
const face = (page: Page) => profile(page).getByRole("button", { name: "Change Kiko’s face" })
const pick = (page: Page, file: string | ReturnType<typeof photo>) => page.locator(".own-face input[type=file]").setInputFiles(file as string)
type Given = { still: Buffer; moving: Buffer }
/** What a server does with pictures, which no recording has. */
async function keeps(page: Page) {
  const s = { given: [] as Given[], removed: 0, got: [] as string[], fail: false, hold: undefined as Promise<void> | undefined, bot: undefined as any, last: undefined as Given | undefined }
  await page.route(/\/v1\/bots\/[^/]+\/picture/, async (r) => {
    const q = r.request(), url = new URL(q.url())
    if (s.fail) return r.abort()
    s.bot ??= { ...(await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: any) => b.name === "Kiko"), n: 1e6 }
    if (q.method() === "GET") { s.got.push(url.search); await s.hold; return r.fulfill({ contentType: "image/webp", body: url.search ? s.last!.moving : s.last!.still }).catch(() => {}) }
    s.bot.n++
    delete s.bot.picture
    if (q.method() === "DELETE") s.removed++
    else {
      const body = q.postDataBuffer()!, n = Number(url.searchParams.get("still"))
      s.given.push(s.last = { still: body.subarray(0, n), moving: body.subarray(n) })
      s.bot.picture = { id: url.searchParams.get("id"), moves: body.length > n, color: url.searchParams.get("color") }
    }
    await r.fulfill({ json: { bot: s.bot } })
  })
  return s
}
async function start(page: Page) {
  const s = await keeps(page)
  if (!await profile(page).isVisible()) await button(page, "Profile").click()
  await face(page).click()
  return s
}
/** What a browser finds in it: how large it is, how many pictures, how long they take, and the color in the middle of the first. */
const inside = (page: Page, b: Buffer) => page.evaluate(async (all) => {
  const data = Uint8Array.from(atob(all), (c) => c.charCodeAt(0)), d = new ImageDecoder({ data, type: data[0] === 0x89 ? "image/png" : "image/webp" })
  await Promise.all([d.completed, d.tracks.ready])
  const n = d.tracks.selectedTrack!.frameCount, c = document.createElement("canvas").getContext("2d")!
  let ms = 0, wide = 0, middle: number[] = []
  for (let i = 0; i < n; i++) { const { image } = await d.decode({ frameIndex: i }); ms += (image.duration ?? 0) / 1000; if (!i) { wide = image.displayWidth; c.drawImage(image, -wide / 2, -wide / 2); middle = [...c.getImageData(0, 0, 1, 1).data] } image.close() }
  return { n, ms: Math.round(ms), wide, middle }
}, b.toString("base64"))

test("a photo is cut as one wants it, and shows at once wherever the bot does", { tag: "@bot.picture" }, async ({ page, open }, { project }) => {
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, photo())
  const stage = page.getByRole("group", { name: /^What shows of it/ })
  await expect(stage).toBeFocused()
  await page.getByRole("slider", { name: "Zoom" }).fill("3")
  for (let i = 0; i < 30; i++) await stage.press("ArrowUp") // from the bean to the sky
  await button(page, "Use it").click()
  await expect(face(page).locator("img")).toBeVisible()
  await expect.poll(() => s.given.length).toBe(1)
  const { wide, middle: [red, green, blue] } = await inside(page, s.given[0]!.still)
  expect([wide, s.given[0]!.moving.length]).toEqual([256, 0])
  expect(red! > green! && red! > blue!).toBe(true) // the sky, where it isn't as green as the bean
  if (project.name === "computer") for (const place of [page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) }), page.getByRole("navigation", { name: "Main" })]) await expect(place.locator(".own-picture img").first()).toBeVisible()
  await expect(page.getByRole("radiogroup", { name: "Face" })).toHaveCount(0)
  await button(page, "Go back to a drawn face").click()
  await expect(page.getByRole("radiogroup", { name: "Face" })).toBeVisible()
  await expect(page.locator(".own-picture")).toHaveCount(0)
  await expect.poll(() => s.removed).toBe(1)
})

test("a picture moves with its frame while its bot is busy, in the header, the list and under the answer, and keeps its place in a header that got small", { tag: "@bot.picture" }, async ({ page, open }, { project }) => {
  const server = await open("own-bots", kiko)
  await start(page)
  await pick(page, photo())
  await button(page, "Use it").click()
  await expect(face(page).locator("img")).toBeVisible()
  if (project.name === "phone") await page.goBack()
  const header = page.locator(".top-face .own-picture")
  await expect(header).toBeVisible()
  const box = async () => { const b = (await header.boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2, b.width].map(Math.round) }, small = async (on: boolean) => { await page.locator(".page").filter({ visible: true }).evaluate((e, on) => e.toggleAttribute("data-down", on), on); await page.waitForTimeout(400) }
  const large = await box()
  await small(true)
  const [x, y, wide] = await box()
  expect(wide).toBeLessThan(large[2]!)
  expect(x).toBeLessThan(large[0]!)
  await small(false)
  const chat = await page.evaluate(async () => (await (await fetch("/v1/chats")).json()).chats.find((c: any) => c.id === "chat-2"))
  server.tell({ kind: "message", message: { id: "busy", n: 1e6 + 5, chat: "chat-2", from: "model", model: { account: "stand-in", model: "stand-in" }, text: "", state: "writing", created: Date.now() } } as never, { kind: "chat", chat: { ...chat, n: 1e6 + 6, doing: "thinking" } } as never)
  const busy = page.locator(".own-picture[data-does=thinking]").filter({ visible: true })
  await expect(busy).toHaveCount(project.name === "phone" ? 2 : 3)
  for (const one of await busy.all()) expect(await one.evaluate((e) => [getComputedStyle(e).animationName, e.firstElementChild!.getAnimations().length, getComputedStyle(e.firstElementChild!).transform])).toEqual(["face-nod", 0, "none"])
  await small(true)
  await expect.poll(async () => { const [x2, y2] = await box(); return Math.abs(x2! - x!) + Math.abs(y2! - y!) }).toBeLessThanOrEqual(2) // it turns around its own middle
  await small(false)
})

test("dragging moves the picture along, and never past its end", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  await start(page)
  await pick(page, photo())
  const stage = page.getByRole("group", { name: /^What shows of it/ }), box = (await stage.boundingBox())!
  // Where the picture begins and ends in it, both at one moment: the page may still be arriving.
  const ends = () => stage.evaluate((e) => { const a = e.getBoundingClientRect(), b = e.querySelector("img")!.getBoundingClientRect(); return [b.left - a.left, b.right - a.right] as const }), [was] = await ends()
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, box.y + 100, { steps: 4 })
  expect(Math.round((await ends())[0] - was)).toBe(-40)
  await page.mouse.move(box.x - 900, box.y + 100, { steps: 4 })
  await page.mouse.up()
  expect(Math.abs(Math.round((await ends())[1]))).toBe(0)
})

test("a GIF goes on moving, as long and as often as it did", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, at("moving.gif"))
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length).toBe(1)
  expect(await inside(page, s.given[0]!.moving)).toMatchObject({ n: 12, ms: 1200, wide: 256 })
  expect(await inside(page, s.given[0]!.still)).toMatchObject({ n: 1, wide: 256 })
})

test("a browser that writes no WebP, as Safari, makes one that every other can play", { tag: "@bot.picture" }, async ({ page, open }) => {
  await page.addInitScript(() => {
    const own = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) { own.call(this, done, type === "image/webp" ? "image/png" : type, quality) }
    delete (window as { ImageDecoder?: unknown }).ImageDecoder // an older one doesn't have this either, nor does a page without HTTPS
  })
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, at("moving.gif"))
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length).toBe(1)
  const other = await page.context().newPage()
  await other.route("**/*", (r) => r.fulfill({ contentType: "text/html", body: "" })) // a bare page: the app in it would ask for the picture too
  await other.goto(page.url())
  expect(s.given[0]!.still.subarray(0, 3).toString("hex")).toBe("ffd8ff")
  expect(s.given[0]!.moving.subarray(1, 4).toString()).toBe("PNG")
  const seen = await other.evaluate((b) => new Promise<number[]>((done) => { const i = new Image(); i.onload = () => done([i.naturalWidth, i.naturalHeight]); i.onerror = () => done([]); i.src = `data:image/png;base64,${b}` }), s.given[0]!.moving.toString("base64"))
  expect(seen).toEqual([256, 256])
  expect(await inside(other, s.given[0]!.moving)).toMatchObject({ n: 12, ms: 1200, wide: 256 })
})

test("of a video one chooses the part", { tag: "@bot.picture" }, async ({ page, open, browserName }) => {
  await open("own-bots", kiko)
  const s = await start(page)
  // Safari opens an MP4 as a picture too. So here every browser does.
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode, wide = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth")!
    HTMLImageElement.prototype.decode = function () { return decode.call(this).catch(() => {}) }
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { get() { return wide.get!.call(this) || 160 } })
  })
  await pick(page, at(browserName === "webkit" ? "video.mp4" : "video.webm")) // the Chromium that tests use has no MP4
  await expect(page.getByRole("slider", { name: "Length" })).toHaveValue("10")
  await page.getByRole("slider", { name: "Length" }).fill("2")
  await page.getByRole("slider", { name: "Begins at" }).fill("7")
  await expect(page.getByRole("slider", { name: "Begins at" })).toHaveAttribute("aria-valuetext", "7 sec")
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length, { timeout: 15_000 }).toBe(1)
  const n = browserName === "webkit" ? 15 : 30 // Safari writes no WebP, and a PNG gets fewer
  expect(await inside(page, s.given[0]!.moving)).toMatchObject({ n, wide: 256 })
  // Each picture in it is another moment. One that a browser drew too early would be the one before again.
  const kinds = await page.evaluate(async (all) => {
    const data = Uint8Array.from(atob(all), (c) => c.charCodeAt(0)), d = new ImageDecoder({ data, type: data[0] === 0x89 ? "image/png" : "image/webp" }), c = document.createElement("canvas").getContext("2d")!, seen = new Set<string>()
    await Promise.all([d.completed, d.tracks.ready])
    for (let i = 0; i < d.tracks.selectedTrack!.frameCount; i++) { const { image } = await d.decode({ frameIndex: i }); c.drawImage(image, 0, 0, 300, 150); seen.add(c.canvas.toDataURL()); image.close() }
    return seen.size
  }, s.given[0]!.moving.toString("base64"))
  expect(kinds).toBeGreaterThan(n * .8)
})

test("a new bot waits for the picture that is still being made, and keeps what was written meanwhile", { tag: ["@bot.picture", "@bot.make"] }, async ({ page, open }) => {
  await open("own-bots", { signedIn: true, after: "PATCH /v1/bots/bot-1", path: "/bot/new" })
  const s = await keeps(page), field = (name: string) => page.getByRole("textbox", { name, exact: true })
  await field("Name").fill("Ki")
  await page.getByRole("radio", { name: "Frog" }).click()
  await pick(page, at("long.webm"))
  await button(page, "Use it").click()
  await field("Name").fill("Kiko")
  await field("What it’s for").fill("Help with the garden.")
  await field("Personality, in words").fill("You are a fox.")
  await expect(page.getByRole("button", { name: /^Making it, / })).toBeVisible() // it isn't ready
  await button(page, "Make Kiko").click()
  await expect(page).toHaveURL(/\/chat\//, { timeout: 20_000 })
  await expect(page.getByRole("heading", { level: 1, name: "Kiko" })).toBeVisible()
  await expect.poll(() => s.given.length).toBe(1)
})

test("what belongs to a bot takes its picture's color, until one picks another", { tag: ["@bot.picture", "@bot.make"] }, async ({ page, open }) => {
  await open("own-bots", kiko)
  const s = await start(page), own = profile(page).getByRole("radio", { name: "Its own" }), before = await own.locator("i").evaluate((e) => getComputedStyle(e).color)
  await pick(page, photo())
  await button(page, "Use it").click()
  await expect.poll(() => s.bot?.picture?.color).toMatch(/^#[0-9a-f]{6}$/)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(s.bot.picture.color.slice(i, i + 2), 16))
  await expect(own.locator("i")).toHaveCSS("color", `rgb(${r}, ${g}, ${b})`)
  expect(before).not.toBe(`rgb(${r}, ${g}, ${b})`)
  await expect(own).toBeChecked()
  await expect(profile(page).getByRole("radiogroup", { name: "Face" })).toHaveCount(0)
  await expect(profile(page).getByRole("radio", { name: "Mint" })).toBeVisible()
})

test("a video can be used to its very end, also when that is between two steps", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  await start(page)
  await page.evaluate(() => Object.defineProperty(HTMLMediaElement.prototype, "duration", { get: () => 11.07 }))
  await pick(page, at("video.webm"))
  await page.getByRole("slider", { name: "Length" }).press("End")
  await expect(page.getByRole("slider", { name: "Length" })).toHaveAttribute("aria-valuetext", "11.1 sec")
  await expect(page.getByRole("slider", { name: "Begins at" })).toBeHidden()
})

test("a picture that couldn’t be fetched is asked for again while the connection stands", { tag: "@bot.picture" }, async ({ page, open }) => {
  const server = await open("own-bots", kiko), s = await keeps(page)
  s.last = { still: Buffer.from("no picture"), moving: Buffer.alloc(0) }
  const bot = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: any) => b.name === "Kiko")
  server.tell({ kind: "bot", bot: { ...bot, n: 900, picture: { id: "picture-1", moves: false } } })
  await expect.poll(() => s.got.length).toBe(1)
  await expect(page.locator(".own-picture")).toHaveCount(0) // its face stays
  s.last.still = painted(8, 8)
  await expect(page.locator(".own-picture img").filter({ visible: true }).first()).toBeVisible({ timeout: 10_000 })
})

test("a part can be as long as one likes, and a long GIF is kept whole", { tag: "@bot.picture" }, async ({ page, open }) => {
  test.slow()
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, at("long.webm"))
  const length = page.getByRole("slider", { name: "Length" }), less = page.getByText("the less smoothly it moves")
  await expect(length).toHaveValue("10")
  await expect(less).toBeHidden()
  await length.press("End")
  await expect(length).toHaveAttribute("aria-valuetext", "40 sec")
  await expect(less).toBeVisible()
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length, { timeout: 40_000 }).toBe(1)
  const film = await inside(page, s.given[0]!.moving)
  expect(Math.abs(film.ms - 40_000)).toBeLessThan(400)
  expect(film.n).toBeGreaterThan(200)
  await pick(page, at("long.gif")) // 400 pictures, more than are kept at once
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length, { timeout: 40_000 }).toBe(2)
  const gif = await inside(page, s.given[1]!.moving)
  expect(Math.abs(gif.ms - 40_000)).toBeLessThan(400)
  expect(gif.n).toBeGreaterThan(150)
})

test("one that stays large even when small gets fewer pictures, and isn’t refused", { tag: "@bot.picture" }, async ({ page, open }) => {
  test.slow()
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, at("long.webm"))
  await page.getByRole("slider", { name: "Length" }).press("End")
  // Like Safari, which writes only PNG, with the worst there is for one: noise.
  await page.evaluate(() => {
    const write = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (done) {
      const d = this.getContext("2d")!, all = d.getImageData(0, 0, this.width, this.height)
      for (let i = 0; i < all.data.length; i++) all.data[i] = i % 4 === 3 ? 255 : Math.random() * 256
      d.putImageData(all, 0, 0)
      write.call(this, done, "image/png")
    }
  })
  await button(page, "Use it").click()
  await expect.poll(() => s.given.length, { timeout: 40_000 }).toBe(1)
  const made = await inside(page, s.given[0]!.moving)
  expect(s.given[0]!.moving.length).toBeLessThanOrEqual(2 ** 21)
  expect(made.n).toBeGreaterThan(20)
  expect(Math.abs(made.ms - 40_000)).toBeLessThan(400)
})

test("what can’t be opened says so, and one can leave without choosing", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  const s = await start(page)
  await pick(page, { name: "Kiko.heic", mimeType: "image/heic", buffer: Buffer.from("\0\0\0\x18ftypheic and nothing else") })
  await expect(profile(page).getByRole("alert").filter({ hasText: "This browser can’t open that." })).toBeVisible()
  await pick(page, photo())
  await page.getByRole("group", { name: /^What shows of it/ }).press("Escape")
  await expect(button(page, "Your own picture")).toBeFocused()
  expect(s.given).toEqual([])
})

test("without a connection it shows, survives a reload, and goes out by itself", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  await page.waitForTimeout(1500) // until the page's own copy is saved
  const s = await start(page), colorOf = () => page.locator(".app").evaluate((e: HTMLElement) => e.style.getPropertyValue("--c")) /* not on its way there */, before = await colorOf()
  s.fail = true
  await pick(page, photo())
  await button(page, "Use it").click()
  await expect(profile(page).getByText("Not saved yet.")).toBeVisible()
  const its = await colorOf()
  expect(its).not.toBe(before) // the chat has the picture's color already
  await page.reload()
  await expect(page.locator(".own-picture img").filter({ visible: true }).first()).toBeVisible()
  expect(await colorOf()).toBe(its)
  s.fail = false
  await expect.poll(() => s.given.length, { timeout: 15_000 }).toBe(1)
})

test("a newer choice goes out also when the one before it is refused, and isn’t said to be", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  const s = await start(page), asked: string[] = []
  let refuse = () => {}
  const held = new Promise<void>((done) => { refuse = done })
  await page.route(/\/v1\/bots\/[^/]+\/picture\?/, async (r) => {
    asked.push(new URL(r.request().url()).searchParams.get("id")!)
    if (asked.length > 1) return r.fallback()
    await held
    await r.fulfill({ status: 409, json: { error: "This can't be a bot's picture." } })
  })
  await pick(page, photo())
  await button(page, "Use it").click()
  await expect.poll(() => asked.length).toBe(1)
  await pick(page, photo(600, 900))
  await button(page, "Use it").click()
  await expect(page.locator(".crop")).toHaveCount(0) // so it is chosen, and waits for the one before
  refuse()
  await expect.poll(() => s.given.length).toBe(1)
  expect(new Set(asked).size).toBe(2)
  await expect(page.getByText("It stays as it was.")).toHaveCount(0)
  await expect(face(page).locator("img")).toBeVisible()
})

test("a refusal says why, and is over after a reload", { tag: "@bot.picture" }, async ({ page, open }) => {
  await open("own-bots", kiko)
  await start(page)
  await page.route(/\/v1\/bots\/[^/]+\/picture\?/, (r) => r.fulfill({ status: 409, json: { error: "This can't be a bot's picture." } }))
  await pick(page, photo())
  await button(page, "Use it").click()
  await expect(page.getByText("It stays as it was.")).toBeVisible()
  await expect(face(page).locator("img")).toHaveCount(0)
  await page.waitForTimeout(500) // until it is saved
  await page.reload()
  if (!await profile(page).isVisible()) await button(page, "Profile").click()
  await face(page).click()
  await expect(page.getByRole("radiogroup", { name: "Face" })).toBeVisible()
  await expect(page.getByText("It stays as it was.")).toHaveCount(0)
})

test("a moving one stands still for whoever wants no motion, and isn’t even fetched", { tag: "@bot.picture" }, async ({ page, open }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const server = await open("own-bots", kiko), s = await start(page)
  s.last = { still: painted(8, 8), moving: painted(8, 8) }
  const bot = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: any) => b.name === "Kiko")
  server.tell({ kind: "bot", bot: { ...bot, n: 900, picture: { id: "picture-1", moves: true } } })
  await expect(face(page).locator("img")).toBeVisible()
  expect(s.got).toEqual([""])
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await expect.poll(() => s.got).toEqual(["", "?moving=true"])
})

test("fetching a picture gives way to a chat that someone opens, and goes on after it", { tag: ["@bot.picture", "@app.slow-connection"] }, async ({ page, open }) => {
  const server = await open("own-bots", { ...kiko, path: "/" }), s = await keeps(page)
  await expect(page.getByRole("heading", { level: 2 }).or(page.getByRole("heading", { level: 1 })).first()).toBeVisible()
  const bot = (await page.evaluate(async () => (await (await fetch("/v1/bots")).json()).bots)).find((b: any) => b.name === "Kiko"), ended: string[] = []
  if (page.viewportSize()!.width <= 760) await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Chats" }).click()
  page.on("requestfailed", (r) => { if (r.url().includes("/picture/")) ended.push("gave way") })
  let go = () => {}
  s.last = { still: painted(8, 8), moving: Buffer.alloc(0) }
  s.hold = new Promise((r) => { go = r })
  server.tell({ kind: "bot", bot: { ...bot, n: 900, picture: { id: "picture-1", moves: false } } })
  await expect.poll(() => s.got.length).toBe(1)
  server.slowMs = 300
  await page.getByRole("link", { name: /^Kiko/ }).first().click()
  await expect.poll(() => ended).toEqual(["gave way"])
  s.hold = undefined
  go()
  await expect(page.locator(".own-picture img").filter({ visible: true }).first()).toBeVisible()
  expect(s.got.length).toBe(2)
})
