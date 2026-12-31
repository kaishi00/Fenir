import assert from "node:assert/strict"
import { test } from "node:test"
import { euros, readAmount } from "../src/money.js"

test("reads and writes amounts", () => {
  assert.equal(readAmount("-1.234,56"), -123456)
  assert.equal(readAmount("12.34"), undefined)
  assert.equal(euros(-123456), "-1.234,56 €")
})
