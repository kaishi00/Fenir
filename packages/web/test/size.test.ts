import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"

// What a browser has and Node doesn't.
Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener: globalThis.addEventListener ?? (() => {}) })
const { firstSize, fitting, readSize } = await import("../src/look/size.ts")

const src = path.join(import.meta.dirname, "..", "src")
/** These compare or pass on what the browser tells, and give none of it to a style. */
const asTold = ["look/size.ts", "chats/app-browser.tsx", "chats/read.ts", "frame/title-bar.ts"]

describe("sizes", { tags: ["app.size"] }, () => {
  test("what was saved and can't be read is the usual size", () => {
    for (const bad of [null, "", "{", "null", '{"all":1000,"text":"120%","chat":"huge"}']) assert.deepEqual(readSize(bad), firstSize)
    assert.deepEqual(readSize('{"all":150,"text":110,"chat":"full"}'), { all: 150, text: 110, chat: "full" })
  })

  test("a window never gets more than it has room for, and smaller always fits", () => {
    assert.equal(fitting(150, 2560), 1.5)
    assert.equal(fitting(300, 1280), 3)
    for (const all of [150, 300]) assert.ok(fitting(all, 761) >= fitting(all, 760)) // a wider window never makes it smaller
    assert.equal(fitting(200, 400), 1.25)
    assert.equal(fitting(100, 300), 1)
    assert.equal(fitting(80, 300), 0.8)
  })

  test("places on the screen go through size.ts, so that they are right at every size", () => {
    const wrong: string[] = []
    for (const f of fs.readdirSync(src, { recursive: true, encoding: "utf8" }).map((f) => f.replaceAll("\\", "/"))) {
      const styles = f.endsWith(".css")
      if (!styles && (!/\.tsx?$/.test(f) || asTold.includes(f))) continue
      fs.readFileSync(path.join(src, f), "utf8").split("\n").forEach((line, i) => {
        if (styles ? /(\d(vw|vh|dvw|dvh|svh|lvh)|env\(safe-area[\w-]*\))(?! \/ var\(--zoom\))\b|@media[^{]*(width|height)/.test(line) : /getBoundingClientRect|\b(innerWidth|innerHeight)\b|\be\.(client|page|screen|movement)[XY]\b/.test(line)) wrong.push(`${f}:${i + 1}`)
      })
    }
    assert.deepEqual(wrong, [], "use rectOf, pointOf and room from look/size.ts, and in a style / var(--zoom) and [data-phone]")
  })
})
