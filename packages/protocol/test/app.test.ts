import assert from "node:assert/strict"
import { test } from "node:test"
import { apply, emptyState, loaded, parseUpdate, readUpdates, type AppState, type Bot, type Chat, type Message, type Update } from "../src/index.ts"

const bot: Bot = { id: "b", n: 2, name: "Fenir", model: null, chat: "c" }
const chat = (n: number, title = "A"): Chat => ({ id: "c", bot: "b", kind: "session", n, title, model: null, created: 1, active: 1 })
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

test("a chat can have any ID", () => {
  for (const id of ["constructor", "__proto__"]) {
    const s = run(emptyState, { kind: "chat", chat: { ...chat(1), id } }, { kind: "message", message: { ...question, chat: id } })
    assert.deepEqual([Object.keys(s.chats), Object.values(s.messages)], [[id], [[{ ...question, chat: id }]]])
  }
})
