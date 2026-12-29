import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { describe, test } from "node:test"
import { apply, emptyState, type AppState, type Bot, type Update } from "@fenir/protocol"
import { until } from "../../runner/test/helpers.ts"
import { app } from "./app.ts"

/** What people see, without what only says how to keep up. */
const shown = ({ bots, chats, messages }: AppState) => ({ bots, chats, messages })
const long = "Once there was a wolf who counted: one, two, three, four, five, six, seven, eight, nine, ten, and é and 😀 too."

describe("keeping up", { tags: ["chat.reconnect"], concurrency: 2 }, () => {
  test("an app cut off at any point of an answer ends up as one that never was", async (t) => {
    const a = await app(t, { slowMs: 5 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const always = a.follow(ana, { state: await a.fresh(ana) })
    await always.has("start")
    const place = always.place!, before = always.state
    // Each of these is cut off after one more update than the one before it, and comes back at once.
    const apps = Array.from({ length: 20 }, async (_, i) => {
      let left = i + 1
      const first = a.follow(ana, { after: place, state: before, seen: (u) => { if (u.kind !== "changed" && --left === 0) void first.cut() } })
      await first.over
      return a.follow(ana, { after: first.place!, state: first.state })
    })
    await a.send(ana, chat, `slow ${long}`)
    const answer = await a.answered(ana, chat)
    assert.equal(answer.text, long)
    const want = shown(await a.fresh(ana))
    for (const f of [always, ...await Promise.all(apps)]) {
      await until("the end", () => f.state.messages[chat]?.at(-1)?.n === answer.n)
      assert.deepEqual(shown(f.state), want)
      assert.deepEqual(f.state.reload, [])
      await f.cut()
    }
  })

  test("the same, with the server restarted between", async (t) => {
    const a = await app(t, { slowMs: 5 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    let last = a.follow(ana, { state: await a.fresh(ana) })
    await last.has("start")
    // Halfway through one answer, and after it was finished.
    for (const text of [`slow ${long}`, "say Hello"]) {
      await a.send(ana, chat, text)
      if (text.startsWith("slow")) await until("half of it", () => last.got.filter((u) => u.kind === "text").length > 6)
      else await a.answered(ana, chat)
      await a.stop()
      await last.over
      await a.start()
      last = a.follow(ana, { after: last.place!, state: last.state })
      const end = await a.answered(ana, chat)
      await until("the end", () => last.state.messages[chat]?.at(-1)?.n === end.n)
      assert.deepEqual(shown(last.state), shown(await a.fresh(ana)))
      assert.ok(!last.got.some((u) => u.kind === "start-over"))
      assert.equal(end.state, text.startsWith("slow") ? "interrupted" : "done")
    }
    assert.equal(a.ai.asked.length, 2, "nothing is asked again by itself")
  })

  test("a chat read before an update and applied after it doesn't undo it", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), deleted = await a.chat(ana)
    await a.send(ana, chat, "say First")
    await a.answered(ana, chat)
    const f = a.follow(ana)
    await f.has("start")
    const early = await a.fresh(ana)
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { title: "Renamed" })
    await a.ok(ana, "DELETE", `/v1/chats/${deleted}`)
    await f.has("gone")
    const all: Update[] = [...Object.values(early.bots).map((bot): Update => ({ kind: "bot", bot })), ...Object.values(early.chats).map((chat): Update => ({ kind: "chat", chat })), ...Object.values(early.messages).flat().map((message): Update => ({ kind: "message", message }))]
    assert.deepEqual(shown(all.reduce(apply, f.state)), shown(await a.fresh(ana)))
  })

  test("a chat deleted while an app is away disappears there, and nothing holds its text", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), hanging = await a.chat(ana)
    const words = ["plum-and-custard", "rhubarb-and-ginger"]
    await a.send(ana, chat, `say ${words[0]}`)
    await a.answered(ana, chat)
    const f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    await f.cut()
    // This one is deleted while it is being answered.
    await a.send(ana, hanging, `hang ${words[1]}`)
    for (const c of [chat, hanging]) await a.ok(ana, "DELETE", `/v1/chats/${c}`)
    const back = a.follow(ana, { after: f.place!, state: f.state })
    await until("both gone", () => back.got.filter((u) => u.kind === "gone").length === 2)
    const [bot] = await a.bots(ana) as [Bot]
    assert.deepEqual([Object.keys(back.state.chats), back.state.messages], [[bot.chat], {}])
    const db = a.server.space(a.server.access(ana.person, ana.space))
    await until("the request to end", () => db.prepare("SELECT 1 FROM requests WHERE state = 'sent'").get() === undefined)
    const all = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((r) => JSON.stringify(db.prepare(`SELECT * FROM ${r.name}`).all())).join()
    for (const w of words) assert.ok(!all.includes(w))
    assert.equal(db.prepare("SELECT count(*) AS n FROM requests").get()!.n, 2, "what they cost stays")
    const folder = path.join(a.dir, "spaces", ana.space)
    for (const f of fs.readdirSync(folder).filter((f) => f.startsWith("space.db"))) for (const w of words) assert.ok(!fs.readFileSync(path.join(folder, f), "latin1").includes(w), f)
    assert.equal((await a.call(ana, "POST", "/v1/chats", { id: chat, bot: bot.id })).status, 409, "the ID stays used")
  })

  test("a place that isn't known here starts over", async (t) => {
    const a = await app(t), b = await app(t), ana = a.person("Ana", "owner"), bob = b.person("Bob", "owner"), ben = a.person("Ben")
    await a.chat(ana)
    const start = async (x: typeof a, d: typeof ana) => { const f = x.follow(d); await f.has("start"); await f.cut(); return f.place! }
    const own = await start(a, ana), [house, space, n] = JSON.parse(Buffer.from(own, "base64url").toString()) as [string, string, number]
    const made = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url")
    for (const place of [await start(b, bob), await start(a, ben), "", "nonsense", made([]), made([house]), made([house, space, n + 1]), made([house, space, -1]), made([house, space, "1"]), made([house, ben.space, 0]), made([house, space, n, 1])]) {
      const f = a.follow(ana, { after: place, state: { ...emptyState, reload: ["x"] } })
      await f.has("start-over")
      assert.deepEqual([f.got.length, f.state], [1, emptyState], place)
      assert.equal(f.place, own)
      await f.cut()
    }
  })

  test("an app that stops reading is cut off, and the others get everything meanwhile", async (t) => {
    const a = await app(t, { lookEveryMs: 300 }), ana = a.person("Ana", "owner"), chat = await a.chat(ana)
    const f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    const place = f.place!, stuck = net.connect(Number(new URL(a.base).port), "127.0.0.1") // nothing reads from it yet
    stuck.write(`GET /v1/updates HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${ana.secret}\r\n\r\n`)
    await once(stuck, "readable")
    // More than the system's own buffers and ours hold together.
    const big = "x".repeat(900_000)
    for (let i = 0; i < 12; i++) {
      await a.send(ana, chat, `say${" "}${i}`)
      await a.answered(ana, chat)
      await a.ok(ana, "POST", `/v1/chats/${chat}/messages`, { id: randomUUID(), text: `limit ${i} ${big}` })
      await a.answered(ana, chat)
    }
    await new Promise((r) => setTimeout(r, 1000)) // several looks
    let read = 0
    stuck.on("error", () => {}).on("data", (d) => { read += d.length })
    await once(stuck, "close")
    assert.ok(read < 12 * big.length, "it got only what was on its way")
    const want = shown(await a.fresh(ana))
    const last = want.messages[chat]!.at(-1)!
    await until("all of it", () => f.state.messages[chat]?.at(-1)?.n === last.n)
    assert.deepEqual(shown(f.state), want)
    assert.ok(f.open)
    // It catches up from where it was, however much that is.
    const back = a.follow(ana, { after: place, state: emptyState })
    await until("all of it", () => back.state.messages[chat]?.at(-1)?.n === last.n)
    assert.deepEqual(back.state.messages, want.messages)
  })

  test("a browser that reconnects by itself says its place in a header", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), old = a.follow(ana)
    await old.has("start")
    const chat = await a.chat(ana)
    await old.has("chat")
    const res = await fetch(`${a.base}/v1/updates?after=nonsense`, { headers: { authorization: `Bearer ${ana.secret}`, "last-event-id": JSON.stringify(old.place).slice(1, -1) } })
    assert.equal(res.headers.get("content-type"), "text/event-stream")
    await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { title: "New" })
    let text = ""
    for await (const part of res.body!) { text += new TextDecoder().decode(part); if (text.includes("New")) break }
    assert.ok(!text.includes("start"))
  })
})

test("an ended session gets no more updates, and every other connection carries on", { tags: ["account.end-session"] }, async (t) => {
  const a = await app(t, { lookEveryMs: 100 }), ana = a.person("Ana", "owner"), ben = a.person("Ben")
  const devices = [ana, a.device(ana.person), a.device(ana.person), ben, a.device(ben.person)]
  const all = devices.map((d) => a.follow(d))
  for (const f of all) await f.has("start")
  await a.ok(ana, "DELETE", `/v1/devices/${devices[1]!.session}`)
  await all[1]!.over
  // Another program did this one, as reset-password does, so nothing told the server.
  a.server.db.prepare("DELETE FROM sessions WHERE id = ?").run(devices[4]!.session)
  await all[4]!.over
  const chats = [await a.chat(ana), await a.chat(ben)]
  await a.send(ben, chats[1]!, "say Hello")
  for (const [i, chat] of [[0, 0], [2, 0], [3, 1]] as const) await until("the chat", () => all[i]!.state.chats[chats[chat]!])
  assert.deepEqual(all.map((f) => f.open), [true, false, true, true, false])
  for (const i of [1, 4]) assert.ok(!all[i]!.got.some((u) => u.kind === "chat"))
  assert.ok(all[2]!.got.some((u) => u.kind === "changed" && u.what === "devices"))
  assert.equal((await a.call(devices[1]!, "GET", "/v1/updates")).status, 401)
})
