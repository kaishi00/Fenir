// What was read is one thing for all of a person's devices, and the server keeps it.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { describe, test } from "node:test"
import type { Chat, Message } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app, type App, type Device } from "./app.ts"

const get = async (a: App, d: Device, chat: string): Promise<Chat> => (await a.ok(d, "GET", `/v1/chats/${chat}`)).chat
const read = async (a: App, d: Device, chat: string, message: string): Promise<Chat> => (await a.ok(d, "PUT", `/v1/chats/${chat}/read`, { message })).chat
const unread = (c: Chat) => c.answered !== null && c.answered > c.read
const said = async (a: App, d: Device, chat: string, text: string): Promise<Message> => { await a.send(d, chat, text); return a.answered(d, chat) }

describe("read on one device, read on all", { tags: ["chat.read"] }, () => {
  test("an answer is unread until one device says it was read, and the others hear so", async (t) => {
    const a = await app(t), phone = a.person("Ana", "owner"), computer = a.device(phone.person), chat = await a.chat(phone)
    assert.deepEqual([(await get(a, phone, chat)).read, (await get(a, phone, chat)).answered], [0, null])
    const f = a.follow(computer, { state: await a.fresh(computer) })
    await f.has("start")
    const m = await said(a, phone, chat, "say Hello")
    await until("the answer on the computer", () => f.state.chats[chat]!.answered === m.created)
    assert.ok(unread(f.state.chats[chat]!))
    assert.ok(!unread(await read(a, phone, chat, m.id)))
    await until("the computer to hear of it", () => !unread(f.state.chats[chat]!))
    assert.deepEqual(f.state.chats[chat], await get(a, computer, chat))
  })

  test("a device that was away hears of it when it is back", async (t) => {
    const a = await app(t), phone = a.person("Ana", "owner"), computer = a.device(phone.person), chat = await a.chat(phone)
    const m = await said(a, phone, chat, "say Hello"), f = a.follow(computer, { state: await a.fresh(computer) })
    await f.has("start")
    await f.cut()
    await read(a, phone, chat, m.id)
    const back = a.follow(computer, { after: f.place!, state: f.state })
    await until("the read", () => !unread(back.state.chats[chat]!))
  })

  test("a late read of an older answer leaves a newer one unread, and changes nothing twice", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const first = await said(a, ana, chat, "say One"), second = await said(a, ana, chat, "say Two")
    assert.ok(unread(await read(a, ana, chat, first.id)))
    const done = await read(a, ana, chat, second.id)
    assert.ok(!unread(done))
    assert.deepEqual(await read(a, ana, chat, first.id), done)
    assert.deepEqual(await read(a, ana, chat, second.id), done)
  })

  test("an answer that is still being written can't be read to its end yet", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const { message } = await a.send(ana, chat, `slow ${"word ".repeat(10)}`), writing = (await a.messages(ana, chat)).at(-1)!
    assert.notEqual(writing.id, message.id)
    await read(a, ana, chat, writing.id)
    await a.send(ana, chat, "hang") // it waits behind the first, and says nothing about how that one will end
    await until("the first answer", async () => (await a.messages(ana, chat)).some((m) => m.id === writing.id && m.from === "model" && m.state === "done"))
    assert.ok(unread(await get(a, ana, chat)))
  })

  test("whoever writes, asks again or stops an answer has read what was there", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await said(a, ana, chat, "fail")
    const failed = (await a.messages(ana, chat)).at(-1)!
    assert.ok(unread(await get(a, ana, chat)))
    await a.ok(ana, "POST", `/v1/chats/${chat}/again`, { message: failed.id })
    assert.equal((await get(a, ana, chat)).read, failed.created)
    const again = await a.answered(ana, chat)
    assert.ok(unread(await get(a, ana, chat)))
    await a.send(ana, chat, "hang")
    assert.equal((await get(a, ana, chat)).read, again.created)
    const hangs = (await a.messages(ana, chat)).at(-1)!
    await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: hangs.id })
    const stopped = await get(a, ana, chat)
    assert.deepEqual([stopped.answered, stopped.read], [hangs.created, hangs.created])
  })

  test("an answer that broke off when the server stopped is unread", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    await a.send(ana, chat, "hang")
    a.db(ana).prepare("UPDATE messages SET began = NULL WHERE state = 'writing'").run() // as one of an older Fenir, which doesn't go on by itself
    await a.stop()
    await a.start()
    const c = await get(a, ana, chat)
    assert.deepEqual([c.ended, unread(c)], ["interrupted", true])
  })

  test("only a message of that chat can be read in it", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), other = await a.chat(ana), m = await said(a, ana, other, "say Hello")
    for (const message of [m.id, randomUUID()]) assert.equal((await a.call(ana, "PUT", `/v1/chats/${chat}/read`, { message })).status, 404)
    assert.equal((await a.call(ana, "PUT", `/v1/chats/${chat}/read`, {})).status, 400)
  })

  test("a folder from before this was kept opens with every chat read", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), empty = await a.chat(ana)
    await said(a, ana, chat, "say Hello")
    const cut = await a.chat(ana)
    await a.send(ana, cut, "hang")
    await a.send(ana, cut, "say And then?") // written while the answer still was
    await a.stop()
    const db = new DatabaseSync(path.join(a.dir, "spaces", ana.space, "space.db"))
    db.exec("ALTER TABLE chats DROP COLUMN read; DELETE FROM steps WHERE name = 'read'")
    db.close()
    await a.start()
    const c = await get(a, ana, chat)
    assert.ok(c.answered !== null && !unread(c))
    assert.equal((await get(a, ana, empty)).answered, null)
    assert.ok(unread(await get(a, ana, cut))) // it broke off just now
    await said(a, ana, chat, "say And now?")
    assert.ok(unread(await get(a, ana, chat)))
  })
})
