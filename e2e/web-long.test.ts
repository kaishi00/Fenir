import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import { answers, expect, house, write } from "./house.ts"
import { provider } from "./provider.ts"

// Without counts, since the ones that this provider makes up are far too small for what it is sent.
const part = (n: number) => `no count Part ${n}: ${"and so the story went on ".repeat(130)}` // 800 tokens, and as many for the answer
const pick = async (page: Awaited<ReturnType<Awaited<ReturnType<typeof house>>["enter"]>>, name: string) => {
  await page.getByRole("button", { name: /model$/ }).click()
  await page.getByRole("listitem").getByRole("button", { name, exact: true }).click()
  await page.keyboard.press("Escape")
}

test("Ana's chat goes on past what its model can read: she sees all of it, waits for nothing, and a smaller model takes over", { tags: ["chat.long", "chat.switch-model"] }, async (t) => {
  const p = await provider(), h = await house(t), account = randomUUID()
  t.after(() => p.close())
  p.models = [{ id: "middle", display_name: "Middle", max_input_tokens: 16_000 }, { id: "tiny", display_name: "Tiny", max_input_tokens: 6000 }]
  const facts = (text: string) => JSON.stringify({ instructions: ["Never tell me how it ends."], gone: [], asked: "", decided: "", open: "", facts: text })
  let go = () => {}
  const wait = (text: string) => { const held = new Promise<void>((done) => { go = done }); p.sums = async () => { await held; return facts(text) } }
  wait("- The story has a green canoe.")

  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  const chat = parseBots(await client.ok("GET", "/v1/bots"))[0]!
  await client.ok("PATCH", `/v1/bots/${chat.id}`, { model: { account, model: "middle" } })
  await client.say(chat.chat, "no count Never tell me how it ends.")
  await client.answered(chat.chat)
  for (let n = 1; n <= 5; n++) { await client.say(chat.chat, part(n)); await client.answered(chat.chat) }
  await until("the server to ask for a summary", () => p.read.length === 1)

  // It isn't there yet, and nobody waits for it.
  const page = await h.enter("Ana")
  await page.goto(`${h.base}/chat/${chat.chat}`)
  await write(page, "no count Still here")
  await expect(answers(page).last()).toContainText("Still here")
  assert.match(JSON.stringify(p.asked.at(-1)!.body), /Part 1:/)
  go()
  type Day = { purpose: string; totals: { final: { input: number } } }
  await until("the summary", async () => (await client.ok("GET", "/v1/tokens?since=0&zone=UTC") as { days: Day[] }).days.some((d) => d.purpose === "summary" && d.totals.final.input > 0))

  // A restart in between loses nothing of it. One made anew can cover more, and then the small model below fits at once.
  await h.kill()
  p.sums = async () => facts("- The story has a green canoe.")
  await h.start()
  for (let n = 6; !client.state.chats[chat.chat]!.summary; n++) { assert.ok(n < 12); await client.say(chat.chat, part(n)); await client.answered(chat.chat) }
  const sent = JSON.stringify(p.asked.at(-1)!.body)
  assert.match(sent, /green canoe/)
  assert.match(sent, /- \\+"Never tell me how it ends\./)
  assert.doesNotMatch(sent, /"no count Part 1:/) // it can be found again, as a passage beside a message
  await expect(page.getByText("Part 1:").first()).toBeAttached()
  await expect(page.locator(".note")).toHaveCount(0)

  await page.getByRole("button", { name: "Fenir reads a summary of what is above" }).click()
  await expect(page.getByText("The story has a green canoe.")).toBeVisible()

  // What stays word for word is more than the small one holds, however much the summary took in, so that waits for a summary of its own.
  wait("- The canoe is still green.")
  for (const n of [12, 13]) { await client.say(chat.chat, part(n)); await client.answered(chat.chat) }
  await pick(page, "Tiny")
  const says = page.getByRole("status").filter({ hasText: "takes over" })
  await expect(says).toHaveText("Tiny takes over once the older part of this chat is summarized. Middle answers until then.")
  await write(page, "no count Not yet")
  await expect(answers(page).last()).toContainText("Not yet")
  assert.equal(p.asked.at(-1)!.body.model, "middle")
  go()
  await expect(says).toHaveCount(0)
  await write(page, "no count And now?")
  await expect(answers(page).last()).toContainText("And now?")
  const last = p.asked.at(-1)!.body
  assert.equal(last.model, "tiny")
  assert.match(JSON.stringify(last), /still green/)
  await expect(page.getByText("Part 1:").first()).toBeAttached()
})
