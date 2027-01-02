// Two people at once, in a browser each and with other devices of theirs beside it.
import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test, type TestContext } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { parseAsked, parseBots, parseChats, parseMessages, type Message } from "@fenir/protocol"
import { until } from "../packages/runner/test/helpers.ts"
import type { Server } from "../packages/server/src/storage.ts"
import { values } from "../scripts/stage2/live.ts"
import { answers, expect, house, write, type Client, type Page } from "./house.ts"
import { conversation, provider } from "./provider.ts"

type Who = "Ana" | "Ben"
type Person = { name: Who; client: Client; page: Page; id: string; bot: string; botChat: string; key: string; account: string }

/** Each has a key of their own at a provider, and Ana shares a model at an address of hers. */
async function both(t: TestContext, slowMs: number) {
  const p = await provider({ slowMs }), h = await house(t, "--provider-at", `openai=${p.providers.openai}`)
  t.after(() => p.close())
  p.models = [{ id: "gpt-5.4" }, { id: "gpt-5.4-mini" }]
  const owner = await h.owner("Ana"), clients = { Ana: owner, Ben: await h.join(owner, "Ben") }, family = randomUUID(), familyKey = "sk-of-the-family-0001"
  await owner.ok("POST", "/v1/accounts", { id: family, kind: "address", name: "Family", address: p.address, key: familyKey, models: ["small"] })
  await owner.ok("PUT", `/v1/accounts/${family}/share`, { on: true, limits: [] })
  const person = async (name: Who): Promise<Person> => {
    const client = clients[name], account = randomUUID(), key = `sk-of-${name}-${randomBytes(6).toString("hex")}-0001`
    await client.listen(t)
    await client.ok("POST", "/v1/accounts", { id: account, kind: "key", provider: "openai", key })
    const [bot] = parseBots(await client.ok("GET", "/v1/bots"))
    await client.ok("PATCH", `/v1/bots/${bot!.id}`, { model: { account, model: "gpt-5.4" } })
    return { name, client, account, key, id: (await client.ok("GET", "/v1/me")).person, bot: bot!.id, botChat: bot!.chat, page: await h.enter(name, name === "Ben" ? "phone" : "computer") }
  }
  const [ana, ben] = await Promise.all([person("Ana"), person("Ben")])
  return { p, h, ana, ben, family: { account: family, model: "small" }, familyKey }
}

/** All that a browser keeps of Fenir, and what is on the page. */
const held = (page: Page): Promise<string> => page.evaluate(async () => {
  const all: unknown[] = [document.documentElement.outerHTML, { ...localStorage }, { ...sessionStorage }]
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error) })
  for (const { name } of await indexedDB.databases()) {
    const db = await done(indexedDB.open(name!))
    for (const shelf of db.objectStoreNames) { const s = db.transaction(shelf).objectStore(shelf); all.push(await Promise.all([done(s.getAllKeys()), done(s.getAll())])) }
    db.close()
  }
  for (const name of await caches.keys()) { const c = await caches.open(name); for (const r of await c.keys()) all.push(r.url, await (await c.match(r))!.text()) }
  return JSON.stringify(all)
})
/** A chat as the browser saved it. */
const kept = (page: Page, chat: string): Promise<Message[] | undefined> => page.evaluate((chat) => new Promise<Message[] | undefined>((yes, no) => {
  const open = indexedDB.open("fenir")
  open.onerror = () => no(open.error)
  open.onsuccess = () => { const r = open.result.transaction("saved").objectStore("saved").get(`chat ${chat}`); r.onsuccess = () => { open.result.close(); yes(r.result) } }
}), chat)

/** Each of someone's words that is where only the other's may be. */
const found = (text: string, words: string[]) => words.filter((w) => text.includes(w))

test("Ana and Ben write 50 messages each side by side, with their own models and a shared one, and nothing of one is anywhere the other can see", { tags: ["models.shared", "chat.reply", "household.isolation"] }, async (t) => {
  const { p, h, ana, ben, family, familyKey } = await both(t, 10), words: Record<Who, string[]> = { Ana: [], Ben: [] }, chatOf = new Map<string, string>()
  const talk = async (x: Person): Promise<void> => {
    const shared = randomUUID()
    await x.client.ok("POST", "/v1/chats", { id: shared, bot: x.bot, model: family })
    for (const chat of [x.botChat, shared]) {
      await x.page.goto(`${h.base}/chat/${chat}`)
      for (let i = 1; i <= 25; i++) {
        const word = `${x.name}-${randomBytes(6).toString("hex")}`
        words[x.name].push(word)
        chatOf.set(word, chat)
        await write(x.page, `${i % 5 ? "say" : "slow"} ${word} is number ${i}`)
        await expect(answers(x.page)).toHaveCount(i)
        await expect(answers(x.page).last()).toContainText(`${word} is number ${i}`)
      }
      await x.client.answered(chat)
    }
  }
  await Promise.all([talk(ana), talk(ben)])

  // Every request had one chat in it, and went out with its own person's key or the shared one.
  assert.equal(p.asked.length, 100)
  for (const a of p.asked) {
    const has = found(conversation(a.body), [...words.Ana, ...words.Ben]), who = has[0]!.startsWith("Ana") ? ana : ben, other = who === ana ? words.Ben : words.Ana, chat = chatOf.get(has.at(-1)!)!
    assert.deepEqual([...new Set(has.map((w) => chatOf.get(w)))], [chat])
    assert.deepEqual(found(JSON.stringify(a.body), other), []) // nor in what the bot remembered
    assert.equal(a.key, chat === who.botChat ? who.key : familyKey)
  }
  await ana.page.waitForTimeout(1500) // both save once a second
  const log = h.log()
  for (const [me, them] of [[ana, ben], [ben, ana]] as const) {
    const theirs = [...words[them.name], them.key, them.botChat, them.account, familyKey]
    const seen = { browser: await held(me.page), updates: JSON.stringify(me.client.got) }
    for (const [where, text] of Object.entries(seen)) {
      assert.deepEqual(found(text, theirs), [], `${me.name}'s ${where}`)
      assert.equal(found(text, words[me.name]).length, 50, `${me.name}'s ${where}`) // so the search would have found the other's
    }
    assert.deepEqual(found(log, [...theirs, ...words[them.name]]), [])
  }
  // On the disk each one's words are in their own space, and no key can be read anywhere.
  const spaces = {} as Record<Who, string>, keys = [ana.key, ben.key, familyKey]
  const look = (server: Server): void => {
    assert.deepEqual(found(values(server.db), [...words.Ana, ...words.Ben, ...keys]), [])
    for (const [me, them] of [[ana, ben], [ben, ana]] as const) {
      const space = spaces[me.name] = server.personalSpace(me.id), text = values(server.space(server.access(me.id, space)))
      assert.deepEqual(found(text, [...words[them.name], ...keys]), [])
      assert.equal(found(text, words[me.name]).length, 50)
    }
  }
  await h.inside(look)
  for (const file of fs.readdirSync(h.dir, { recursive: true, encoding: "utf8" })) {
    const at = path.join(h.dir, file)
    if (!fs.statSync(at).isFile()) continue
    const text = fs.readFileSync(at, "latin1")
    assert.deepEqual(found(text, keys), [], file)
    for (const who of ["Ana", "Ben"] as const) if (!file.includes(spaces[who])) assert.deepEqual(found(text, words[who]), [], file)
  }
})

test("when everything goes wrong while both answers are written, all devices and the database agree afterwards, and each answer goes on or says why it can't", { tags: ["chat.recover", "chat.reconnect", "settings.live"] }, async (t) => {
  const { p, h, ana, ben, family } = await both(t, 80), text = "The river bends here, and then it bends again. ".repeat(25).trim()
  await ben.client.ok("PATCH", `/v1/bots/${ben.bot}`, { model: family })
  for (const x of [ana, ben]) { await x.page.goto(`${h.base}/chat/${x.botChat}`); await write(x.page, `slow ${text}`) }
  for (const x of [ana, ben]) await expect(answers(x.page)).toContainText("bends again. The river bends here, and then") // over a second in, and the server saves once a second

  // The provider closes a third answer's socket halfway. Ana's computer loses its connection, and she writes on.
  const third = randomUUID()
  await ben.client.ok("POST", "/v1/chats", { id: third, bot: ben.bot })
  await ben.client.say(third, "end early Only the first half")
  assert.equal((await ben.client.answered(third)).state, "interrupted")
  await ana.page.context().setOffline(true)
  await write(ana.page, "say While I was away")
  await expect(ana.page.getByText("say While I was away")).toBeVisible()
  // From another device she changes her model and her key, and sets Ben a limit that he has reached.
  const next = "sk-of-Ana-the-next-0002"
  await ana.client.ok("PATCH", `/v1/bots/${ana.bot}`, { model: { account: ana.account, model: "gpt-5.4-mini" } })
  await ana.client.ok("PUT", `/v1/accounts/${ana.account}`, { key: next })
  await ana.client.ok("PUT", `/v1/accounts/${family.account}/share`, { on: true, limits: [{ person: ben.id, tokens: 1, days: 30 }] })
  assert.equal(p.writing, 2) // none of it stopped an answer
  await h.kill()
  await h.start()
  await ana.page.context().setOffline(false)

  // Ana's answer goes on by itself, with the new model and the new key, and then her message goes out once. Ben is at his limit, so what had arrived stays.
  await expect(answers(ana.page)).toHaveCount(2, { timeout: 40_000 })
  await expect(answers(ana.page).first()).not.toContainText("The answer was cut off.")
  await expect(answers(ana.page).first()).toContainText(text)
  await expect(answers(ana.page).last()).toContainText("While I was away")
  await expect(answers(ben.page).first()).toContainText("The river bends here", { timeout: 20_000 })
  await expect(answers(ben.page).first()).toContainText("The answer was cut off.")
  await write(ben.page, "say Can I go on?")
  await expect(ben.page.getByRole("alert").filter({ hasText: "the limit that Ana set for you" })).toBeVisible()
  assert.deepEqual(p.asked.map((a) => [a.text, a.key, a.body.model]), [
    ...[`slow ${text}`, `slow ${text}`].map((said, i) => [said, i ? "sk-of-the-family-0001" : ana.key, i ? "small" : "gpt-5.4"]),
    ["end early Only the first half", "sk-of-the-family-0001", "small"], [`slow ${text}`, next, "gpt-5.4-mini"], ["say While I was away", next, "gpt-5.4-mini"],
  ])

  const server = new Map<string, Message[]>(), requests: number[] = []
  for (const x of [ana, ben]) for (const { id } of parseChats(await x.client.ok("GET", "/v1/chats"))) {
    await x.client.answered(id) // it has what the server has
    server.set(id, parseMessages(await x.client.ok("GET", `/v1/chats/${id}/messages`)))
    requests.push(parseAsked(await x.client.ok("GET", `/v1/chats/${id}/requests`)).filter((r) => r.count !== null).length)
  }
  for (const x of [ana, ben]) await until(`${x.name}'s browser to have the same`, async () => isDeepStrictEqual(await kept(x.page, x.botChat), server.get(x.botChat)))
  assert.equal(requests.reduce((a, b) => a + b), p.asked.length)
  await h.inside((s) => {
    for (const x of [ana, ben]) {
      const rows = s.space(s.access(x.id, s.personalSpace(x.id))).prepare("SELECT chat, id, text, state FROM messages ORDER BY created").all()
      for (const [chat, messages] of server) if (rows.some((r) => r.chat === chat)) assert.deepEqual(rows.filter((r) => r.chat === chat).map((r) => [r.id, r.text, r.state]), messages.map((m) => [m.id, m.text, m.from === "model" ? m.state : null]))
      assert.equal(new Set(rows.map((r) => r.id)).size, rows.length)
    }
  })
})
