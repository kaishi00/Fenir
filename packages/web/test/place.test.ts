// Where what came of a task stands in its chat, without a browser.
import assert from "node:assert/strict"
import { test } from "node:test"
import type { Card, Message } from "@fenir/protocol"
import { placed } from "../src/chats/place.ts"

const model = { account: "a", model: "m" }, tasks = (...all: string[]) => ({ did: all.map((task) => ({ kind: "task" as const, task, title: task, state: "done" as const, why: null })) })
const answer = (id: string, created: number, more: object = {}): Message => ({ id, chat: "c", n: created, created, text: "Words", from: "model", model, state: "done", ...more })
const person = (id: string, created: number): Message => ({ id, chat: "c", n: created, created, text: "Hello", from: "person" })
const came = (task: string, created: number, card: object = {}, more: object = {}): Message => ({ id: `came-${task}-${created}`, chat: "c", n: created, created, text: "Report", from: "fenir", card: { kind: "task", task, title: task, state: "done", why: null, ...card } as Card, ...more })
const look = (...all: Message[]) => { const p = placed(all); return { rows: p.rows.map((m) => m.id), within: Object.fromEntries([...p.within].map(([id, of]) => [id, of.map((m) => m.id)])) } }

test("what comes while an answer is written never stands below it, where the answer would grow above it", { tags: ["task.run"] }, () => {
  const during = { during: "a" }
  // In the answer that started it, and before one that has nothing to do with it.
  assert.deepEqual(look(person("p", 1), answer("a", 2, tasks("t1", "t2")), came("t1", 3, {}, during), came("t2", 4, {}, during)), { rows: ["p", "a"], within: { a: ["came-t1-3", "came-t2-4"] } })
  assert.deepEqual(look(answer("s", 1, tasks("t1")), person("p", 2), answer("a", 3), came("t1", 4, {}, during)).rows, ["s", "p", "came-t1-4", "a"])
  const reminder = { kind: "reminder", schedule: null, due: 1, zone: "UTC", more: 0, done: null, again: false }
  assert.deepEqual(look(person("p", 1), answer("a", 2), came("x", 3, reminder, during)).rows, ["p", "came-x-3", "a"])
  // From before a server said so: by how long the answer's steps took.
  const long = { ...tasks("t1"), work: { tools: [], ms: 50 } }
  assert.deepEqual(look(answer("b", 1, { work: { tools: [], ms: 50 } }), came("x", 40)).rows, ["came-x-40", "b"])
  assert.deepEqual(look(answer("a", 1, long), came("t1", 40)).within, { a: ["came-t1-40"] })
  // That answer isn't here, as at the beginning of what is loaded.
  assert.deepEqual(look(came("t1", 3, {}, { during: "gone" }), person("p", 4)).rows, ["came-t1-3", "p"])
})

test("a task has one line, in the answer that started it, and what nobody says stands at the end", { tags: ["task.run", "task.together"] }, () => {
  const a = answer("a", 1, tasks("t1", "t2")), then = { then: true }, next: Message = { id: "then", chat: "c", n: 5, created: 5, text: "", from: "fenir", card: { kind: "then", tasks: [] } }
  assert.deepEqual(look(a, came("t1", 2, then), came("t2", 3, then), next, answer("b", 6)), { rows: ["a", "then", "b"], within: { a: ["came-t1-2", "came-t2-3"] } })
  // Also when something else was said meanwhile, since its bot says what came of it.
  assert.deepEqual(look(a, person("p", 2), came("t1", 3, then)), { rows: ["a", "p"], within: { a: ["came-t1-3"] } })
  // One that needs the person, or that ended without its bot hearing of it, is news.
  const asks = { state: "waiting", why: "person" }
  assert.deepEqual(look(a, came("t1", 2, asks)), { rows: ["a"], within: { a: ["came-t1-2"] } })
  assert.deepEqual(look(a, person("p", 2), came("t1", 3, asks)), { rows: ["a", "p", "came-t1-3"], within: {} })
  assert.deepEqual(look(a, person("p", 2), came("t1", 3, { state: "failed" })).rows, ["a", "p", "came-t1-3"])
  // Once it has said something newer, what it said before that is over.
  assert.deepEqual(look(a, person("p", 2), came("t1", 3, asks), came("t1", 4, then)), { rows: ["a", "p"], within: { a: ["came-t1-4"] } })
  // One that the person started themselves.
  assert.deepEqual(look(person("p", 1), came("own", 2)).rows, ["p", "came-own-2"])
})

test("a list that didn't change stays the same one, so an answer isn't drawn again for the words of another", { tags: ["task.run"] }, () => {
  const all = [answer("a", 1, tasks("t1")), came("t1", 2, { then: true })], first = placed(all), next = placed([...all, answer("b", 3)], first)
  assert.equal(next.within.get("a"), first.within.get("a"))
})
