import assert from "node:assert/strict"
import { test } from "node:test"
import { tooMuch } from "../src/chats/saves.ts"

test("a device keeps the newest pictures, as many as there is room for", () => {
  const of = (size: number, n: number) => Array.from({ length: n }, (_, at) => ({ at, size }))
  assert.deepEqual(tooMuch(of(25e6, 8)), [])
  assert.deepEqual(tooMuch(of(25e6, 10)).map((p) => p.at), [1, 0])
  assert.deepEqual(tooMuch(of(1000, 202)).map((p) => p.at), [1, 0])
})
