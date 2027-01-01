import assert from "node:assert/strict"
import { test } from "node:test"
import type { Long } from "../src/long/store.ts"
import { addressesIn, known, linksIn } from "../src/web/addresses.ts"
import { app } from "./app.ts"

test("the addresses in a text are found as people write them", () => {
  const has = (text: string, address: string) => [...addressesIn(text)].includes(address)
  for (const [text, address] of [
    ["Look at https://example.org/a?b=1&c=2#part.", "https://example.org/a?b=1&c=2"], ["(see https://example.org/a)", "https://example.org/a"], ["https://en.wikipedia.org/wiki/Bean_(plant)", "https://en.wikipedia.org/wiki/Bean_(plant)"],
    ["[beans](https://example.org/b)", "https://example.org/b"], ["<https://example.org/c>", "https://example.org/c"], ["**https://example.org/d**", "https://example.org/d"], ["What does example.org say?", "https://example.org/"], ["What does example.org say?", "http://example.org/"],
    ["www.example.org/garden, please", "https://www.example.org/garden"], ["HTTPS://Example.ORG/A", "https://example.org/A"], ["münchen.de/x", "https://xn--mnchen-3ya.de/x"], ["example.org:443/a", "https://example.org/a"],
    ["请看https://example.org/beans。然后告诉我", "https://example.org/beans"], ["https://example.org/wiki/豆（植物）", "https://example.org/wiki/%E8%B1%86%EF%BC%88%E6%A4%8D%E7%89%A9%EF%BC%89"],
  ] as const) assert.ok(has(text, address), text)
  for (const text of ["ana@example.org", "first.last@example.org", "ftp://example.org/x", "3.5 percent", "e.g. this", "javascript:alert(1)"]) assert.deepEqual([...addressesIn(text)].filter((a) => a.includes("example") || a.includes("alert") || a.includes("3.5")), [], text)
  assert.ok(!has("example.org:8080/a", "https://example.org/a"))
  for (const text of ["https://example.org/\0", "https://example.org/\0/b", "example.org/\0", "example.org\0", "example.org:443\0", "a\0example.org"]) assert.deepEqual([...addressesIn(text)], []) // what is left once a part was forgotten
  const began = performance.now()
  for (const text of [`https://a.b/${")".repeat(1e5)}`, "a.".repeat(1e5), "a".repeat(1e6), `${"a-".repeat(1e5)}.`, "https://".repeat(1e5)]) [...addressesIn(text)]
  assert.ok(performance.now() - began < 3000)
})

test("only whole addresses count as links in what a search gave", () => {
  const all = linksIn("See [beans](https://a.example/b_(plant)),[peas](https://a.example/peas) | https://a.example/c. Or node.js, b.example/d and [up](/up), javascript:alert(1)")
  for (const a of ["https://a.example/b_(plant)", "https://a.example/peas", "https://a.example/c"]) assert.ok(all.includes(a), a)
  for (const a of ["https://a.example/one", "https://a.example/two"]) assert.ok(linksIn("https://a.example/one,https://a.example/two").includes(a), a)
  assert.deepEqual(all.filter((a) => /node|b\.example|alert|\/up/.test(a)), [])
  const began = performance.now()
  for (const text of ["](https://".repeat(1e5), `](https://a.b/${"(".repeat(1e5)}`, "https://a.b/c ".repeat(1e5)]) assert.ok(linksIn(text).length <= 2000)
  assert.ok(performance.now() - began < 3000)
})

test("a bot can open what the person wrote and what a page of this chat leads to, and nothing else", { tags: ["web.read"] }, async (t) => {
  let long!: Long
  const a = await app(t, { tools: (l) => { long = l; return [l.tool] } }), ana = a.person("Ana", "owner"), ben = a.person("Ben"), at = a.server.access(ana.person, ana.space), bot = a.bot(ana, "Fern").id
  const [one, two, bens] = await Promise.all([a.chat(ana, bot), a.chat(ana, bot), a.chat(ben)])
  await a.send(ana, one, "Read https://example.org/garden?bed=2#beans, and seeds.example too.")
  await a.answered(ana, one)
  a.db(ana).prepare("UPDATE messages SET text = 'You could look at https://made.example/up' WHERE sender = 'model'").run()
  const db = a.db(ana), may = (chat: string, address: string, d = db) => known(d, chat, address)
  assert.equal(may(one, "https://example.org/garden?bed=2"), "https://example.org/garden?bed=2")
  assert.equal(may(one, "https://example.org/garden?bed=2#other"), "https://example.org/garden?bed=2")
  assert.equal(may(one, "http://seeds.example"), "http://seeds.example/")
  for (const other of ["https://example.org/garden?bed=3", "https://example.org/garden", "https://example.org/garden?bed=2&q=secret", "https://example.org/Garden?bed=2", "http://example.org/garden?bed=2", "https://made.example/up", "https://ana:pw@example.org/garden?bed=2", "nonsense", "file:///etc/passwd"]) assert.equal(may(one, other), undefined, other)
  assert.deepEqual([may(two, "https://example.org/garden?bed=2"), may(bens, "https://example.org/garden?bed=2", a.db(ben))], [undefined, undefined])

  const { id } = await long.save(at, { kind: "page", bot, chat: one, name: "Garden", texts: [{ text: "Beans" }], links: ["https://example.org/may#first", "https://example.org/may", "mailto:x@y.z"] })
  assert.equal(may(one, "https://example.org/may"), "https://example.org/may")
  // A slash at the end is no address of its own, and the one that was given is opened.
  assert.deepEqual([may(one, "https://example.org/may/"), may(one, "https://example.org/garden/?bed=2"), may(two, "https://example.org/may/"), may(one, "https://example.org/may//")], ["https://example.org/may", "https://example.org/garden?bed=2", undefined, undefined])
  assert.deepEqual([may(two, "https://example.org/may"), may(one, "https://example.org/june")], [undefined, undefined])
  db.prepare("DELETE FROM long WHERE id = ?").run(id)
  assert.equal(may(one, "https://example.org/may"), undefined)
  assert.equal(db.prepare("SELECT count(*) AS n FROM links").get()!.n, 0)
})
