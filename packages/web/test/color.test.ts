import assert from "node:assert/strict"
import { test } from "node:test"
import { strongest } from "../src/faces/color.ts"

const of = (...parts: [n: number, r: number, g: number, b: number, a?: number][]) => parts.flatMap(([n, r, g, b, a = 255]) => Array.from({ length: n }, () => [r, g, b, a]).flat())
const rgb = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
/** How light it is to the eye, from 0 to 1. */
const light = (c: string) => { const [r, g, b] = rgb(c).map((x) => { const v = x / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r! + .7152 * g! + .0722 * b! }

test("a picture's strongest color is found, and dark words can be read on it", { tags: ["bot.picture"] }, () => {
  // A ginger cat on a gray sofa, with a little blue.
  const [r, g, b] = rgb(strongest(of([700, 120, 120, 124], [250, 214, 116, 40], [74, 60, 90, 160])))
  assert.ok(r! > g! && g! > b!, `${[r, g, b]}`)
  for (const c of [[255, 0, 0], [0, 255, 0], [0, 0, 255], [40, 0, 60], [255, 255, 0], [200, 0, 120]] as const) {
    const found = strongest(of([1024, ...c]))
    assert.match(found, /^#[0-9a-f]{6}$/)
    assert.ok((light(found) + .05) / .0533 > 4.5, `${c}: ${found}`) // on #080b14
  }
})
test("one without color gets a cool gray, and what one can see through doesn't count", { tags: ["bot.picture"] }, () => {
  for (const all of [of([1024, 90, 90, 90]), of([1000, 20, 20, 20], [24, 255, 0, 0, 0]), []]) assert.equal(strongest(all), "#c3cbe0")
})
