// How fast the server answers after years of use. `pnpm test:joined` runs this by itself, since the browsers of the
// other tests would take the processor it measures.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { parseBots, type Bot } from "@fenir/protocol"
import { nextN } from "../packages/server/src/chats.ts"
import { transaction } from "../packages/server/src/storage.ts"
import { until } from "../packages/runner/test/helpers.ts"
import { house, type Client } from "./house.ts"
import { provider } from "./provider.ts"

const sessions = 5000, long = 3000, writing = 10
type Someone = { person: string; bot: Bot }
const words = "The tomatoes need water, and someone has to look after the fence behind the shed before the wind comes back. "

test(`with ${sessions} chats, one of ${long} messages and ${writing} answers being written, the server still answers at once`, async (t) => {
  const p = await provider({ slowMs: 50 })
  t.after(() => p.close())
  const h = await house(t)
  const ana = await h.owner("Ana"), ben = await h.join(ana, "Ben"), account = randomUUID()
  await ana.ok("POST", "/v1/accounts", { id: account, kind: "address", provider: "openai", name: "Home server", address: p.address })
  await ana.ok("PUT", `/v1/accounts/${account}/share`, { on: true, limits: [] })
  const model = { account, model: "large" }
  const [her, his] = await Promise.all([ana, ben].map(async (c) => {
    const [bot] = parseBots(await c.ok("GET", "/v1/bots"))
    await c.ok("PATCH", `/v1/bots/${bot!.id}`, { model })
    return { person: (await c.ok("GET", "/v1/me")).person as string, bot: bot! }
  })) as [Someone, Someone]
  // Years of use, which nobody can wait for.
  await h.inside((server) => {
    const db = server.space(server.access(her.person, server.personalSpace(her.person)))
    const chat = db.prepare("INSERT INTO chats (id, bot, kind, n, title, created, active) VALUES (?, ?, 'session', ?, ?, ?, ?)")
    const said = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender) VALUES (?, ?, ?, ?, ?, 'person')")
    const answered = db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, account, model, state, count) VALUES (?, ?, ?, ?, ?, 'model', ?, 'large', 'done', ?)")
    const count = JSON.stringify({ kind: "final", tokens: { input: 200, output: 100, cached: null } }), start = Date.now() - 1e10
    const talk = (id: string, at: number, messages: number) => { for (let i = 0; i < messages; i += 2) {
      said.run(randomUUID(), id, nextN(db), at + i, `${words}${i}`)
      answered.run(randomUUID(), id, nextN(db), at + i + 1, words.repeat(4), account, count)
    } }
    transaction(db, () => {
      for (let i = 0; i < sessions; i++) { const id = randomUUID(); chat.run(id, her.bot.id, nextN(db), `Session ${i}`, start + i * 1000, start + i * 1000); talk(id, start + i * 1000, 4) }
      talk(her.bot.chat, start, long)
    })
  })

  await ana.listen(t)
  const start = async (c: Client, bot: string): Promise<() => Promise<boolean>> => {
    const id = randomUUID()
    await c.ok("POST", "/v1/chats", { id, bot })
    await c.ok("POST", `/v1/chats/${id}/messages`, { id: randomUUID(), text: `slow ${words.repeat(40)}` })
    return async () => (await c.ok("GET", `/v1/chats/${id}`)).chat.doing === "writing"
  }
  const all: (() => Promise<boolean>)[] = []
  for (let i = 0; i < writing; i++) all.push(await start(i % 2 ? ben : ana, (i % 2 ? his : her).bot.id))
  await until("the answers to begin", () => p.writing === writing)

  const took: Record<string, number[]> = {}
  const time = async (what: string, method: string, at: string, body?: unknown) => {
    const begun = performance.now(), got = await ana.ok(method, at, body)
    ;(took[what] ??= []).push(performance.now() - begun)
    return got
  }
  for (let i = 0; i < 20; i++) {
    const list = await time("the list", "GET", "/v1/chats")
    await time("the list's next page", "GET", `/v1/chats?before=${list.next}`)
    const page = await time("a page of messages", "GET", `/v1/chats/${her.bot.chat}/messages`)
    await time("an older page", "GET", `/v1/chats/${her.bot.chat}/messages?before=${page.next}`)
    await time("a sent message", "POST", `/v1/chats/${her.bot.chat}/messages`, { id: randomUUID(), text: "say Yes" })
  }
  assert.deepEqual(await Promise.all(all.map((still) => still())), Array(writing).fill(true))
  // The middle of the 20, because the computer that runs this does other things too. What is slow in Fenir is slow in most of them.
  for (const [what, times] of Object.entries(took)) {
    const middle = times.sort((a, b) => a - b)[10]!
    t.diagnostic(`${what}: ${middle.toFixed()} ms, at worst ${times.at(-1)!.toFixed()} ms`)
    assert.ok(middle < 100, `${what} took ${middle.toFixed()} ms or more in half of 20 tries`)
  }
})
