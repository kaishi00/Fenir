// A command on another machine, from the app over SSH and back: the real server, a runner, a real SSH server and the real app.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { test } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { openAsks } from "../packages/runner/src/asks.ts"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { openMachines } from "../packages/runner/src/ssh.ts"
import { folder, lines, tally, until } from "../packages/runner/test/helpers.ts"
import { machine, noMachine } from "../packages/runner/test/machine.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

test("a machine is added, a bot asks before a command there, and the result comes though the connection was lost", { skip: noMachine, tags: ["machine.add", "machine.ask", "machine.lost"], timeout: 120_000 }, async (t) => {
  const p = await provider(), h = await house(t), m = await machine(t), at = folder(t), file = path.join(at, "tally")
  t.after(() => p.close())
  const client = await h.owner("Ana")
  let secret = ""
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() })
  const closing = new AbortController(), asks = openAsks({ address: h.base, secret, can: { machines: openMachines({ dir: at, shared: false }).doing } })
  const loop = runLoop({ address: h.base, secret, records: openRecords(path.join(at, "records")), closing: closing.signal, local: true, log: () => {} })
  t.after(async () => { closing.abort(); await asks.close(); await loop })
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model })
  const desk = await h.enter("Ana")

  await desk.goto(`${h.base}/settings/machines`)
  await desk.getByRole("button", { name: "Add a machine" }).click()
  await desk.getByLabel("Address").fill("127.0.0.1")
  await desk.getByLabel(/^Account there/).fill(m.user)
  await desk.getByLabel(/^Port/).fill(String(m.port))
  await desk.getByRole("button", { name: "Look at it" }).click()
  const line = desk.getByRole("region", { name: "Code, Line to add" })
  await expect(line).toContainText("ssh-ed25519 ", { timeout: 30_000 })
  m.let((await line.textContent())!.trim())
  await desk.getByRole("button", { name: "Look again" }).click()
  await desk.getByLabel(/^Name, as you call it/).fill("nas")
  await desk.getByRole("button", { name: "Add it" }).click()
  await expect(desk.getByText("nas is added.")).toBeVisible()

  await desk.goto(`${h.base}/chat/${bot.chat}`)
  await write(desk, `use run ${JSON.stringify({ command: `${tally(file)}; sleep 4; echo from the nas`, machine: "nas" })}`)
  await desk.getByRole("button", { name: "Always on this machine" }).click({ timeout: 30_000 })
  await until("it to run", () => lines(file).length === 1)
  m.cut(true)
  await expect(desk.getByText("nas is out of reach.")).toBeVisible({ timeout: 30_000 })
  m.back()
  await desk.getByRole("button", { name: /^Ran one command/ }).click({ timeout: 60_000 }) // one that ended is among the steps
  await expect(desk.getByRole("button", { name: /^Ran on nas/ })).toBeVisible()
  assert.equal(lines(file).length, 1)
})
