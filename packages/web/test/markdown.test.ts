import assert from "node:assert/strict"
import { test } from "node:test"
import { split, splitter } from "../src/chats/split.ts"

const text = "# Plan\n\nFirst **bold**.\nStill the same part.\n\n- one\n\n  more of one\n- two\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nThe end."

test("an answer falls into parts, and code and lists stay whole", () => {
  assert.deepEqual(split(text), ["# Plan", "First **bold**.\nStill the same part.", "- one\n\n  more of one\n- two", "```ts\nconst a = 1\n\nconst b = 2\n```", "| a | b |\n| --- | --- |\n| 1 | 2 |", "The end."])
  assert.deepEqual(split(""), [])
  assert.deepEqual(split("```\nnot closed\n\n"), ["```\nnot closed\n\n"])
})

test("one that grows gives the same parts as the whole, wherever it was cut, and keeps the finished ones", () => {
  for (const step of [1, 2, 3, 7, 11, 40]) {
    const grow = splitter()
    let parts: string[] = []
    for (let at = step; at < text.length + step; at += step) {
      const now = text.slice(0, at), next = grow(now)
      assert.deepEqual(next, split(now), JSON.stringify(now))
      for (let i = 0; i < parts.length - 1; i++) assert.equal(next[i], parts[i])
      parts = next
    }
  }
  const grow = splitter()
  grow("one\n\ntwo")
  assert.deepEqual(grow("something else"), ["something else"]) // it was replaced and not added to
})

test("a list whose next item has only begun stays one list", () => {
  for (const list of ["- one\n\n- two\n\n- three", "1. one\n\n2. two\n\n10. ten", "Before.\n\n* one\n\n* two\n\n**After**"]) for (const step of [1, 2, 3]) {
    const grow = splitter()
    for (let at = step; at < list.length + step; at += step) assert.deepEqual(grow(list.slice(0, at)), split(list.slice(0, at)), JSON.stringify(list.slice(0, at)))
  }
})
