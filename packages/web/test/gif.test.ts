// The reader for GIFs. What it should give was compared with Chromium's own, dot by dot, for both files.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { gif } from "../src/faces/gif.ts"
import { png } from "../src/faces/files.ts"
import { fewer, saysItMoves } from "../src/faces/make.ts"

const bytes = (name: string) => fs.readFileSync(path.join(import.meta.dirname, "pictures", name))
function seen(b: Uint8Array) {
  const { wide, high, all } = gif(b), sum = createHash("sha256"), times: number[] = []
  for (const s of all) { sum.update(s.data); times.push(s.ms) }
  return { size: [wide, high], times, sum: sum.digest("hex").slice(0, 16) }
}
describe("reading a GIF", { tags: ["bot.picture"] }, () => {
  test("one whose pictures are see-through, in rounds, and leave what was there", () => {
    assert.deepEqual(seen(bytes("layers.gif")), { size: [60, 40], times: [50, 70, 120, 100, 100], sum: "4e2da7a37c05f0fa" })
  })
  test("one like those that people send", () => {
    assert.deepEqual(seen(bytes("moving.gif")), { size: [240, 160], times: Array(12).fill(100), sum: "3e584ddb2b9f7dc0" })
  })
  test("one that is cut off or broken ends, wherever that is", () => {
    const b = bytes("layers.gif")
    for (let n = 13; n < b.length; n += 7) {
      assert.ok(seen(b.subarray(0, n)).times.length <= 5)
      const broken = Buffer.from(b)
      broken[n] = broken[n]! ^ 0xff
      seen(broken)
    }
  })
  test("with fewer pictures it takes as long as before", () => {
    const all = fewer(Array.from({ length: 50 }, () => ({ ms: 20 })), 10)
    assert.deepEqual([all.length, all.reduce((n, f) => n + f.ms, 0)], [10, 1000])
  })
})

describe("a PNG that moves", { tags: ["bot.picture"] }, () => {
  const block = (name: string, data: Uint8Array) => Buffer.concat([Uint8Array.of(0, 0, data.length >> 8, data.length & 255), Buffer.from(name), data, new Uint8Array(4)])
  const still = (...more: Buffer[]) => Buffer.concat([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), block("IHDR", new Uint8Array(13)), ...more, block("IDAT", new Uint8Array(3)), block("IEND", new Uint8Array(0))])
  test("is told from one that only has the word in it, and however much comes before", () => {
    assert.equal(saysItMoves(still(block("tEXt", Buffer.from("acTL"))), "image/png"), false)
    assert.equal(saysItMoves(still(block("tEXt", new Uint8Array(9000)), block("acTL", new Uint8Array(8))), "image/png"), true)
  })
  test("shows each picture as long as it should, also for minutes", async () => {
    const b = Buffer.from(await png([{ bytes: still(), ms: 70 }, { bytes: still(), ms: 90_000 }, { bytes: still(), ms: 3_600_000 }], 4).arrayBuffer()), times: number[] = []
    for (let i = b.indexOf("fcTL"); i > 0; i = b.indexOf("fcTL", i + 1)) times.push(b.readUInt16BE(i + 24) / b.readUInt16BE(i + 26) * 1000)
    assert.deepEqual(times, [70, 90_000, 3_600_000])
  })
})
