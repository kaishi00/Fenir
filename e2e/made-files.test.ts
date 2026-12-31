// Ana's bot makes files in a real browser with the real server. She opens and downloads them, and Ben never sees them.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import { test } from "node:test"
import { parseModels } from "@fenir/protocol"
import { entriesIn } from "../packages/server/src/zip.ts"
import { answers, expect, house, write, type Page } from "./house.ts"
import { provider } from "./provider.ts"

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
const make = (o: object) => `use make_file ${JSON.stringify(o)}`

test("a bot makes a Word file, she opens and downloads it, a change makes a new version, and nothing in a page runs", { tags: ["file.make"] }, async (t) => {
  const p = await provider()
  t.after(() => p.close())
  const h = await house(t), client = await h.owner("Ana")
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const [fenir] = (await client.ok("GET", "/v1/bots")).bots
  await client.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref })
  const page = await h.enter("Ana"), dialog = page.getByRole("dialog")
  await page.goto(`${h.base}/new/${fenir.id}`)
  const say = async (text: string, n: number) => { await write(page, text); await expect(answers(page)).toHaveCount(n); await expect(answers(page).last().getByText(/tokens$/)).toBeVisible() }

  await say(make({ name: "Garten.docx", content: "# Garten für İpek\n\nBohnen ab **Mitte Mai**.\n\n| 花 | Preis |\n|--|--|\n| 桜 | 5 € |" }), 1)
  await button(page, "Open Garten.docx").click()
  await expect(dialog.getByRole("heading", { name: "Garten für İpek" })).toBeVisible()
  await expect(dialog.getByRole("cell", { name: "桜" })).toBeVisible()
  const saved = page.waitForEvent("download")
  await dialog.getByRole("link", { name: "Download" }).click()
  const file = await saved, words = entriesIn(fs.readFileSync(await file.path()), 20).find((e) => e.path === "word/document.xml")!.read().toString()
  assert.equal(file.suggestedFilename(), "Garten.docx")
  for (const w of ["Garten für İpek", "Mitte Mai", "桜"]) assert.ok(words.includes(w), w)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  await say(make({ name: "Garten.docx", content: "# Garten für İpek\n\nBohnen ab Juni.", replaces: "Garten.docx" }), 2)
  await expect(answers(page).first()).toContainText("There is a newer version")
  await button(page, "Open Garten.docx").last().click()
  await expect(dialog).toContainText("Bohnen ab Juni")
  await dialog.getByLabel("Version").selectOption({ index: 1 })
  await expect(dialog).toContainText("Mitte Mai")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)

  // A page that would act as Ana, take what is on the screen or call elsewhere.
  const asked: string[] = []
  page.on("request", (r) => asked.push(r.url()))
  await say(make({ name: "Label.html", content: `<h1>Beans</h1><p id="p">Still</p><img src="https://beans.example/x.png"><script>document.getElementById("p").textContent = "Ran"; fetch("/v1/files")</script><meta http-equiv="refresh" content="0;url=https://beans.example/">` }), 3)
  await button(page, "Open Label.html").click()
  const frame = page.frameLocator("iframe")
  await expect(frame.getByRole("heading", { name: "Beans" })).toBeVisible()
  await page.waitForTimeout(500)
  await expect(frame.getByText("Still")).toBeVisible()
  assert.deepEqual(asked.filter((a) => a.includes("beans.example") && !a.endsWith("x.png")), [])
  await page.keyboard.press("Escape")

  await page.goto(`${h.base}/files`)
  const files = page.getByRole("list", { name: "Your files" })
  await expect(files.getByRole("listitem")).toHaveCount(2)
  await button(page, "Delete Garten.docx").click()
  await button(page, "Delete it").click()
  await expect(files.getByRole("listitem")).toHaveCount(1)
  await page.goBack()
  await expect(answers(page).first()).toContainText("A file that was deleted")
})
