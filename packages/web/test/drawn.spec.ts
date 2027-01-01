// What a bot draws in an answer: formulas, diagrams, charts, tables, code and changes.
import type { Page } from "@playwright/test"
import { answers, expect, test } from "./app.ts"
import * as drawn from "./drawn.ts"
import { painted } from "../../../e2e/paint.ts"

const inChat = { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" }
const last = (page: Page) => answers(page).last()
/** What was fetched for drawing. */
const fetched = (page: Page) => page.evaluate(() => performance.getEntriesByType("resource").map((e) => e.name).filter((n) => /assets\/(katex|colors|mermaid)-/.test(n)).map((n) => /assets\/(\w+)-/.exec(n)![1]))
/** Reads what a page puts on the clipboard, on a page without HTTPS too. */
const clipboard = (page: Page) => page.evaluate(() => {
  const all: Record<string, string>[] = [];
  (window as unknown as { copied: typeof all }).copied = all
  Object.defineProperty(navigator, "clipboard", { value: undefined })
  const set = DataTransfer.prototype.setData
  DataTransfer.prototype.setData = function (k, v) { all.push({ [k]: v }); set.call(this, k, v) }
})

test.describe("drawing", { tag: "@chat.drawn" }, () => {
  test("a chat without drawings fetches nothing for them, and one with them only what it needs", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    await expect(answers(page)).toHaveCount(1)
    drawn.says(server, "It costs $5 or $10.\n\n| a | b |\n| - | - |\n| 1 | 2 |")
    await expect(last(page).getByRole("table")).toBeVisible()
    await page.waitForTimeout(300)
    expect(await fetched(page)).toEqual([])
    drawn.says(server, drawn.inline)
    await expect(last(page).locator(".katex")).toHaveCount(2)
    expect([...new Set(await fetched(page))]).toEqual(["katex"])
  })

  test("formulas stand in the words and on lines of their own, and one that can't be read stays as it was written", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, `${drawn.inline}\n\n${drawn.block}\n\nBroken: $\\frac{1$ and $\\href{javascript:alert(1)}{x}$.`)
    await expect(last(page).locator(".katex-display")).toHaveCount(1)
    await expect(last(page).getByText("$HOME/$USER")).toBeVisible()
    await expect(last(page)).toContainText("It costs $5 or $10")
    await expect(last(page)).toContainText("Broken: $\\frac{1$")
    await expect(last(page).locator(".formula a")).toHaveCount(0)
  })

  test("a diagram is a picture in the colors in use, opens large and gives back the keyboard", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, drawn.diagram)
    const small = last(page).getByRole("button", { name: "Open the diagram large" }), src = () => small.locator("img").getAttribute("src")
    await expect(small).toBeVisible()
    await expect.poll(() => small.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
    const before = await src()
    await page.emulateMedia({ colorScheme: page.viewportSize()!.width > 760 ? "light" : "dark" })
    await expect.poll(src).not.toBe(before)
    await small.click()
    const large = page.getByRole("dialog", { name: "Diagram" })
    await expect(large.getByRole("img", { name: "Diagram" })).toBeVisible()
    await page.goBack()
    await expect(large).toHaveCount(0)
    await page.goForward()
    await expect(large.getByRole("img", { name: "Diagram" })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(large).toHaveCount(0)
    await expect(small).toBeFocused()
    await last(page).getByRole("button", { name: "Show as text" }).click()
    await expect(last(page).getByRole("region", { name: "The diagram as text" })).toContainText("flowchart LR")
  })

  test("nothing in a diagram runs or is fetched", async ({ page, open }) => {
    const server = await open("first-chat", inChat), asked: string[] = []
    page.on("request", (r) => { if (!r.url().startsWith(server.url) && !r.url().startsWith("data:")) asked.push(r.url()) })
    drawn.says(server, "```mermaid\nflowchart LR\n  A[\"<img src='https://example.com/a.png' onerror='window.ran = 1'><script>window.ran = 1</script>\"] --> B\n  click A \"javascript:window.ran=1\"\n  style B fill:url(https://example.com/b.svg)\n```")
    await expect(last(page).locator(".diagram img, .code").first()).toBeVisible()
    await page.waitForTimeout(300)
    expect(asked).toEqual([])
    expect(await page.evaluate(() => (window as unknown as { ran?: number }).ran)).toBeUndefined()
    await expect(last(page).locator("svg a, script")).toHaveCount(0)
  })

  test("a chart says its numbers under the pointer, by keyboard and as a table", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, `${drawn.line}\n\n${drawn.bar}\n\n${drawn.share}\n\n${drawn.points}`)
    const rain = last(page).getByRole("slider", { name: /^Rain this week/ }), harvest = last(page).getByRole("slider", { name: /^Harvest/ })
    await rain.focus()
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("ArrowRight")
    await expect(rain).toHaveAttribute("aria-valuetext", "Tue: Garden 14 mm, Balcony 9 mm")
    await expect(last(page).locator(".tip")).toContainText("14 mm")
    await page.keyboard.press("End")
    await expect(rain).toHaveAttribute("aria-valuetext", "Fri: Garden 8 mm, Balcony 5 mm")
    for (const c of await harvest.locator(".column").all()) await expect(c).toBeVisible()
    await harvest.scrollIntoViewIfNeeded()
    const box = (await harvest.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 60)
    await expect(harvest).toHaveAttribute("aria-valuetext", "Potatoes: 30 kg")
    await expect(last(page)).toContainText("Rent 60% $1,200")
    await last(page).getByRole("button", { name: "Show the numbers" }).first().click()
    await expect(last(page).getByRole("region", { name: "Numbers of Rain this week" }).getByRole("row", { name: "Thu – 0" })).toBeVisible()
  })

  test("what isn't a chart or a diagram that can be drawn is shown as it was written", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, "```chart\n{\"kind\":\"pie\"}\n```\n\n```mermaid\nnot a diagram at all\n```")
    await expect(last(page).getByRole("region", { name: "Code, chart" })).toContainText("pie")
    await expect(last(page).getByRole("region", { name: "Code, mermaid" })).toContainText("not a diagram at all")
  })

  test("while it is being written it says so, and it is drawn once it is complete", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, "Here:", "writing")
    const whole = `\n\n${drawn.bar}\n\n${drawn.table}`, half = whole.indexOf("Potatoes")
    server.tell({ kind: "text", chat: "chat-2", message: "drawn", at: 5, text: whole.slice(0, half) })
    await expect(last(page).getByText("Drawing a chart")).toBeVisible()
    await expect(last(page)).not.toContainText("Tomatoes")
    server.tell({ kind: "text", chat: "chat-2", message: "drawn", at: 5 + half, text: whole.slice(half) })
    await expect(last(page).getByRole("slider", { name: /^Harvest/ })).toBeVisible()
    await expect(last(page).getByRole("columnheader", { name: "Price" }).getByRole("button")).toHaveCount(0)
    drawn.says(server, `Here:${whole}`)
    await expect(last(page).getByRole("columnheader", { name: "Price" }).getByRole("button")).toHaveCount(1)
    // One that was stopped in the middle shows what there is, also if it could be drawn.
    drawn.says(server, "Here:\n\n```mermaid\nflowchart LR\n  A --> B", "stopped")
    await expect(last(page).getByRole("region", { name: "Code, mermaid" })).toContainText("A --> B")
    drawn.says(server, `Here:${whole.slice(0, half)}`, "stopped")
    await expect(last(page).getByRole("region", { name: "Code, chart" })).toContainText("Tomatoes")
  })

  test("a table sorts by a column and is copied as a table", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, drawn.table)
    const table = last(page).getByRole("table"), first = () => table.locator("tbody td:first-child").allTextContents(), price = table.getByRole("columnheader", { name: "Price" })
    await price.getByRole("button").click()
    expect(await first()).toEqual(["Apples", "Bread", "Cheese & ham"])
    await expect(price).toHaveAttribute("aria-sort", "ascending")
    await price.getByRole("button").click()
    expect(await first()).toEqual(["Cheese & ham", "Bread", "Apples"])
    await clipboard(page)
    await last(page).getByRole("button", { name: "Copy the table" }).click()
    await expect(last(page).getByRole("button", { name: "Copied the table" })).toBeVisible()
    const copied = Object.assign({}, ...await page.evaluate(() => (window as unknown as { copied: object[] }).copied)) as Record<string, string>
    expect(copied["text/plain"]).toBe("Name\tPrice\tSince\nCheese & ham\t$11\t2019\nBread\t$3.20\t2024\nApples\t$2.50\t2021")
    expect(copied["text/html"]).toContain("<tr><td>Cheese &amp; ham</td><td>$11</td>")
    await price.getByRole("button").click()
    expect(await first()).toEqual(["Bread", "Cheese & ham", "Apples"])

    // What is copied is what one reads, and nothing that a spreadsheet would run.
    drawn.says(server, "| [Name](https://example.com) | `foo__bar` |\n| --- | --- |\n| - `a__b` | =1+1 |\n| +5% | **b** |")
    await expect(table.getByRole("link", { name: "Name" })).toBeVisible()
    await expect(table.getByRole("button", { name: "Sort by Name" })).toBeVisible()
    await last(page).getByRole("button", { name: "Copy the table" }).click()
    await expect.poll(() => page.evaluate(() => Object.assign({}, ...(window as unknown as { copied: object[] }).copied)["text/plain"])).toBe("Name\tfoo__bar\n'- a__b\t'=1+1\n+5%\tb")
  })

  test("code has colors and folds when it is long, and changes say what was added and removed", async ({ page, open }) => {
    const server = await open("first-chat", inChat), long = Array.from({ length: 50 }, (_, i) => `const line${i} = ${i}`).join("\n")
    drawn.says(server, `${drawn.code}\n\n\`\`\`js\n${long}\n\`\`\`\n\n${drawn.changes}`)
    await expect(last(page).locator('[data-is="keyword"]').first()).toHaveText("export")
    await expect(last(page).getByText("line49")).toHaveCount(0)
    await last(page).getByRole("button", { name: "Show all 50 lines" }).click()
    await expect(last(page).getByText("line49")).toBeVisible()
    const changed = last(page).getByRole("region", { name: "Changes in src/water.ts" })
    await expect(changed).toContainText("const beds = 4")
    await expect(last(page).getByText("+1 added")).toBeVisible()
  })

  test("an address in Chinese or Japanese ends where the sentence goes on", async ({ page, open }) => {
    const server = await open("first-chat", inChat)
    drawn.says(server, "看https://a.example/b。然后继续（https://a.example/c?d=1）、「https://a.example/水」です。See https://a.example/e, then.")
    await expect(last(page).getByRole("link")).toHaveText(["https://a.example/b", "https://a.example/c?d=1", "https://a.example/水", "https://a.example/e"])
    await expect(last(page)).toContainText("然后继续（")
  })

  test("a chart that becomes shorter forgets a place it no longer has", async ({ page, open }) => {
    const server = await open("first-chat", inChat), of = (x: string[]) => "```chart\n" + JSON.stringify({ kind: "bar", title: "Rain", x, series: [{ y: x.map((_, i) => i + 1) }] }) + "\n```"
    drawn.says(server, of(["Mon", "Tue", "Wed"]))
    const plot = last(page).getByRole("slider")
    await plot.press("End")
    await expect(plot).toHaveAttribute("aria-valuenow", "3")
    await expect(last(page).locator(".tip")).toBeVisible()
    drawn.says(server, of(["Mon", "Tue"]))
    await expect(plot).toHaveAttribute("aria-valuemax", "2")
    await expect(plot).toHaveAttribute("aria-valuenow", "1")
    await expect(last(page).locator(".tip")).toHaveCount(0)
  })

  test("a formula that couldn't be drawn is drawn once a later one can be", async ({ page, open }) => {
    let off = true
    await page.route(/assets\/katex-.*\.js/, (r) => (off ? r.abort() : r.continue()))
    const server = await open("first-chat", inChat)
    drawn.says(server, "The area is $\\pi r^2$.")
    await expect(last(page)).toContainText("The area is $\\pi r^2$.")
    await page.waitForTimeout(200)
    off = false
    drawn.says(server, "The way round is $2 \\pi r$.", "done", "later")
    await expect(page.locator(".katex")).toHaveCount(2)
  })

  test("without a connection the words are there, and the drawing comes when it is back", async ({ page, open }) => {
    let off = true
    await page.route(/assets\/katex-.*\.js/, (r) => (off ? r.abort() : r.continue()))
    const server = await open("first-chat", inChat)
    drawn.says(server, "The area is $\\pi r^2$.")
    await expect(last(page)).toContainText("The area is $\\pi r^2$.")
    off = false
    await page.waitForTimeout(200)
    await page.evaluate(() => dispatchEvent(new Event("online")))
    await expect(last(page).locator(".katex")).toHaveCount(1)
    // A diagram needs more than one file. Until all are there, one sees what was written.
    let missing = /assets\/mermaid-.*\.js/
    await page.route(/assets\/.*\.js/, (r) => (missing.test(r.request().url()) ? r.abort() : r.continue()))
    const online = async () => { await page.waitForTimeout(200); await page.evaluate(() => dispatchEvent(new Event("online"))) }
    drawn.says(server, drawn.diagram)
    await expect(last(page).getByRole("region", { name: "Code, mermaid" })).toBeVisible()
    missing = /assets\/dist-.*\.js/
    await online()
    await page.waitForTimeout(300)
    await expect(last(page).getByRole("region", { name: "Code, mermaid" })).toBeVisible()
    missing = /nothing/
    await online()
    await expect(last(page).locator(".diagram img").first()).toBeVisible()
  })
})

test("pictures of a page stand in the answer, open large, and come from Fenir alone", { tag: "@web.picture" }, async ({ page, open }) => {
  const server = await open("first-chat", inChat), asked: string[] = [], elsewhere: string[] = []
  page.on("request", (r) => { if (!r.url().startsWith(server.url) && !/^(?:blob|data):/.test(r.url())) elsewhere.push(r.url()) })
  let lost = true
  await page.route("**/pictures/**", (r) => { const at = r.request().url().split("/pictures/")[1]!; asked.push(at); return at.endsWith("/9") && lost ? r.fulfill({ status: 409, json: { error: "Gone" } }) : r.fulfill({ contentType: "image/png", body: painted(at.endsWith("/2") ? 900 : 300, 400) }) })
  drawn.says(server, "Two of them:\n![A bean](f-0a1b2c3d/1)\n![A long bed](f-0a1b2c3d/2)\n\nAnd ![lost](f-0a1b2c3d/9), ![outside](https://example.org/x.png) or ![odd](f-0a1b2c3d/../../x).\n\n![A [red] bean](f-0a1b2c3d/1)")
  const bean = last(page).getByRole("button", { name: "Open A bean" }), bed = last(page).getByRole("button", { name: "Open A long bed" })
  await expect(bean.locator("img")).toBeVisible()
  await expect(bed.locator("img")).toBeVisible()
  expect((await bean.boundingBox())!.height).toBe((await bed.boundingBox())!.height)
  await expect(last(page)).toContainText("Picture: lost. It couldn’t be loaded.")
  await expect(last(page).getByRole("link", { name: "Picture: outside" })).toHaveAttribute("href", "https://example.org/x.png")
  await expect(last(page)).toContainText("![A [red] bean](f-0a1b2c3d/1)") // what isn't drawn stays there to read
  lost = false
  await last(page).getByRole("button", { name: "Try again to load lost" }).click()
  await expect(last(page).getByRole("button", { name: "Open lost" }).locator("img")).toBeVisible()
  await bean.click()
  const large = page.getByRole("dialog", { name: "A bean" })
  await expect(large.getByRole("img", { name: "A bean" })).toBeVisible()
  await expect(large.getByRole("link", { name: "Download" })).toHaveAttribute("href", "/v1/chats/chat-2/pictures/f-0a1b2c3d/1")
  await page.keyboard.press("Escape")
  await expect(large).toHaveCount(0)
  await expect(bean).toBeFocused()
  expect(asked.toSorted()).toEqual(["f-0a1b2c3d/1", "f-0a1b2c3d/2", "f-0a1b2c3d/9", "f-0a1b2c3d/9"])
  expect(elsewhere).toEqual([])
  // They are there without a connection too.
  await page.waitForTimeout(1500) // the saved copy is written once a second
  server.down = true
  await page.unrouteAll()
  await page.reload()
  await expect(bean.locator("img")).toBeVisible()
  await expect(bed.locator("img")).toBeVisible()
  await page.reload()
  await expect(bean.locator("img")).toBeVisible()
})
