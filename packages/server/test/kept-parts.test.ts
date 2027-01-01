// A file that is too much for one go: read in parts where its kind allows it, and otherwise kept, with what is missing said.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { readFile, type Parts } from "../src/kept/read.ts"
import { linesOf, type Limits } from "../src/long/apart.ts"
import { page, pdf } from "./made.ts"

const parts: Parts = { text: 1000, ms: 20_000, letters: 1 }, short: Limits = { ms: 1, megabytes: 512, output: 2 ** 25 }
async function read(t: TestContext, bytes: Buffer, type: string, o: { limits?: Limits; parts?: Parts } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-parts-")), file = path.join(dir, "x"), to = path.join(dir, "x.text")
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(file, bytes)
  const got = await readFile(to, file, type, new AbortController().signal, { memory: null, parts, ...o }), texts = [...linesOf(to)]
  assert.deepEqual(fs.readdirSync(dir).sort(), ["x", "x.text"])
  return { ...got, texts, text: texts.map((x) => x.text).join("") }
}

describe("a file that is too much for one go", { tags: ["file.read"] }, () => {
  test("a text comes whole, cut at a line or at least between two letters", async (t) => {
    const lines = Array.from({ length: 90 }, (_, i) => `Line ${i}: the key hangs behind the door, 家賃 ${"é".repeat(i % 7)}\n`).join(""), one = "家é".repeat(700)
    assert.equal((await read(t, Buffer.from(lines), "text/plain")).text, lines)
    assert.equal((await read(t, Buffer.from(one), "text/plain")).text, one)
  })
  test("a PDF comes with all its pages and their numbers, also when some are empty", async (t) => {
    const { texts, left } = await read(t, pdf([page("One"), "", page("Three"), page("Four")]), "application/pdf")
    assert.deepEqual(texts.map((x) => [x.page, x.text.trim()]), [[1, "One"], [3, "Three"], [4, "Four"]])
    assert.equal(left, undefined)
    await assert.rejects(read(t, pdf(["0 0 200 300 re f", "0 0 200 300 re f"]), "application/pdf"), /only pictures of pages/)
  })
  test("what can't be read at all is said, to the bot too, and is no failure", async (t) => {
    const { left, text } = await read(t, pdf([page("One")]), "application/pdf", { limits: short })
    assert.match(left!, /couldn't read what is in it, because it takes too long.*split it into smaller files/)
    assert.equal(text, `[${left}]`)
  })
})
