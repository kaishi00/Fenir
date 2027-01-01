// Whether Fenir stays quick with years of chats: 5,000 of them, one with 3,000 messages, and an answer that is being written.
// CI runs what is tagged @speed by itself, since other tests would take the processor it measures.
import type { Page } from "@playwright/test"
import type { Message } from "@fenir/protocol"
import { answers, chat, expect, test } from "./app.ts"
import * as drawn from "./drawn.ts"

const model = { account: "stand-in", model: "stand-in" }, from = 1767600000000
const says = (i: number) => (i % 3 ? `Answer ${i}, with **some** words and a [link](https://example.com/${i}).` : `## Part ${i}\n\n- one\n- two\n\n\`\`\`ts\nconst x = ${i}\n\`\`\``)
const messages = Array.from({ length: 3000 }, (_, i) => ({ id: `m-${i}`, chat: "chat-2", n: 6000 + i, created: from + i * 1000, ...(i % 2 ? { text: says(i), from: "model", model, state: "done" } : { text: `Question ${i}`, from: "person" }) }) as Message)
const chats = Array.from({ length: 5000 }, (_, i) => ({ id: `chat-${i + 1}`, bot: "bot-1", kind: i ? "session" as const : "bot-chat" as const, n: 100 + i, title: i ? `Session ${i}` : "", model, created: from + i, active: from + i, doing: "nothing" as const }))

/** What held the page up, in ms, since `watch`. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { long: number[]; sees?: PerformanceObserver }
  w.long = []
  w.sees ??= new PerformanceObserver((l) => { for (const e of l.getEntries()) w.long.push(Math.round(e.duration)) })
  w.sees.observe({ type: "longtask" })
})
const held = (page: Page) => page.evaluate(() => (window as unknown as { long: number[] }).long)

/** All of it, five times. The computer that runs this does other things too, which makes one time slow and then another. What is slow in Fenir is slow in most of them. */
async function neverHeldUp(round: (i: number) => Promise<number[]>): Promise<void> {
  const rounds: number[][] = []
  for (let i = 0; i < 5; i++) rounds.push(await round(i))
  const worst = rounds.map((long) => Math.max(0, ...long)).sort((a, b) => a - b)
  expect(worst[2], `the longest in each of five times, in ms: ${worst.join(", ")}`).toBeLessThanOrEqual(50)
}

test("with 3,000 messages and 5,000 chats, no click waits, and an answer draws only itself", { tag: ["@app.saved-copy", "@speed"] }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "one size is enough to see what is drawn")
  test.setTimeout(120_000)
  await neverHeldUp(async () => { // each with a server, and so a saved copy, of its own
    const server = await open("first-chat", { signedIn: true, after: "POST /v1/chats/chat-2/messages", path: "/chat/chat-2" })
    await expect(answers(page).last()).toContainText("Hello Ana")
    await page.waitForTimeout(1500) // until its own copy is saved
    await page.evaluate(([messages, chats]) => new Promise<void>((done) => {
      const r = indexedDB.open("fenir")
      r.onsuccess = () => {
        const t = r.result.transaction("saved", "readwrite"), s = t.objectStore("saved"), g = s.get("head")
        g.onsuccess = () => { s.put({ ...g.result, chats: Object.fromEntries(chats.map((c) => [c.id, c])), older: { "chat-2": null } }, "head"); s.put(messages, "chat chat-2") }
        t.oncomplete = () => { r.result.close(); done() }
      }
    }), [messages, chats] as const)

    await page.reload({ waitUntil: "commit" })
    await expect(answers(page).last()).toContainText("Answer 2999", { timeout: 3000 })
    await page.waitForTimeout(1000)
    await page.evaluate(() => {
      const w = window as unknown as { drawn: string[] }
      w.drawn = []
      new MutationObserver((l) => { for (const m of l) { const e = m.target instanceof Element ? m.target : m.target.parentElement!, row = e.closest<HTMLElement>("[data-row]"); w.drawn.push(row ? row.dataset.row! : e.closest("nav") ? "list" : "page") } }).observe(document.querySelector("#app")!, { childList: true, subtree: true, characterData: true })
    })
    await watch(page)
    const writes = { id: "new", chat: "chat-2", created: from + 9_000_000, from: "model" as const, model }
    server.tell({ kind: "message", message: { ...writes, n: 20_000, text: "", state: "writing" } })
    await expect(answers(page).last()).toContainText("is thinking")
    await page.waitForTimeout(400)
    await page.evaluate(() => { (window as unknown as { drawn: string[] }).drawn.length = 0 })
    let at = 0
    for (let i = 0; i < 200; i++) {
      const text = i % 20 === 19 ? "\n\nA new part. " : `word${i} `
      server.tell({ kind: "text", chat: "chat-2", message: "new", at, text })
      at += text.length
      if (i % 5 === 0) await new Promise((go) => setTimeout(go, 15))
    }
    await expect(answers(page).last()).toContainText("word198")
    const drawn = await page.evaluate(() => [...new Set((window as unknown as { drawn: string[] }).drawn)])
    expect(drawn).toEqual(["new"])
    // And one looks around meanwhile.
    for (const name of ["Session 4998", "Session 4990"]) await page.getByRole("link", { name: new RegExp(name) }).first().click()
    await page.goBack()
    await page.goBack()
    await expect(chat(page)).toBeVisible()
    return held(page)
  })
})

test("an answer full of drawings holds nothing up while it is drawn", { tag: ["@chat.drawn", "@speed"] }, async ({ page, open }, { project }) => {
  test.skip(project.name === "phone", "one size is enough")
  const server = await open("first-chat", { signedIn: true, after: "PATCH /v1/chats/chat-2", path: "/chat/chat-2" })
  await expect(answers(page)).toHaveCount(1)
  // The first of each fetches what draws it. That is once in a browser's life.
  drawn.says(server, drawn.all)
  await expect(answers(page).last().locator(".diagram img").first()).toBeVisible()
  await page.waitForTimeout(700)
  const pieces = drawn.all.match(/[^]{1,40}/g)!
  await neverHeldUp(async (round) => {
    await watch(page)
    const message = `again-${round}`
    drawn.says(server, "", "writing", message)
    let at = 0
    for (const text of pieces) { server.tell({ kind: "text", chat: "chat-2", message, at, text }); at += text.length; await new Promise((go) => setTimeout(go, 15)) }
    await expect(answers(page).last()).toContainText("src/water.ts")
    await page.waitForTimeout(300)
    return held(page)
  })
})
