import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { parseBots, parseModels } from "@fenir/protocol"
import { answers, expect, house, write, type Page } from "./house.ts"
import { conversation, provider } from "./provider.ts"

/** Ana with two bots and a model, as a client without a browser. `enter`: a browser of hers. */
async function ana(t: TestContext) {
  const p = await provider({ slowMs: 150 }), h = await house(t)
  t.after(() => p.close())
  const client = await h.owner("Ana")
  await client.listen(t)
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: p.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref
  await h.bot((await client.ok("GET", "/v1/me")).person, "Kiko")
  const bots = parseBots(await client.ok("GET", "/v1/bots"))
  for (const b of bots) await client.ok("PATCH", `/v1/bots/${b.id}`, { model })
  return {
    p, h, client, fenir: bots.find((b) => b.name === "Fenir")!, kiko: bots.find((b) => b.name === "Kiko")!,
    enter: (kind: "computer" | "phone"): Promise<Page> => h.enter("Ana", kind),
  }
}

test("from Home, Ana goes on with a bot's Bot Chat or starts a session, with two bots, on two devices", { tags: ["bot.conversations", "chat.activity"] }, async (t) => {
  const { p, h, client, fenir, kiko, enter } = await ana(t)
  const computer = await enter("computer"), phone = await enter("phone")
  await phone.getByRole("link", { name: "Chats", exact: true }).click()
  const said: Record<string, string[]> = {}
  for (const bot of [fenir, kiko]) for (const kind of ["Bot Chat", "New session"]) {
    const words = `${bot.name} hears this in a ${kind}`
    await computer.getByRole("link", { name: "Home", exact: true }).click()
    await computer.getByRole("button", { name: /, bot$/ }).click()
    await computer.getByRole("menuitemradio", { name: bot.name }).click()
    await computer.getByRole("radio", { name: kind }).click()
    await write(computer, `slow ${words}, word after word after word after word.`)
    // Both devices say that it is being written, wherever one looks.
    const row = kind === "Bot Chat" ? new RegExp(`^${bot.name}.*Writing$`) : new RegExp(`^With ${bot.name}: .*Writing$`)
    await Promise.all([expect(computer.getByRole("link", { name: row })).toBeVisible(), expect(phone.getByRole("link", { name: row })).toBeVisible()])
    await expect(answers(computer)).toHaveCount(1)
    await expect(answers(computer)).toContainText(`${words}, word after word after word after word.`)
    await expect(answers(computer).locator(".unseen", { hasText: bot.name }).first()).toHaveText(bot.name)
    await expect(phone.getByRole("link", { name: /Writing$/ })).toHaveCount(0)
    const chat = new URL(computer.url()).pathname.split("/").pop()!
    assert.equal(chat === bot.chat, kind === "Bot Chat")
    assert.equal(client.state.chats[chat]!.bot, bot.id)
    said[chat] = [words]
  }
  // Each request held one conversation, and named its bot.
  assert.equal(p.asked.length, 4)
  const all = Object.values(said).flat()
  p.asked.forEach((a, i) => {
    const whole = JSON.stringify(a.body.messages)
    assert.deepEqual(all.filter((w) => conversation(a.body.messages).includes(w)), [all[i]])
    assert.ok(!whole.includes(i < 2 ? "Kiko" : "Fenir hears")) // nothing that the other bot was told
    assert.ok(whole.includes(i < 2 ? "Fenir" : "Kiko"))
  })
  // The phone goes on with each of the four, which it never had open, and all three have the same bot in it.
  await client.ok("PATCH", `/v1/chats/${Object.keys(said)[1]}`, { title: "Another name" }) // so that nothing goes by the title
  for (const [i, [chat, words]] of Object.entries(said).entries()) {
    const bot = i < 2 ? "Fenir" : "Kiko"
    await phone.goto(`${h.base}/chat/${chat}`)
    await expect(answers(phone)).toHaveCount(1)
    await expect(answers(phone)).toContainText(words[0]!)
    words.push(`Part two of number ${i}`)
    await write(phone, `say ${words[1]}`)
    await computer.goto(`${h.base}/chat/${chat}`)
    for (const page of [phone, computer]) {
      await expect(answers(page)).toHaveCount(2)
      await expect(answers(page).last()).toContainText(words[1]!)
      await expect(answers(page).getByText(bot, { exact: true })).toHaveCount(2)
    }
    await client.answered(chat)
    assert.equal(client.state.bots[client.state.chats[chat]!.bot]!.name, bot)
    // All that was said in this one before, and nothing of the other three.
    const { system, rest } = parts(p.asked.at(-1)!.body)
    assert.match(system, new RegExp(`Your name is ${bot}\\.`))
    assert.deepEqual(Object.values(said).flat().filter((w) => rest.includes(w)), words)
  }
  assert.equal(p.asked.length, 8)
})
/** What a model was told about itself, and what was said. */
const parts = (body: any) => ({ system: JSON.stringify(body.messages.filter((m: any) => m.role === "system" || m.role === "developer")), rest: conversation(body.messages.filter((m: any) => m.role === "user" || m.role === "assistant")) })

test("on a slow connection Ana sees her saved chat at once, then what's new, and what she sends is there once", { tags: ["app.saved-copy", "app.slow-connection", "chat.reconnect"] }, async (t) => {
  const { p, h, client, fenir, enter } = await ana(t), phone = await enter("phone")
  await client.say(fenir.chat, "say The kettle is on")
  await client.answered(fenir.chat)
  await phone.goto(`${h.base}/chat/${fenir.chat}`)
  await expect(answers(phone)).toContainText("The kettle is on")
  await phone.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await phone.waitForTimeout(1500) // it saves once a second

  // She puts it away. Meanwhile her other device goes on.
  await phone.goto("about:blank")
  await client.say(fenir.chat, "say The toast is done")
  await client.answered(fenir.chat)
  const net = await phone.context().newCDPSession(phone)
  await net.send("Network.enable")
  await net.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 })
  await phone.goto(`${h.base}/chat/${fenir.chat}`, { waitUntil: "commit" })
  await expect(answers(phone).first()).toContainText("The kettle is on", { timeout: 1500 })
  await write(phone, "say And the tea?")
  await expect(phone.getByText("say And the tea?")).toBeVisible({ timeout: 300 })
  await expect(answers(phone)).toHaveCount(3)
  await expect(answers(phone).nth(1)).toContainText("The toast is done")
  await expect(answers(phone).last()).toContainText("And the tea?")

  // The server goes away while a message is on its way, and comes back.
  await h.kill()
  await write(phone, "say Still there?")
  await expect(phone.getByText("say Still there?")).toBeVisible({ timeout: 300 })
  await expect(phone.getByText("No connection to Fenir.")).toBeVisible()
  await h.start()
  await expect(answers(phone)).toHaveCount(4, { timeout: 20_000 })
  await expect(answers(phone).last()).toContainText("Still there?")
  assert.equal(p.asked.length, 4)
  const all = (await client.ok("GET", `/v1/chats/${fenir.chat}/messages`)).messages as { from: string; text: string }[]
  assert.deepEqual(all.filter((m) => m.from === "person").map((m) => m.text), ["say The kettle is on", "say The toast is done", "say And the tea?", "say Still there?"])
  await expect(phone.locator(".said")).toHaveCount(4)
})

test("on a slow connection, a phone that missed more than 200 changes isn't kept waiting by them", { tags: ["app.saved-copy", "app.slow-connection"] }, async (t) => {
  const { p, h, client, fenir, kiko, enter } = await ana(t), phone = await enter("phone"), ids = Array.from({ length: 30 }, () => randomUUID())
  for (const [i, id] of ids.entries()) await client.ok("POST", "/v1/chats", { id, bot: kiko.id, title: `Old name ${i}` })
  await client.say(fenir.chat, "say The kettle is on")
  await client.answered(fenir.chat)
  await phone.goto(`${h.base}/chat/${fenir.chat}`)
  await expect(answers(phone)).toContainText("The kettle is on")
  await phone.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await phone.waitForTimeout(1500) // it saves once a second
  await phone.goto("about:blank")

  // 600 KB of talk in other chats, which would take 12 seconds to arrive, and a new answer in this one.
  const much = "The river bends here, and then it bends again. ".repeat(210), before = client.got.length
  for (const id of ids) { await client.say(id, `say ${much}`); await client.answered(id) }
  for (const [i, id] of ids.entries()) for (const n of [1, 2, 3, 4]) await client.ok("PATCH", `/v1/chats/${id}`, { title: n === 4 ? `New name ${i}` : `Name ${n}` })
  await client.say(fenir.chat, "say The toast is done")
  await client.answered(fenir.chat)
  assert.ok(client.got.slice(before).filter((u) => u.kind !== "text").length > 200)

  const net = await phone.context().newCDPSession(phone)
  await net.send("Network.enable")
  await net.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 50_000 })
  await phone.goto(`${h.base}/chat/${fenir.chat}`, { waitUntil: "commit" })
  await expect(answers(phone).first()).toContainText("The kettle is on", { timeout: 1500 })
  await write(phone, "say And the tea?")
  await expect(phone.getByText("say And the tea?")).toBeVisible({ timeout: 300 })
  await expect(answers(phone).last()).toContainText("And the tea?", { timeout: 6000 })
  await expect(answers(phone)).toHaveCount(3)
  await expect(answers(phone).nth(1)).toContainText("The toast is done")
  await phone.goto(`${h.base}/chats`)
  await expect(phone.getByRole("link", { name: /New name \d+/ })).toHaveCount(30)
  await expect(phone.getByRole("link", { name: /Old name|Name \d/ })).toHaveCount(0)
  assert.equal(p.asked.length, 33)
})

test("Ana stops an answer on one device, and the next question is answered on both", { tags: ["chat.reply"] }, async (t) => {
  const { p, client, fenir, enter } = await ana(t), phone = await enter("phone")
  await phone.goto((await phone.evaluate(() => location.origin)) + `/chat/${fenir.chat}`)
  await write(phone, `slow ${"and on and on ".repeat(20)}`)
  await expect(answers(phone)).toContainText("and on and on")
  await write(phone, "say The next one")
  await expect(phone.getByText("say The next one")).toBeVisible()
  await phone.getByRole("button", { name: "Stop" }).click()
  await expect(answers(phone).first()).toContainText("Stopped. What was written stays.")
  await expect(answers(phone).last()).toContainText("The next one")
  const last = await client.answered(fenir.chat), all = client.state.messages[fenir.chat]!
  assert.equal(last.text, "The next one")
  assert.deepEqual(all.filter((m) => m.from === "model").map((m) => m.state), ["stopped", "done"])
  assert.equal(p.writing, 0) // the model service was told too
  assert.equal(p.asked.length, 2)
})

test("an answer that broke off when the server died stays, and is asked for again only when Ana says so", { tags: ["chat.recover"] }, async (t) => {
  const { p, h, client, fenir, enter } = await ana(t), computer = await enter("computer")
  await computer.goto(`${h.base}/chat/${fenir.chat}`)
  await write(computer, "slow The canoe story, from the start to the very end of it, told slowly by the fire, with every bend that the river takes on its way to the sea")
  await expect(answers(computer)).toContainText("told slowly") // about 2 seconds in, and the server saves what arrived once a second
  await h.kill()
  await h.start()
  await expect(answers(computer)).toContainText("The answer was cut off.", { timeout: 20_000 })
  await expect(answers(computer)).toContainText("The canoe")
  assert.equal(p.asked.length, 1)
  await computer.getByRole("button", { name: "Ask again" }).click()
  await expect(answers(computer)).toHaveCount(2)
  await expect(answers(computer).last()).toContainText("The canoe story, from the start to the very end of it, told slowly by the fire, with every bend that the river takes on its way to the sea")
  await client.answered(fenir.chat)
  assert.equal(p.asked.length, 2)
})
