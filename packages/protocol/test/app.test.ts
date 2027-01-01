import assert from "node:assert/strict"
import { test } from "node:test"
import { apply, emptyState, loaded, parseChats, parseMessage, parseNext, parseUpdate, readUpdates, type AppState, type Bot, type Chat, type Message, type Update } from "../src/index.ts"

const bot: Bot = { id: "b", n: 2, name: "Fenir", model: null, chat: "c", created: 1, personality: "", instructions: "", face: null, notices: true, web: true, browser: false, commands: "contained", administers: false }
const chat = (n: number, title = "A"): Chat => ({ id: "c", bot: "b", kind: "session", n, title, model: null, created: 1, active: 1, doing: "nothing", ended: null, read: 0, answered: null })
const answer = (n: number, text: string, state: "writing" | "done" = "writing"): Message => ({ id: "m2", chat: "c", n, created: 2, text, from: "model", model: { account: "a", model: "m" }, state })
const question: Message = { id: "m1", chat: "c", n: 1, created: 1, text: "Hi", from: "person" }
const text = (at: number, t: string, message = "m2"): Update => ({ kind: "text", chat: "c", message, at, text: t })
const run = (state: AppState, ...updates: Update[]) => updates.reduce(apply, state)

test("an older copy never replaces a newer one, in whatever order they come", { tags: ["chat.reconnect"] }, () => {
  const newer = run(emptyState, { kind: "chat", chat: chat(5, "New") }, { kind: "message", message: answer(6, "All of it", "done") }, { kind: "message", message: question })
  assert.deepEqual(run(newer, { kind: "chat", chat: chat(2, "Old") }, { kind: "message", message: answer(3, "All") }), newer)
  assert.equal(run(newer, { kind: "bot", bot }, { kind: "bot", bot: { ...bot, n: 1, name: "Old" } }).bots.b!.name, "Fenir")
  assert.deepEqual(newer.messages.c!.map((m) => m.id), ["m1", "m2"])
  // A copy loaded while the answer was being written has the same n and less of the text.
  const writing = run(emptyState, { kind: "message", message: answer(3, "") }, text(0, "Hello"), text(5, " there"))
  assert.equal(loaded(writing, "c", [question, answer(3, "Hel")]).messages.c![1]!.text, "Hello there")
  assert.equal(loaded(writing, "c", [answer(3, "Hello there, Ana")]).messages.c![0]!.text, "Hello there, Ana")
})

test("a deleted chat stays deleted when an older copy arrives", { tags: ["chat.reconnect"] }, () => {
  const gone = run(emptyState, { kind: "chat", chat: chat(1) }, { kind: "message", message: question }, { kind: "gone", chat: "c" })
  assert.deepEqual([gone.chats, gone.messages], [{}, {}])
  assert.deepEqual(run(gone, { kind: "chat", chat: chat(1) }, { kind: "message", message: question }, text(0, "x")), gone)
})

test("text goes where it says, and a gap asks for the chat again", { tags: ["chat.reconnect"] }, () => {
  const s = run(emptyState, { kind: "message", message: answer(3, "Hello") })
  assert.equal(run(s, text(5, "!")).messages.c![0]!.text, "Hello!")
  assert.equal(run(s, text(0, "Hello there")).messages.c![0]!.text, "Hello there")
  assert.equal(run(s, text(2, "y there")).messages.c![0]!.text, "Hey there")
  const gap = run(s, text(6, "x"), text(7, "y"))
  assert.deepEqual([gap.reload, gap.messages], [["c"], s.messages])
  assert.deepEqual(run(emptyState, text(0, "x", "m9")).reload, ["c"])
  assert.deepEqual(loaded(gap, "c", [answer(3, "Hello.x")]).reload, [])
  assert.deepEqual(run(gap, { kind: "start-over" }), emptyState)
})

test("an update is checked, and only what is named here is kept", () => {
  const good: Update[] = [
    { kind: "start" }, { kind: "start-over" }, { kind: "bot", bot }, { kind: "bot", bot: { ...bot, model: { account: "a", model: "m" } } }, { kind: "chat", chat: chat(1) }, { kind: "message", message: question }, text(0, ""), { kind: "gone", chat: "c" }, { kind: "changed", what: "models" },
    { kind: "message", message: { ...answer(1, "x"), state: "failed", problem: "why", count: { kind: "unknown", input: 3 } } as Message },
    { kind: "message", message: { ...answer(1, "x"), count: { kind: "estimated", tokens: { input: 1, output: 1, cached: null } } } as Message },
  ]
  for (const u of good) assert.deepEqual(parseUpdate({ ...JSON.parse(JSON.stringify(u)), more: 1 }), u)
  for (const bad of [null, {}, { kind: "x" }, { kind: "chat" }, { kind: "bot", bot: { ...bot, chat: "" } }, { kind: "chat", chat: { ...chat(1), kind: "x" } }, { kind: "chat", chat: { ...chat(1), n: "1" } }, { kind: "message", message: { ...question, from: "x" } }, { kind: "message", message: { ...answer(1, "x"), state: "x" } }, { ...text(0, ""), at: -1 }, { kind: "changed", what: "x" }])
    assert.throws(() => parseUpdate(bad), /Not a valid message/, JSON.stringify(bad))
})

test("updates are read however the pieces are cut", async () => {
  const bytes = new TextEncoder().encode(`: hello\n\nid: p1\ndata: {"kind":"start"}\n\ndata: ${JSON.stringify(text(0, "é😀\n\n"))}\n\n`)
  for (const size of [1, 3, 7, 1000]) {
    async function* pieces() { for (let i = 0; i < bytes.length; i += size) yield bytes.slice(i, i + size) }
    const got = []
    for await (const u of readUpdates(pieces())) got.push(u)
    assert.deepEqual(got, [{ place: "p1", update: { kind: "start" } }, { update: text(0, "é😀\n\n") }])
  }
})

test("a piece that arrives late never shortens an answer", { tags: ["chat.reconnect"] }, () => {
  const done = run(emptyState, { kind: "message", message: question }, { kind: "message", message: answer(6, "All of it", "done") })
  assert.deepEqual(run(done, text(0, "All")), done)
  const writing = run(emptyState, { kind: "message", message: answer(3, "All of") })
  assert.deepEqual(run(writing, text(0, "All")), writing)
  assert.equal(run(writing, text(3, " of it")).messages.c![0]!.text, "All of it")
})

test("between whom changes to code don't go together gets to an app", { tags: ["code.beside"] }, () => {
  const m: Message = { id: "m3", chat: "c", n: 3, created: 3, text: "Go on", from: "fenir", card: { kind: "then", tasks: [], apart: [{ tasks: ["t1", "t2"], files: ["tea.txt"] }] } }
  assert.deepEqual(parseMessage(JSON.parse(JSON.stringify(m))), m)
})

test("a chat can have any ID", () => {
  for (const id of ["constructor", "__proto__"]) {
    const s = run(emptyState, { kind: "chat", chat: { ...chat(1), id } }, { kind: "message", message: { ...question, chat: id } })
    assert.deepEqual([Object.keys(s.chats), Object.values(s.messages)], [[id], [[{ ...question, chat: id }]]])
  }
})

test("updates from a newer server that this app doesn't know are left out, and it goes on", async () => {
  async function* body() {
    for (const u of [{ kind: "start" }, { kind: "card", card: 1 }, { kind: "changed", what: "add-ons" }, { kind: "chat", chat: { kind: "room" } }, { kind: "message", message: { from: "someone" } }, { kind: "gone", chat: "c" }]) yield new TextEncoder().encode(`id: p\ndata: ${JSON.stringify(u)}\n\n`)
  }
  const got = []
  for await (const { update } of readUpdates(body())) got.push(update)
  assert.deepEqual(got, [{ kind: "start" }, { kind: "gone", chat: "c" }])
})

test("an app that was away too long keeps what it shows, and ends up with what is there now", { tags: ["app.saved-copy"] }, () => {
  const person = (i: number): Message => ({ ...question, id: `p${i}`, n: i, created: i })
  const away = run(emptyState, { kind: "bot", bot }, { kind: "chat", chat: chat(3) }, { kind: "chat", chat: { ...chat(3), id: "gone" } }, { kind: "message", message: { ...question, chat: "gone" } }, ...[1, 2, 3].map((i) => ({ kind: "message" as const, message: person(i) })))
  const back = run(away, { kind: "far-behind", gone: ["gone", "never-seen"], bots: [] })
  assert.deepEqual([back.bots, Object.keys(back.chats), back.messages, back.reload], [away.bots, ["c"], { c: away.messages.c }, ["c"]], "all that wasn't deleted stays on the screen")
  const now = run(back, { kind: "chat", chat: chat(8, "Later") }, { kind: "chat", chat: { ...chat(3), id: "gone" } })
  assert.deepEqual([Object.keys(now.chats), now.chats.c!.title], [["c"], "Later"])
  // Its messages have a hole between the old ones and the latest page, so the old ones go. They can be loaded again.
  const open = loaded(run(now, { kind: "message", message: person(20) }), "c", [18, 19, 20].map(person))
  assert.deepEqual([open.messages.c!.map((m) => m.id), open.reload], [["p18", "p19", "p20"], []])
  assert.deepEqual(loaded(open, "c", [16, 17].map(person), "older").messages.c!.map((m) => m.id), ["p16", "p17", "p18", "p19", "p20"])
})

test("a bot that was deleted goes with its chats, and no older copy brings it back", { tags: ["bot.make"] }, () => {
  const other = { ...bot, id: "b2", chat: "d" }, theirs = { ...chat(3), id: "d", bot: "b2" }
  const both = run(emptyState, { kind: "bot", bot }, { kind: "bot", bot: other }, { kind: "chat", chat: chat(3) }, { kind: "chat", chat: theirs }, { kind: "message", message: question })
  for (const u of [{ kind: "bot-gone", bot: "b" }, { kind: "far-behind", gone: [], bots: ["b"] }] as Update[]) {
    const after = run(both, parseUpdate(JSON.parse(JSON.stringify(u))), { kind: "bot", bot: { ...bot, n: 99 } }, { kind: "chat", chat: chat(99) }, { kind: "chat", chat: { ...chat(99), id: "never seen" } }, { kind: "message", message: { ...question, n: 99 } })
    assert.deepEqual([Object.keys(after.bots), Object.keys(after.chats), after.messages], [["b2"], ["d"], {}])
  }
})

test("what an older server doesn't say of a bot, and a face only a newer one knows, do no harm", () => {
  const { personality: _, instructions: __, face: ___, notices: ____, created: _____, ...old } = bot
  assert.deepEqual(parseUpdate({ kind: "bot", bot: old }), { kind: "bot", bot: { ...bot, created: 0 } })
  const seen = (face: unknown) => (parseUpdate({ kind: "bot", bot: { ...bot, face } }) as { bot: Bot }).bot.face
  assert.deepEqual([seen({ shape: "wolf", color: "ice" }), seen({ shape: "dragon", color: "ice" }), seen({ shape: "wolf", color: "beige" }), seen({ shape: "wolf", color: null }), seen({ shape: "letter", color: "beige" })],
    [{ shape: "wolf", color: "ice" }, null, { shape: "wolf", color: null }, { shape: "wolf", color: null }, { shape: "letter", color: null }])
  const picture = (p: object) => (parseUpdate({ kind: "bot", bot: { ...bot, picture: { id: "p", moves: false, ...p } } }) as { bot: Bot }).bot.picture
  assert.deepEqual([picture({ color: "#a9b6ff" }), picture({ color: "red;}" }), picture({})], [{ id: "p", moves: false, color: "#a9b6ff" }, { id: "p", moves: false }, { id: "p", moves: false }])
})

test("loading older messages doesn't stand for loading the latest", { tags: ["chat.reconnect"] }, () => {
  const gap = run(emptyState, { kind: "message", message: answer(3, "Hello") }, text(8, "x"))
  assert.deepEqual([loaded(gap, "c", [question], "older").reload, loaded(gap, "c", [answer(3, "Hello wox")]).reload], [["c"], []])
})

test("something a chat does, or an end of its answer, that only a newer server knows reads as nothing", () => {
  assert.deepEqual(["failed", "gave up", "writing", null, undefined].map((ended) => parseChats({ chats: [{ ...chat(1), ended }] })[0]!.ended), ["failed", null, null, null, null])
  assert.equal(parseChats({ chats: [{ ...chat(1), doing: "waiting for you" }] })[0]!.doing, "nothing")
  assert.throws(() => parseChats({ chats: [{ ...chat(1), doing: 1 }] }), /Not a valid message/)
})

test("a page says what comes after it", () => {
  assert.deepEqual([parseNext({ next: "p1" }), parseNext({ next: null })], ["p1", null])
  assert.throws(() => parseNext({}), /Not a valid message/)
})

test("a chat from an older server says nothing about what was read, and so nothing is unread", { tags: ["chat.read"] }, () => {
  const { read: _, answered: __, ...old } = chat(1)
  assert.deepEqual(parseChats({ chats: [old] }), [chat(1)])
  assert.deepEqual(parseChats({ chats: [{ ...old, read: 3, answered: 5 }] }), [{ ...chat(1), read: 3, answered: 5 }])
})

test("what an answer did is shown, and what only a newer server knows is left out", () => {
  const did = [{ kind: "remembered", memory: "a", text: null, undone: false }, { kind: "forgot", forget: "f", count: 2, until: null, undone: false }, { kind: "searched" }, { kind: "browsed" }, { kind: "browsed", queued: true }, { kind: "suggested", id: "s", to: "profile", line: "Lives in Lyon", replaces: null, answer: "open" }]
  const m = parseMessage({ ...answer(1, "Yes", "done"), did: [{ kind: "painted" }, { kind: "approval", id: "q", of: "painting", value: "", title: "May it?", may: ["never"], answer: "open" }, ...did] })
  assert.deepEqual(m.from === "model" && m.did, did)
  assert.throws(() => parseMessage({ ...answer(1, "Yes", "done"), did: [{ kind: "remembered" }] }), /Not a valid message/)
})
