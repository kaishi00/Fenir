import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { bestOf, directionOf, saying, writer } from "@fenir/protocol"
import { languages, localeFor } from "../src/words.ts"
import { find, folders, needs, notYet, whatToDo } from "./texts.ts"

const found = find()
test("every text that people read can be translated, and every style can turn around", { tags: ["app.language"] }, () => {
  assert.ok(!found.wrong.length, `${found.wrong.join("\n")}\n${whatToDo}`)
  assert.ok(found.texts.size > 100)
})

test("each language that Fenir offers has every text, with the same values", { tags: ["app.language"] }, () => {
  for (const [where, folder] of Object.entries(folders)) {
    const there = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : []
    const offered = languages.map(([id]) => id).filter((id) => id !== "en")
    assert.deepEqual(there.filter((l) => offered.includes(l)).sort(), [...offered].sort(), `${folder} needs a file for each language in packages/web/src/words.ts`)
    for (const l of there) {
      const words = JSON.parse(fs.readFileSync(path.join(folder, `${l}.json`), "utf8")) as Record<string, string | null>
      for (const [text, ways] of found.texts) if (ways.has(where)) {
        if (!words[text]) assert.ok(!offered.includes(l), `${l} has nothing for “${text}”. Run pnpm words ${l}`)
        else assert.deepEqual(needs(words[text]), needs(text), `${l}: “${text}” has other values`)
      }
    }
  }
})

test("a text in its own language, with the plurals of that one", { tags: ["app.language"] }, () => {
  const files = "{n, plural, one {# file} other {# files}}", pl = writer("pl", { [files]: "{n, plural, one {# plik} few {# pliki} many {# plików} other {# pliku}}", "Send": "Wyślij" })
  assert.deepEqual([1, 3, 5, 22].map((n) => pl.say(files, { n })), ["1 plik", "3 pliki", "5 plików", "22 pliki"])
  assert.equal(pl.say("Send"), "Wyślij")
  // One word with two meanings is two texts. Where one isn't translated yet it's English, never the other one's.
  const de = writer("de", { "Open // a button that opens a file": "Öffnen", "Open // a task's state": "Offen", "Open": "Falsch" })
  assert.deepEqual(["a button that opens a file", "a task's state", "of a shop"].map((is) => de.say("Open", is)), ["Öffnen", "Offen", "Open"])
  assert.equal(writer("ja", { [files]: "{n, plural, other {#件のファイル}}" }).say(files, { n: 1 }), "1件のファイル")
  // One that is missing or broken is in English, with English plurals.
  assert.equal(pl.say("Don’t {what}", { what: "stop" }), "Don’t stop")
  assert.equal(writer("pl", { [files]: "{n, plural, " }).say(files, { n: 1 }), "1 file")
  assert.equal(writer("pl", { [files]: "{m}" }).say(files, { n: 2 }), "2 files")
  assert.equal(writer("de").say("{n, number}", { n: 1234.5 }), "1,234.5")
  assert.equal(writer("de", { "{n, number}": "{n, number}" }).say("{n, number}", { n: 1234.5 }), "1.234,5")
  assert.equal(String(saying("There is already an invite for {name}.", { name: "Ana" })), "There is already an invite for Ana.")
})

test("a language is found for whoever reads it", { tags: ["app.language"] }, () => {
  const there = ["en", "pt-BR", "zh-Hans", "zh-Hant", "ar"]
  assert.equal(bestOf(["pt-PT", "en"], there), "pt-BR")
  assert.equal(bestOf(["zh-TW"], there), "zh-Hant")
  assert.equal(bestOf(["zh-CN"], there), "zh-Hans")
  assert.equal(bestOf(["da", "en-GB"], there), "en")
  assert.equal(bestOf(["da", "*", "not a language"], there), undefined)
  assert.deepEqual(["en", "ar", "he", "fa", "ur", "pa", "zh-Hant"].map(directionOf), ["ltr", "rtl", "rtl", "rtl", "rtl", "ltr", "ltr"])
})

test("dates and numbers go by the language, and by where the device is", { tags: ["app.language"] }, () => {
  assert.equal(localeFor("en", ["en-GB"]), "en-GB")
  assert.equal(localeFor("en", ["de"]), "en-DE")
  assert.equal(localeFor("de", ["en-US", "de-AT"]), "de-AT")
  assert.equal(localeFor("en", []), "en")
  const day = (l: string) => new Date(Date.UTC(2026, 11, 31, 15)).toLocaleString(l, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }).replace(/\s/g, " ")
  assert.equal(day(localeFor("en", ["en-GB"])), "31 December at 15:00")
  assert.equal(day(localeFor("en", ["de"])), "31 December at 15:00")
})

test("the list of files that can't be translated yet is in order, so that two changes to it seldom meet", () => {
  const all = [...notYet]
  assert.equal(all.length, new Set(all).size)
  assert.deepEqual(all, all.toSorted())
})
