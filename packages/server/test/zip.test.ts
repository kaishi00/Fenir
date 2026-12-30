// Zip files, most of them made to do harm.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { deflateRawSync } from "node:zlib"
import { folder } from "../../runner/test/helpers.ts"
import { BadZip, entriesIn, unzip, zipped, type File } from "../src/zip.ts"

const most = { files: 200, bytes: 5 * 2 ** 20 }, file = (path: string, text = path): File => ({ path, data: Buffer.from(text) })
/** Changes some bytes of a zip with one file: `at` in its entry in the list. */
function changed(zip: Buffer, at: number, write: (b: Buffer, at: number) => void): Buffer {
  const b = Buffer.from(zip), start = b.readUInt32LE(b.length - 6)
  write(b, start + at)
  return b
}
const refused = (zip: Buffer, why: RegExp) => assert.throws(() => unzip(zip, most), (e) => e instanceof BadZip && why.test(e.message))

describe("a zip file", () => {
  test("what is written is read again, byte for byte", () => {
    const files = [file("SKILL.md", "# Hallo\r\n"), file("a/ü 日本.md", "x".repeat(100_000)), file("empty", ""), { path: "pic.png", data: Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256)) }]
    assert.deepEqual(unzip(zipped(files), most), files)
    assert.deepEqual(zipped(files), zipped(files))
    assert.deepEqual(unzip(zipped([]), most), [])
    // Something in front, and a comment behind, as other programs write them.
    const zip = zipped(files), noted = Buffer.concat([zip, Buffer.from("PK\x05\x06 note")])
    noted.writeUInt16LE(9, zip.length - 2)
    assert.deepEqual(unzip(noted, most), files)
  })
  test("another program reads it, and we read what that wrote", (t) => {
    const python = process.platform === "win32" ? "python" : "python3", dir = folder(t), ours = path.join(dir, "ours.zip"), theirs = path.join(dir, "theirs.zip")
    fs.writeFileSync(ours, zipped([file("a/b.md", "x".repeat(1000)), file("c.md", "ü")]))
    const script = "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nw=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED)\nw.writestr('folder/','')\n[w.writestr(n,z.read(n)) for n in z.namelist()]\nw.close()"
    try { execFileSync(python, ["-I", "-c", script, ours, theirs]) } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return t.skip("no Python here"); throw e }
    assert.deepEqual(unzip(fs.readFileSync(theirs), most), [file("a/b.md", "x".repeat(1000)), file("c.md", "ü")])
  })
  test("paths that lead somewhere else", () => {
    for (const p of ["../x", "/etc/passwd", "a/../../x", "a//b", "./a", "C:/x", "a\\b", "a\nb", "a/.. /b", "x.", "a:b", "x".repeat(401), "a?", "CON", "a/nul.txt", "com1.md"]) refused(zipped([file(p)]), /path can't be used/)
    for (const [a, b] of [["a.md", "a.md"], ["a.md", "A.md"], ["\u00fc", "u\u0308"], ["a", "a/b"], ["A/b", "a"], ["\u03bf\u03c3", "\u03bf\u03c2"]] as const) refused(zipped([file(a), file(b)]), /twice/)
  })
  test("links, encrypted ones, and ways of packing that nobody uses", () => {
    const zip = zipped([file("a", "/etc/passwd")])
    refused(changed(zip, 38, (b, at) => b.writeUInt32LE((0o120777 << 16) >>> 0, at)), /link/)
    refused(changed(changed(zip, 38, (b, at) => b.writeUInt32LE((0o120777 << 16) >>> 0, at)), 5, (b, at) => b.writeUInt8(19, at)), /link/)
    refused(changed(zip, 8, (b, at) => b.writeUInt16LE(1, at)), /encrypted/)
    refused(changed(zip, 10, (b, at) => b.writeUInt16LE(99, at)), /doesn't know/)
  })
  test("one that unpacks to more than it says, and too much of it", () => {
    const bomb = zipped([{ path: "a", data: Buffer.alloc(50 * 2 ** 20) }])
    assert.ok(bomb.length < 100_000)
    refused(bomb, /larger than 5 MB/)
    refused(changed(bomb, 24, (b, at) => b.writeUInt32LE(10, at)), /more than it says/)
    refused(changed(zipped([file("a", "x".repeat(99))]), 24, (b, at) => b.writeUInt32LE(100, at)), /damaged/)
    refused(zipped(Array.from({ length: 201 }, (_, i) => file(`f${i}`))), /more than 200/)
    // Nothing is unpacked before it is asked for.
    const [entry] = entriesIn(bomb, 1)
    assert.deepEqual([entry!.path, entry!.size, entry!.read().length], ["a", 50 * 2 ** 20, 50 * 2 ** 20])
  })
  test("names from before UTF-8, and a file that says it is empty and isn't", () => {
    const zip = zipped([file("aX.md", "x".repeat(99))]), at = zip.readUInt32LE(zip.length - 6)
    refused(changed(zip, 24, (b, i) => b.writeUInt32LE(0, i)), /more than it says/)
    zip[at + 47] = 0x81
    assert.deepEqual(entriesIn(zip, 1).map((e) => e.path), ["aü.md"])
  })
  test("one that is damaged, wherever that is", () => {
    const zip = zipped([file("SKILL.md", "some text that is packed, that is packed, that is packed"), file("b")])
    for (let end = 0; end < zip.length; end++) assert.throws(() => unzip(zip.subarray(0, end), most), BadZip)
    let good = 0
    for (let i = 0; i < zip.length; i++) for (const x of [0xff, 0x01, 0x80]) {
      const b = Buffer.from(zip)
      b[i]! ^= x
      try { unzip(b, most); good++ } catch (e) { assert.ok(e instanceof BadZip, `${i}: ${e}`) } // a date or a name that is another one now
    }
    assert.ok(good > 0)
    refused(deflateRawSync(Buffer.from("x")), /isn't a zip/)
    refused(Buffer.alloc(100_000), /isn't a zip/)
  })
})
