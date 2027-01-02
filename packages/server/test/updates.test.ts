import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { describe, test } from "node:test"
import { apply, emptyState, loaded, parseChats, parseNext, type AppState, type Bot, type Update } from "@fenir/protocol"
import { folder, until } from "../../runner/test/helpers.ts"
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
      assert.equal(end.state, "done")
    }
    assert.equal(a.ai.asked.length, 3, "the first goes on by itself, and nothing else is asked again")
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

  test("after a restart an app gets what it missed and nothing else", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), [one, two] = [await a.chat(ana), await a.chat(ana)]
    for (const c of [one, two]) { await a.send(ana, c, "say Before"); await a.answered(ana, c) }
    const f = a.follow(ana, { state: await a.fresh(ana) })
    await f.has("start")
    await f.cut()
    const restart = async () => { await a.stop(); await a.start() }
    const back = async () => {
      const now = a.follow(ana, { after: f.place!, state: f.state })
      await until("the end", async () => JSON.stringify(shown(now.state)) === JSON.stringify(shown(await a.fresh(ana))) && now.got.length >= 4)
      await now.cut()
      return now.got.filter((u) => u.kind !== "changed")
    }
    await restart()
    assert.deepEqual(await back(), [], "nothing changed, so nothing comes")
    await a.ok(ana, "PATCH", `/v1/chats/${one}`, { title: "Another" })
    for (let i = 0; i < 3; i++) await restart()
    assert.deepEqual((await back()).map((u) => u.kind === "chat" ? u.chat.title : u.kind), ["Another"])
  })

  test("after an older backup is put back, only places that it doesn't know start over", async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), backup = `${folder(t)}/backup`
    const place = async () => { const f = a.follow(ana); await f.has("start"); await f.cut(); return f.place! }
    const rename = (title: string) => a.ok(ana, "PATCH", `/v1/chats/${chat}`, { title })
    const before = await place()
    await rename("Saved")
    await a.stop()
    fs.cpSync(a.dir, backup, { recursive: true })
    await a.start()
    await rename("Lost")
    const lost = await place()
    await a.stop()
    fs.rmSync(a.dir, { recursive: true })
    fs.cpSync(backup, a.dir, { recursive: true })
    await a.start()
    for (let i = 0; i < 5; i++) await rename(`After ${i}`) // more than was lost, so the numbers alone wouldn't show it
    const known = a.follow(ana, { after: before }), unknown = a.follow(ana, { after: lost })
    await unknown.has("start-over")
    await until("the title", () => known.state.chats[chat]?.title === "After 4")
    assert.ok(!known.got.some((u) => u.kind === "start-over"))
  })

  test("a place that isn't known here starts over", async (t) => {
    const a = await app(t), b = await app(t), ana = a.person("Ana", "owner"), bob = b.person("Bob", "owner"), ben = a.person("Ben")
    await a.chat(ana)
    const start = async (x: typeof a, d: typeof ana) => { const f = x.follow(d); await f.has("start"); await f.cut(); return f.place! }
    const own = await start(a, ana), [began, n] = JSON.parse(Buffer.from(own, "base64url").toString()) as [string, number]
    const made = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url")
    for (const place of [await start(b, bob), await start(a, ben), "", "nonsense", made([]), made([began]), made([began, n + 1]), made([began, -1]), made([began, "1"]), made(["x", 0]), made([null, 0]), made([began, n, 1])]) {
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
    // So much would keep a slow connection busy for minutes, with everything new behind it.
    const back = a.follow(ana, { after: place })
    await until("what has no place", () => back.got.length === 17)
    assert.deepEqual([back.got[0]!.kind, back.place], ["far-behind", f.place])
  })

  test("every chat says what is going on in it, also to an app that has only the list", { tags: ["chat.activity"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben"), [slow, quiet, stuck] = [await a.chat(ana), await a.chat(ana), await a.chat(ana)]
    const seen: string[] = [], f = a.follow(ana, { state: await a.fresh(ana), seen: (u) => { if (u.kind === "chat" && u.chat.id === slow && seen.at(-1) !== u.chat.doing) seen.push(u.chat.doing) } })
    await f.has("start")
    const doing = async () => Object.fromEntries(parseChats(await a.ok(ana, "GET", "/v1/chats")).map((c) => [c.id, c.doing]))
    await a.send(ana, stuck, "hang")
    await a.send(ana, slow, `slow ${"word ".repeat(20)}`)
    await a.send(ana, slow, "say The second")
    await until("words", () => f.state.chats[slow]!.doing === "writing")
    const list = await doing()
    assert.deepEqual([list[slow], list[quiet], list[stuck]], ["writing", "nothing", "thinking"])
    assert.ok(parseChats(await a.ok(ben, "GET", "/v1/chats")).every((c) => c.doing === "nothing"))
    await until("both answers", () => f.state.messages[slow]!.filter((m) => m.from === "model" && m.state === "done").length === 2 && f.state.chats[slow]!.doing === "nothing")
    assert.deepEqual(seen, ["thinking", "writing", "nothing", "thinking", "writing", "nothing"])
    // A server that stops takes the rest with it, and the app hears so when it is back.
    const place = f.place!, state = f.state
    assert.equal(state.chats[stuck]!.doing, "thinking")
    a.db(ana).prepare("UPDATE messages SET began = NULL WHERE state = 'writing'").run() // as one of an older Fenir, which doesn't go on by itself
    await a.stop()
    await a.start()
    const back = a.follow(ana, { after: place, state })
    await until("it to be over", () => back.state.chats[stuck]!.doing === "nothing")
  })

  test("lists and chats come in pages, and each says where the next one starts", { tags: ["app.slow-connection"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), other = a.bot(ana, "Kiko"), made: string[] = []
    for (let i = 0; i < 130; i++) made.push(await a.chat(ana))
    const first = await a.ok(ana, "GET", "/v1/chats"), next = parseNext(first)!, ids = parseChats(first).map((c) => c.id)
    assert.deepEqual([ids.length, ids.includes(other.chat)], [102, true], "both Bot Chats, and 100 sessions")
    await a.ok(ana, "DELETE", `/v1/chats/${ids.at(-1)}`) // the next page doesn't need it
    const second = await a.ok(ana, "GET", `/v1/chats?before=${next}`)
    assert.deepEqual([parseChats(second).length, parseNext(second)], [30, null])
    assert.deepEqual([...ids, ...parseChats(second).map((c) => c.id)].sort(), [...made, ...(await a.bots(ana)).map((b) => b.chat)].sort())
    for (const bad of ["", "x", "1_"]) assert.equal((await a.call(ana, "GET", `/v1/chats?before=${bad}`)).status, 404, bad)
    const chat = made[0]!
    for (let i = 0; i < 26; i++) { await a.send(ana, chat, `say ${i}`); await a.answered(ana, chat) }
    const page = await a.ok(ana, "GET", `/v1/chats/${chat}/messages`), rest = await a.ok(ana, "GET", `/v1/chats/${chat}/messages?before=${parseNext(page)}`)
    assert.deepEqual([page.messages.length, rest.messages.length, rest.next], [50, 2, null])
  })

  test("an app that was away for long isn't sent all of it, and still ends up with all that is there", { tags: ["app.saved-copy"] }, async (t) => {
    const a = await app(t, { mostMissed: 10 }), ana = a.person("Ana", "owner"), [chat, gone, quiet] = [await a.chat(ana), await a.chat(ana), await a.chat(ana)]
    for (const c of [chat, gone]) { await a.send(ana, c, "say Before"); await a.answered(ana, c) }
    const saved = await a.fresh(ana), f = a.follow(ana, { state: saved })
    await f.has("start")
    await f.cut()
    // Ten changes are sent.
    for (let i = 0; i < 10; i++) await a.ok(ana, "PATCH", `/v1/chats/${chat}`, { title: `Title ${i}` })
    await a.ok(ana, "PATCH", `/v1/chats/${quiet}`, { title: "Quiet" })
    const near = a.follow(ana, { after: f.place!, state: f.state })
    await until("both titles", () => near.state.chats[chat]!.title === "Title 9" && near.state.chats[quiet]!.title === "Quiet")
    assert.ok(!near.got.some((u) => u.kind === "far-behind"))
    await near.cut()
    await a.ok(ana, "DELETE", `/v1/chats/${gone}`)
    for (let i = 0; i < 30; i++) { await a.send(ana, chat, `say ${i}`); await a.answered(ana, chat) }
    const far = a.follow(ana, { after: f.place!, state: f.state })
    await until("what has no place", () => far.got.length >= 17)
    assert.deepEqual(far.got.map((u) => u.kind === "changed" ? u.what : u.kind), ["far-behind", "me", "devices", "people", "profile", "models", "memory", "schedules", "tasks", "files", "skills", "web", "repositories", "machines", "away", "handing", "events"])
    assert.deepEqual(far.state.messages, Object.fromEntries(Object.entries(saved.messages).filter(([c]) => c !== gone)), "the saved copy stays, but for the deleted chat")
    await a.send(ana, chat, "say After")
    await until("the new answer", () => far.state.messages[chat]!.at(-1)!.text === "After")
    assert.ok(!far.state.chats[gone])
    for (const bot of await a.bots(ana)) far.state = apply(far.state, { kind: "bot", bot })
    for (const chat of parseChats(await a.ok(ana, "GET", "/v1/chats"))) far.state = apply(far.state, { kind: "chat", chat })
    far.state = loaded(far.state, chat, await a.messages(ana, chat))
    const want = await a.fresh(ana)
    assert.deepEqual([far.state.bots, far.state.chats, far.state.messages[chat], far.state.messages[gone]], [want.bots, want.chats, want.messages[chat], undefined])
    assert.deepEqual(far.state.reload, [])
  })

  test("how much an app missed is counted in bytes, not in letters", { tags: ["app.slow-connection"] }, async (t) => {
    const a = await app(t), ana = a.person("Ana", "owner"), chat = await a.chat(ana), f = a.follow(ana)
    await f.has("start")
    await f.cut()
    await a.send(ana, chat, `say ${"語".repeat(50_000)}`) // 150 KB, and as much again in the answer
    await a.answered(ana, chat)
    const back = a.follow(ana, { after: f.place! })
    await back.has("far-behind")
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
