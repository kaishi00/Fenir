// A task that changes code, from the app to a repository on Fenir's own computer and back: the real server, a runner with Git, and the real app.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { openAsks } from "../packages/runner/src/asks.ts"
import { openCode } from "../packages/runner/src/code.ts"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { folder, homeFolder, windows } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

test("a repository is added, a task changes a copy of it, and \"Looks good\" on the phone brings that in", { skip: windows && "its commands are for a Unix shell", tags: ["code.repository", "code.copy", "code.good"], timeout: 120_000 }, async (t) => {
  const p = await provider(), h = await house(t), dir = path.join(folder(t), "kitchen"), at = homeFolder(t), tea = path.join(dir, "tea.txt")
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@example.org", "-c", "commit.gpgSign=false", ...args], { cwd: dir, encoding: "utf8" }).trim()
  t.after(() => p.close())
  fs.mkdirSync(dir)
  g("init", "-q", "-b", "main")
  fs.writeFileSync(tea, "green\n")
  g("add", ".")
  g("commit", "-qm", "Begin")
  const client = await h.owner("Ana")
  let secret = ""
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() })
  const closing = new AbortController(), code = openCode({ dir: at, shared: false }), asks = openAsks({ address: h.base, secret, can: { code: code.doing } })
  const loop = runLoop({ address: h.base, secret, records: openRecords(path.join(at, "records")), closing: closing.signal, local: true, log: () => {} })
  t.after(async () => { closing.abort(); await asks.close(); await code.close(); await loop })
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  const [desk, phone] = await Promise.all([h.enter("Ana"), h.enter("Ana", "phone")])

  await desk.goto(`${h.base}/settings/repositories`)
  await desk.getByRole("button", { name: "Add a repository" }).click()
  await desk.getByLabel("Folder", { exact: true }).fill(dir)
  await desk.getByRole("button", { name: "Add it" }).click()
  await expect(desk.getByText("kitchen is added.")).toBeVisible()

  await desk.goto(`${h.base}/chat/${bot.chat}`)
  await desk.getByRole("button", { name: /^Tasks/ }).click()
  await desk.getByRole("button", { name: "New task" }).click()
  await desk.getByLabel(/should do$/).fill("Offer black tea too")
  await desk.getByRole("button", { name: "No repository, change" }).click()
  await desk.getByRole("menuitemradio", { name: "kitchen" }).click()
  await desk.getByRole("button", { name: "Start", exact: true }).click()
  await desk.getByRole("complementary", { name: "Its tasks" }).getByRole("link").first().click()
  await desk.getByRole("link", { name: "Open it in a tab" }).click()
  await expect(desk.getByRole("complementary", { name: "Task" })).toHaveCount(0)
  await write(desk, `use write_file ${JSON.stringify({ path: "tea.txt", text: "green\nblack\n" })}`)
  await expect(desk.getByText("Changed tea.txt")).toBeVisible({ timeout: 30_000 })

  await phone.goto(desk.url())
  await phone.getByRole("button", { name: "Changes", exact: true }).click()
  const panel = phone.getByRole("complementary", { name: "What it changed" })
  await expect(panel.getByRole("region", { name: "Changes in tea.txt" })).toContainText("black")
  assert.equal(fs.readFileSync(tea, "utf8"), "green\n")
  await panel.getByRole("button", { name: "Looks good, bring it into main" }).click()
  await expect(panel.getByText("All of it is in main.")).toBeVisible()
  assert.equal(fs.readFileSync(tea, "utf8"), "green\nblack\n")
  assert.equal(g("status", "--porcelain"), "")
})
