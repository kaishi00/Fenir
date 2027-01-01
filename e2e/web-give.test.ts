// What a bot's commands made reaches the person: the real server, a runner, and the real app on a phone and a computer.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { openAsks } from "../packages/runner/src/asks.ts"
import { openDesks } from "../packages/runner/src/desks.ts"
import { openJobs } from "../packages/runner/src/jobs.ts"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { homeFolder } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { clip } from "./clips.ts"
import { answers, expect, house, write } from "./house.ts"
import { painted } from "./paint.ts"
import { provider } from "./provider.ts"

test("a picture, a video and any other file from a bot's folder show on both devices", { tags: ["file.give"], timeout: 120_000 }, async (t) => {
  const p = await provider()
  t.after(() => p.close()) // after the house, which still asks it
  const h = await house(t), dir = homeFolder(t), client = await h.owner("Ana"), picture = painted(640, 400)
  let secret = ""
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() })
  const closing = new AbortController(), desks = openDesks({ dir }), records = openRecords(path.join(dir, "records")), loop = runLoop({ address: h.base, secret, records, closing: closing.signal, local: true, log: () => {} }), asks = openAsks({ address: h.base, secret, can: { jobs: openJobs({ dir, records, desks }).doing } })
  t.after(async () => { closing.abort(); await loop; await asks.close(); await desks.close() })
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model, commands: "trusted" })
  const enter = async (kind: "computer" | "phone") => { const x = await h.enter("Ana", kind); await x.goto(`${h.base}/chat/${bot.chat}`); return x }
  const [desk, phone] = await Promise.all([enter("computer"), enter("phone")])
  await write(desk, `use run ${JSON.stringify({ command: "echo begun" })}`)
  await expect(answers(desk).last()).toContainText("exit 0")

  const jobs = path.join(dir, "jobs"), work = path.join(jobs, fs.readdirSync(jobs)[0]!, bot.chat, "work")
  for (const [name, data] of [["chart.png", picture], ["tour.webm", clip("clip.webm")], ["table.csv", "cups,2\n"]] as const) fs.writeFileSync(path.join(work, name), data)
  await write(desk, `use run ${JSON.stringify({ give: ["chart.png", "tour.webm", "table.csv"] })}`)
  for (const page of [phone, desk]) {
    const files = answers(page).last().getByRole("list", { name: "The files it made" }), shown = files.getByRole("button", { name: "Open chart.png" })
    await expect(shown.locator("img")).toBeVisible()
    await expect.poll(() => files.locator("video").evaluate((v: HTMLVideoElement) => { v.scrollIntoView(); return v.readyState > 0 && v.videoWidth > 0 })).toBe(true)
    await expect(files.getByRole("link", { name: "Download table.csv" })).toBeVisible()
    await shown.click()
    const large = page.getByRole("dialog")
    await expect(large.locator("img")).toBeVisible()
    assert.equal(await large.locator("img").evaluate((i: HTMLImageElement) => i.naturalWidth), 640)
    await page.keyboard.press("Escape")
    await expect(large).toHaveCount(0)
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/give-${page === phone ? "phone" : "computer"}.png` })
  }
})
