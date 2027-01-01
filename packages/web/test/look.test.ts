import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test } from "node:test"
import { contrast } from "../src/look/color.ts"
import { alike, asText, between, firstLook, fromText, paint, readLook, schemes, type Colors } from "../src/look/schemes.ts"

/** Words, what they stand on, and how clear they have to be. */
const pairs = [
  ["--ink", "--bg"], ["--ink", "--raised"], ["--ink", "--raised-more"], ["--ink", "--field"], ["--ink", "--menu"], ["--ink", "--menu-pick"],
  ["--muted", "--bg"], ["--muted", "--raised"], ["--muted", "--raised-more"], ["--muted", "--field"], ["--muted", "--menu"],
  ["--turn-text", "--bg"], ["--turn-text", "--raised"], ["--turn-text", "--field"], ["--work-text", "--bg"], ["--work-text", "--raised-more"], ["--broken-text", "--bg"], ["--broken-text", "--raised"], ["--broken-text", "--raised-more"], ["--broken-text", "--menu"],
  ["--on-turn", "--turn"], ["--on-turn", "--turn-hover"], ["--on-work", "--work"],
] as const
const unclear = (c: Record<string, string>) => pairs.filter(([words, on]) => contrast(c[words]!, c[on]!) < 4.5).map(([words, on]) => `${words} ${c[words]} on ${on} ${c[on]}: ${contrast(c[words]!, c[on]!).toFixed(2)}`)

describe("colors", { tags: ["app.colors"] }, () => {
  test("Fenir's own colors can be read, dark and light", () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "look", "colors.css"), "utf8")
    const block = (from: string) => Object.fromEntries([...css.slice(css.indexOf(from)).split("}")[0]!.matchAll(/(--[\w-]+): (#[0-9a-f]{3,6});/g)].map(([, name, value]) => [name!, value!.length === 4 ? value!.replace(/[0-9a-f]/g, "$&$&") : value!]))
    const dark = block(":root {"), light = { ...dark, ...block(':root[data-brightness="light"]') }
    assert.deepEqual([unclear(dark as Record<string, string>), unclear(light as Record<string, string>)], [[], []])
  })

  test("every scheme can be read, and so can whatever three colors someone picks", () => {
    const own: Colors[] = []
    const some = ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#808080", "#123456", "#018959"]
    for (const back of some) for (const turn of some) own.push({ back, turn, work: some[(some.indexOf(turn) + 3) % some.length]! })
    for (const c of [...Object.values(schemes), ...own]) for (const light of [false, true]) assert.deepEqual(unclear(paint(c, light)), [], JSON.stringify([c, light]))
  })

  test("what went wrong never looks like what waits for the person, or like Fenir at work", () => {
    for (const [name, c] of Object.entries({ ...schemes, first: firstLook.own })) for (const light of [false, true]) {
      const p = paint(c, light)
      for (const other of ["--turn-text", "--work-text"]) assert.ok(between(p["--broken-text"]!, p[other]!) >= 0.08, `${name}, ${light ? "light" : "dark"}: ${p["--broken-text"]} and ${other} ${p[other]}`)
    }
  })

  test("a scheme replaces only what colors.css has", () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "look", "colors.css"), "utf8")
    for (const name of Object.keys(paint(schemes.Moss!, false))) assert.ok(css.includes(`  ${name}: `), name)
  })

  test("a theme goes to someone else as text and comes out the same", () => {
    const mine = { ...firstLook, scheme: "Moss", corners: "round" as const }, theirs = fromText(asText(mine), firstLook)!
    assert.deepEqual(theirs, mine)
    const own = { ...firstLook, scheme: "Yours", own: { back: "#102030", turn: "#aabbcc", work: "#ddeeff" } }
    assert.deepEqual(fromText(asText(own), firstLook), own)
    for (const bad of ["", "{}", "[]", "null", '{"background":"red","yourTurn":"#111111","working":"#222222"}', "url(https://example.com)"]) assert.equal(fromText(bad, firstLook), undefined)
  })

  test("what was saved and can't be read is Fenir's own look again", () => {
    for (const bad of [null, "", "{", "null", '{"scheme":"constructor","brightness":1,"own":{"back":"x"}}']) assert.deepEqual(readLook(bad), firstLook)
  })

  test("two colors that look the same are pointed out", () => {
    assert.ok(alike({ back: "#000000", turn: "#55caff", work: "#5accff" }))
    for (const c of Object.values(schemes)) assert.ok(!alike(c))
  })
})
