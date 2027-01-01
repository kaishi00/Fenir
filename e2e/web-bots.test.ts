// Ana makes a bot in the app, and it is who she says it is in what really goes to the model, with the real server and real browsers.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { parseModels } from "@fenir/protocol"
import { answers, asked, expect, home, house, write, type Page } from "./house.ts"
import { painted } from "./paint.ts"
import { provider } from "./provider.ts"

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true })
async function start(t: TestContext) {
  const p = await provider(), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model })
  const enter = async (kind: "computer" | "phone") => {
    const page = await h.browser(kind)
    await page.goto(h.base)
    await page.getByLabel("Name").fill("Ana")
    await page.getByLabel("Password", { exact: true }).fill("Ana's own password")
    await button(page, "Sign in").click()
    await home(page, "Ana")
    return page
  }
  /** All that the model got the last time. */
  const last = () => JSON.stringify(p.asked.at(-1)!.body)
  return { p, h, client, fenir, enter, last }
}
const bot = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${name}`) })
const says = async (page: Page, text: string) => { const n = await answers(page).count(); await write(page, `say ${text}`); await expect(answers(page)).toHaveCount(n + 1); await expect(answers(page).last()).toContainText(text) }

test("Ana makes a bot in the app, changes it, and deletes it, and each counts from her next message on all her devices", { tags: ["bot.make", "bot.personality"] }, async (t) => {
  const { client, enter, last } = await start(t), [page, other] = [await enter("computer"), await enter("computer")]
  await bot(page, "New bot").click()
  await field(page, "Name").fill("Nova")
  await page.getByRole("radio", { name: "Ghost" }).click()
  await field(page, "What it’s for").fill("Help with the greenhouse.")
  await page.getByRole("radio", { name: /^Blank/ }).click()
  await field(page, "Personality, in words").fill("You speak like a lighthouse keeper.")
  await button(page, "Make Nova").click()
  await expect(page.getByRole("heading", { level: 1, name: "Nova" })).toBeVisible()
  await expect(bot(other, "Nova")).toBeVisible()
  await says(page, "Good evening")
  assert.match(last(), /Your name is Nova\./)
  assert.match(last(), /lighthouse keeper/)
  assert.match(last(), /greenhouse/)

  // The other device changes who it is, and has the text that the first one saved.
  await bot(other, "Nova").click()
  await button(other, "Profile").click()
  await other.getByRole("button", { name: /^Personality/ }).click()
  await expect(field(other, "Personality")).toHaveValue("You speak like a lighthouse keeper.")
  await field(other, "Personality").fill("You speak like a baker.")
  await button(other, "Save").click()
  await expect(other.getByText("Saved", { exact: true })).toBeVisible()
  await says(page, "And again")
  assert.match(last(), /like a baker/)
  assert.doesNotMatch(last(), /lighthouse/)
  await page.getByRole("link", { name: "New session" }).first().click()
  await page.getByRole("radio", { name: "Nova" }).click()
  await says(page, "A session")
  assert.match(last(), /like a baker/)
  await bot(page, "Fenir").click()
  await says(page, "Hello Fenir")
  assert.doesNotMatch(last(), /baker|greenhouse|Nova/)

  await button(other, "Delete Nova").click()
  await other.getByLabel("Type Nova to delete it").fill("Nova")
  await button(other, "Delete Nova").click()
  await expect(bot(other, "Nova")).toHaveCount(0)
  await expect(bot(page, "Nova")).toHaveCount(0)
  await expect(page.getByRole("link", { name: /A session/ })).toHaveCount(0)
  assert.equal((await client.ok("GET", "/v1/bots")).bots.length, 1)
  assert.equal((await client.ok("GET", "/v1/chats")).chats.length, 1)
  assert.equal((await asked(page, "GET", "/v1/bots")).answer.bots.length, 1)
})

test("what Ana writes about herself, and what she lets a bot add, reaches all of her bots and nobody else's", { tags: ["profile.everywhere", "bot.personality"] }, async (t) => {
  const { h, client, fenir, enter, last } = await start(t), page = await enter("computer"), about = field(page, "About you")
  await client.ok("POST", "/v1/bots", { id: randomUUID(), name: "Kiko" })
  await page.goto(`${h.base}/settings/about`)
  await about.fill("- I live in Lyon.")
  await button(page, "Save").click()
  await expect(page.getByText("Saved", { exact: true })).toBeVisible()
  await bot(page, "Kiko").click()
  await says(page, "Hello Kiko")
  assert.match(last(), /I live in Lyon\./)

  // Kiko would like to add something. It is in no request before she agrees.
  await write(page, `use suggest_change ${JSON.stringify({ to: "profile", line: "I keep bees." })}`)
  const card = page.getByRole("group", { name: "Kiko’s suggestion" })
  await expect(card).toContainText("I keep bees.")
  await bot(page, "Fenir").click()
  await says(page, "Hello Fenir")
  assert.doesNotMatch(last(), /bees/)
  await bot(page, "Kiko").click()
  await card.getByRole("button", { name: "Add", exact: true }).click()
  await expect(answers(page).last()).toContainText("Added to what your bots know about you.")
  await bot(page, "Fenir").click()
  await says(page, "Hello again")
  assert.match(last(), /- I live in Lyon\.\\n- I keep bees\./)

  const ben = await h.join(client, "Ben"), [his] = (await ben.ok("GET", "/v1/bots")).bots
  assert.equal((await ben.ok("GET", "/v1/profile")).text, "")
  assert.equal((await ben.call("PATCH", `/v1/bots/${fenir.id}`, { personality: "Ben was here" })).status, 404)
  assert.notEqual(his.id, fenir.id)
})

test("what Ana has a bot remember is shown, used in its other chats, corrected on its page, and taken back", { tags: ["memory.remember", "memory.correct"] }, async (t) => {
  const { fenir, enter, last } = await start(t), page = await enter("computer"), other = await enter("phone"), known = page.getByRole("list", { name: "What Fenir remembers" }).locator(":scope > li")
  await bot(page, "Fenir").click()
  // By the model's tool, and without a model by the menu beside a message.
  await write(page, `use remember ${JSON.stringify({ text: "Allergic to walnuts", quote: "Allergic to walnuts" })}`)
  await expect(answers(page).last()).toContainText("Remembered: Allergic to walnuts")
  await says(page, "The cat is called Miso")
  const mine = page.locator(".row").filter({ hasText: "You: say The cat is called Miso" })
  await mine.hover()
  await mine.getByRole("button", { name: "More for your message" }).click()
  await page.getByRole("menuitem", { name: "Remember this" }).click()
  await field(page, "What to remember").fill("The cat is called Miso")
  await button(page, "Remember it").click()
  await expect(mine).toContainText("Remembered: The cat is called Miso")

  await page.getByRole("link", { name: "New session" }).first().click()
  await says(page, "Any walnuts for the cat")
  assert.match(last(), /Allergic to walnuts/)
  assert.match(last(), /The cat is called Miso/)

  // The phone has the page open, and shows what the computer changes there.
  await other.goto(`${new URL(page.url()).origin}/bot/${fenir.id}/memory`)
  await expect(other.getByText("Allergic to walnuts", { exact: true })).toBeVisible()
  await bot(page, "Fenir").click()
  await button(page, "Profile").click()
  await page.getByRole("link", { name: "What it remembers" }).click()
  await expect(known).toHaveCount(2)
  await button(page, "More for “The cat is called Miso”").click()
  await page.getByRole("menuitem", { name: "Correct it" }).click()
  await field(page, "What is right").fill("The cat is called Mochi")
  await button(page, "Save").click()
  await expect(other.getByText("The cat is called Mochi", { exact: true })).toBeVisible()
  await expect(other.getByText("The cat is called Miso", { exact: true })).toHaveCount(0)

  await button(page, "More for “Allergic to walnuts”").click()
  await page.getByRole("menuitem", { name: "See where it’s from" }).click()
  await button(page, "Undo: Allergic to walnuts").click()
  await expect(answers(page).first()).toContainText("Not remembered")
  await expect(other.getByText("Allergic to walnuts", { exact: true })).toHaveCount(0)
})

test("what Ana forgets on its page is gone from what the model gets in every chat, and is still there for her to read", { tags: ["memory.forget"] }, async (t) => {
  const { p, client, fenir, enter, last } = await start(t), page = await enter("computer"), known = page.getByRole("list", { name: "What Fenir remembers" }).locator(":scope > li")
  await bot(page, "Fenir").click()
  await write(page, `use remember ${JSON.stringify({ text: "Allergic to walnuts", quote: "Allergic to walnuts" })}`)
  await expect(answers(page).last()).toContainText("Remembered: Allergic to walnuts")
  await says(page, "No walnuts for the allergic")
  await says(page, "My neighbour is allergic to walnuts too")
  await page.goto(`${new URL(page.url()).origin}/bot/${fenir.id}/memory`)
  const forget = async () => { await button(page, "More for “Allergic to walnuts”").click(); await page.getByRole("menuitem", { name: "Forget it" }).click(); await expect(page.getByRole("checkbox").first()).toBeVisible() }
  await forget()
  for (const one of await page.getByRole("checkbox", { name: /neighbour/ }).all()) await one.uncheck()
  await button(page, "Forget it").click()
  await expect(known.first()).toContainText("Forgotten: Allergic to walnuts")

  // The same chat goes on, and only what she kept is still in it.
  await bot(page, "Fenir").click()
  await expect(answers(page).first()).toContainText("What was remembered here was forgotten.")
  await expect(page.getByText("No walnuts for the allergic").first()).toBeVisible()
  await says(page, "And what now")
  assert.doesNotMatch(last(), /Allergic to walnuts|No walnuts/)
  assert.match(last(), /My neighbour is allergic to walnuts too/)

  // She takes it back, and then forgets it with the chat it is from.
  await button(page, "Profile").click()
  await page.getByRole("link", { name: "What it remembers" }).click()
  await button(page, "Undo: Allergic to walnuts").click()
  await expect(button(page, "More for “Allergic to walnuts”")).toBeVisible()
  await bot(page, "Fenir").click()
  await says(page, "Once more")
  assert.match(last(), /No walnuts for the allergic/)
  await page.getByRole("link", { name: "New session" }).first().click()
  await write(page, `use remember ${JSON.stringify({ text: "Plays the cello", quote: "Plays the cello" })}`)
  await expect(answers(page).last()).toContainText("Remembered: Plays the cello")
  await button(page, "Delete this session").click()
  await page.getByRole("checkbox", { name: "Also forget the one thing Fenir remembered from it" }).check()
  await button(page, "Delete").click()
  await expect.poll(async () => (await client.ok("GET", `/v1/bots/${fenir.id}/memory`)).memories.map((m: { text: string }) => m.text)).toEqual(["Allergic to walnuts"])
  const before = p.asked.length
  await bot(page, "Fenir").click()
  await says(page, "Any music")
  assert.doesNotMatch(JSON.stringify(p.asked.slice(before).map((r) => r.body)), /cello/)
})

test("a picture that Ana gives a bot is there on her other devices, and stays with her", { tags: ["bot.picture"] }, async (t) => {
  const { h, client, fenir, enter } = await start(t), [page, phone] = [await enter("computer"), await enter("phone")]
  const own = (p: Page) => p.locator(".own-picture img").filter({ visible: true }).first(), files = path.join(import.meta.dirname, "..", "packages", "web", "test", "pictures")
  await bot(page, "Fenir").click()
  await phone.goto(`${h.base}/chat/${fenir.chat}`)
  if (!await page.getByRole("button", { name: "Change Fenir’s face" }).isVisible()) await button(page, "Profile").click()
  await page.getByRole("button", { name: "Change Fenir’s face" }).click()
  await page.locator(".own-face input[type=file]").setInputFiles(path.join(files, "moving.gif"))
  await button(page, "Use it").click()
  await expect(own(page)).toBeVisible()
  await expect(own(phone)).toBeVisible()
  const { picture } = (await client.ok("GET", "/v1/bots")).bots[0]
  assert.equal(picture.moves, true)
  // What the server gives is what plays: it is a picture that moves, and as wide as it was made.
  const wide = (moving: boolean) => page.evaluate(async (at) => { const r = await fetch(at); return r.ok ? (await createImageBitmap(await r.blob())).width : r.status }, `/v1/bots/${fenir.id}/picture/${picture.id}${moving ? "?moving=true" : ""}`)
  assert.deepEqual([await wide(false), await wide(true)], [256, 256])

  // It is kept on the device: there without a server, and gone with whoever signs out.
  await page.waitForTimeout(1500) // until the page's own copy is saved
  await page.route("**/picture/**", (r) => r.abort())
  await page.reload()
  await expect(own(page)).toBeVisible()
  await button(phone, "Profile").click()
  await phone.getByRole("button", { name: "Change Fenir’s face" }).click()
  await button(phone, "Go back to a drawn face").click()
  await expect(page.locator(".own-picture")).toHaveCount(0)
  assert.equal((await client.ok("GET", "/v1/bots")).bots[0].picture, undefined)
})

test("a new bot begins with the picture that it was given before it was made", { tags: ["bot.picture"] }, async (t) => {
  const { client, enter } = await start(t), page = await enter("computer")
  await bot(page, "New bot").click()
  await page.locator(".own-face input[type=file]").setInputFiles({ name: "Nova.png", mimeType: "image/png", buffer: painted(400, 300) })
  await button(page, "Use it").click()
  await expect(page.locator(".make .own-picture img")).toBeVisible()
  await page.reload()
  await expect(page.locator(".make .own-picture img")).toBeVisible()
  await field(page, "Name").fill("Nova")
  await button(page, "Make Nova").click()
  await expect(page.getByRole("heading", { level: 1, name: "Nova" })).toBeVisible()
  await expect(bot(page, "Nova").locator(".own-picture img")).toBeVisible()
  await expect.poll(async () => (await client.ok("GET", "/v1/bots")).bots.find((b: { name: string }) => b.name === "Nova").picture?.moves).toBe(false)
})
