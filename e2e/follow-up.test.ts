// A bot that follows up by itself, with the real server and real browsers: it is on from the start, notes what it promised, looks once that is due, and tells the person in its Bot Chat.
import { parseFollows, parseModels } from "@fenir/protocol"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { expect, house } from "./house.ts"
import { provider } from "./provider.ts"

test("what it promised on the computer is looked at once and told on the phone, and nothing is looked at once it is off", { tags: ["bot.follow-up"] }, async (t: TestContext) => {
  const p = await provider(), h = await house(t), ana = await h.owner("Ana")
  t.after(() => p.close())
  const [fenir] = (await ana.ok("GET", "/v1/bots")).bots, list = async () => parseFollows(await ana.ok("GET", `/v1/bots/${fenir.id}/follows?all=true`))
  await ana.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  await ana.ok("PATCH", `/v1/bots/${fenir.id}`, { model: parseModels(await ana.ok("GET", "/v1/models")).models[0]!.ref })
  const [computer, phone] = await Promise.all([h.enter("Ana"), h.enter("Ana", "phone")]), day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const turn = computer.getByRole("switch", { name: "Proactive follow-ups" }), say = async (text: string) => { await computer.getByLabel("Message", { exact: true }).fill(text); await computer.keyboard.press("Enter") }
  const due = (id: string) => h.inside((server) => { const person = server.db.prepare("SELECT id FROM people WHERE name = 'Ana'").get()!.id as string, a = server.access(person, server.personalSpace(person)); server.space(a).prepare("UPDATE follows SET next = ?1, earliest = ?1, exact = 1 WHERE id = ?2").run(Date.now() - 1000, id) })
  await computer.goto(`${h.base}/chat/${fenir.chat}`)
  await computer.getByRole("button", { name: "Profile", exact: true }).click()
  await expect(turn).toBeChecked() // from the start
  p.means["Look at the drivers then"] = `use come_back {"do":"note","what":"The printer drivers","at":"${day(3)}"}`
  await say("Look at the drivers then")
  await expect(computer.getByText("Follow-up", { exact: true })).toBeVisible()
  const [follow] = (await list()).follows
  p.means[""] = `use finish {"message":"The new drivers are out.","items":[{"code":"f-${follow!.id.slice(0, 8)}","now":"closed","told":"They are out","news":"new"}]}`
  await due(follow!.id)
  await phone.goto(h.base)
  await expect(phone.getByText("The new drivers are out.")).toBeVisible({ timeout: 30_000 })
  await phone.goto(`${h.base}/chat/${fenir.chat}`)
  await expect(phone.getByText("Proactive follow-up")).toHaveCount(1)
  await expect(phone.getByRole("link", { name: "Open the message about The printer drivers" })).toBeVisible()
  await phone.getByRole("button", { name: "What it did" }).click()
  await expect(phone.locator(".its-steps li")).not.toHaveCount(0)
  await expect(computer.getByText("The new drivers are out.")).toHaveCount(1)
  expect((await list()).follows.map((f) => f.state)).toEqual(["resolved"])

  await say("Look at the drivers then")
  await expect.poll(async () => (await list()).follows.filter((f) => f.state === "open").length).toBe(1)
  await turn.click()
  await expect(turn).not.toBeChecked()
  const asked = p.asked.length
  await due((await list()).follows.find((f) => f.state === "open")!.id)
  await computer.waitForTimeout(3000)
  expect(p.asked.length).toBe(asked)
})
