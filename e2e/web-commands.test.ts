// A bot's commands from the app to Fenir's own computer and back: the real server, a runner, and the real app on a phone and a computer.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { folder, lines, tally, until } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

test("a yes on the phone runs exactly what it showed, once, also after the server was gone", { tags: ["commands.ask", "commands.choose", "commands.see", "commands.restart"], timeout: 120_000 }, async (t) => {
  const p = await provider()
  t.after(() => p.close()) // after the house, which still asks it
  const h = await house(t), ran = path.join(folder(t), "ran"), command = `${tally(ran)}; echo over`
  const client = await h.owner("Ana")
  let secret = ""
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() }) // as for a runner with an account of its own
  const closing = new AbortController(), loop = runLoop({ address: h.base, secret, records: openRecords(path.join(folder(t), "records")), closing: closing.signal, local: true, log: () => {} })
  t.after(async () => { closing.abort(); await loop })
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  const enter = async (kind: "computer" | "phone") => { const x = await h.enter("Ana", kind); await x.goto(`${h.base}/chat/${bot.chat}`); return x }
  const [desk, phone] = await Promise.all([enter("computer"), enter("phone")]), card = phone.getByRole("group", { name: `${bot.name} asks first` })

  await desk.getByRole("button", { name: "Profile" }).click()
  await desk.getByRole("radio", { name: "Ask first" }).click()
  await until("the choice", async () => parseBots(await client.ok("GET", "/v1/bots"))[0]!.commands === "ask")

  await write(desk, `use run ${JSON.stringify({ command })}`)
  await expect(card.getByRole("region", { name: "Code, Command" })).toHaveText(command)
  assert.equal(fs.existsSync(ran), false)
  await card.getByRole("button", { name: "Run once" }).click()
  // Both see how it went.
  for (const page of [desk, phone]) await expect(page.getByRole("button", { name: /^Ran / })).toBeVisible()
  await expect(answers(phone).last()).toContainText("over")
  assert.equal(lines(ran).length, 1)

  // The question is still there when the server is back, and a yes runs it once.
  await write(desk, `use run ${JSON.stringify({ command })}`)
  await expect(card).toBeVisible()
  await h.kill()
  await h.start()
  assert.equal(lines(ran).length, 1)
  // Until the phone is connected again, a tap can get lost.
  await expect(async () => { if (await card.count()) await card.getByRole("button", { name: "Run once" }).click({ timeout: 2000 }).catch(() => {}); await expect(card).toHaveCount(0, { timeout: 2000 }) }).toPass({ timeout: 30_000 })
  await until("the second", () => lines(ran).length === 2, 30_000)
  await expect(desk.getByRole("button", { name: /^Ran / })).toHaveCount(2)
  assert.equal(lines(ran).length, 2)
})
