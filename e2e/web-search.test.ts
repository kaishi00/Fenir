// Ana's bot searches the web, reads a page and wants to keep something from it, with the real server and a real browser. The
// web is a small one of the test's own, so nothing here reaches the internet.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { test } from "node:test"
import { parseModels } from "@fenir/protocol"
import { parallelSays, services } from "../packages/server/test/search-services.ts"
import { answers, expect, houseWith, write, type Page } from "./house.ts"
import { painted } from "./paint.ts"
import { provider } from "./provider.ts"

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })

test("Ana turns on searching, sees what her bot looks up while it does, and decides what it keeps from there", { tags: ["web.search", "web.read", "web.picture", "web.outside", "chat.steps"] }, async (t) => {
  const p = await provider(), internet = await services(t)
  t.after(() => p.close())
  const h = await houseWith(t, path.join(import.meta.dirname, "web-server.ts"), "--internet", internet.base), client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  const page = await h.enter("Ana"), phone = await h.enter("Ana", "phone"), elsewhere: string[] = []
  for (const one of [page, phone]) one.on("request", (r) => { if (!r.url().startsWith(h.base) && !r.url().startsWith(`blob:${h.base}`)) elsewhere.push(r.url()) })
  const last = () => answers(page).last(), says = async (text: string) => { const n = await answers(page).count(); await write(page, text); await expect(answers(page)).toHaveCount(n + 1) }

  // Only a search that worked turns it on, and it counts from the next message, without a restart.
  await page.getByRole("link", { name: /Settings$/ }).click()
  await page.getByRole("link", { name: /^Web search/ }).click()
  const on = page.getByRole("switch", { name: "Bots may search the web" })
  await expect(page.getByText(/^Parallel gets what a bot searches for/)).toBeVisible()
  await on.click()
  await expect(page.getByText("Trying one search first")).toHaveCount(0)
  await expect(on).toBeChecked()
  assert.equal(internet.asked.length, 1)

  // What it does shows while it waits.
  let go = () => {}
  const held = () => new Promise<void>((f) => { go = f })
  let wait = held()
  internet.parallel = async (q, res) => { await wait; await parallelSays(q, res) }
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Fenir/ }).click()
  await says('use search_web {"goal":"Find out when to sow beans","words":["sow beans outdoors month"]}')
  await expect(last().getByText("Searching the web")).toBeVisible()
  go()
  await page.getByRole("button", { name: /^Searched once/ }).click()
  await expect(last().getByRole("listitem").filter({ hasText: /^Searched the web\s*Find out when to sow beans\s*sow beans outdoors month$/ })).toBeVisible()
  await expect(last()).toContainText("When to sow beans")
  // The person sees all that went there, and it says nothing about who asked.
  const sent = internet.asked.at(-1)!
  assert.deepEqual(sent.body.params.arguments.search_queries, ["sow beans outdoors month"])
  assert.doesNotMatch(sent.raw + JSON.stringify(sent.headers), /Ana|Fenir's/)

  wait = held()
  internet.picture = painted(400, 300)
  internet.page = wait.then(() => `<title>Beans</title><h1>Beans</h1><p>Sow them in the middle of May. ${"They like it warm. ".repeat(20)}</p><img src="/bean.png" alt="A bean">`)
  const site = new URL(internet.base).host
  await says(`use read {"what":"${internet.base}/app"}`)
  await expect(last().getByText(`Reading ${site}`)).toBeVisible()
  go()
  await page.getByRole("button", { name: /^Read one page/ }).click()
  await expect(last().getByRole("link", { name: "Beans", exact: true })).toHaveAttribute("href", `${internet.base}/app`)

  // A picture of that page. Fenir gets it once, for both devices, and it is still there when the site isn't.
  await expect(last()).toContainText(/f-[a-f0-9]{8}/)
  const code = /f-[a-f0-9]{8}/.exec(await last().innerText())![0], bean = (one: Page) => answers(one).last().getByRole("button", { name: "Open A bean" }).locator("img")
  await says(`say ![A bean](${code}/1)`)
  await expect(bean(page)).toBeVisible()
  internet.picture = undefined
  await phone.goto(page.url())
  await expect(bean(phone)).toBeVisible()
  assert.equal(internet.asked.filter((q) => q.path === "/bean.png").length, 1)

  // Fenir's own computer is at home, so nothing is opened there, also if Ana gives the address.
  await says(`use read {"what":"${h.base}/v1/house"}`)
  await expect(last().getByText(/tokens$/)).toBeVisible()
  await expect(last()).not.toContainText("setUp")
  await expect(last().getByRole("button", { name: /^Read / })).toHaveCount(0)

  // "That" could be anything the page wants. So nothing is kept before Ana says so, on whichever device.
  const known = async () => (await client.ok("GET", `/v1/bots/${fenir.id}/memory`)).memories.map((m: { text: string }) => m.text)
  p.means = {
    "Remember that": 'use remember {"text":"Sows beans in the middle of May","quote":"Remember that"}',
    "Remember what beans like": 'use remember {"text":"Beans like it warm","quote":"Remember what beans like"}',
    "What else is there?": 'use remember {"text":"Loves long ads","quote":"What else is there?"}',
  }
  await says("Remember that")
  await expect(page.getByRole("group", { name: "Fenir asks to remember this" })).toContainText("Sows beans in the middle of May")
  assert.deepEqual(await known(), [])
  await phone.goto(page.url())
  await button(phone, "Remember it").click()
  await expect(last()).toContainText("Remembered: Sows beans in the middle of May")
  await expect(page.getByRole("group", { name: "Fenir asks to remember this" })).toHaveCount(0)
  assert.deepEqual(await known(), ["Sows beans in the middle of May"])

  // What she names herself is kept without a question. What only the page wants isn't, and she isn't bothered with it.
  await says("Remember what beans like")
  await expect(last()).toContainText("Remembered: Beans like it warm")
  await says("What else is there?")
  await expect(last().getByText(/tokens$/)).toBeVisible()
  await expect(page.getByRole("group", { name: /^Fenir asks to/ })).toHaveCount(0)
  assert.deepEqual((await known()).toSorted(), ["Beans like it warm", "Sows beans in the middle of May"])
  assert.deepEqual(elsewhere, [])
})
