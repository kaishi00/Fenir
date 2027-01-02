import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { openSecrets } from "../src/secrets.ts"
import { changed, found, linesOf, piece, type Part } from "../src/text.ts"

describe("secrets in a page's text", { tags: ["browser.secrets"] }, () => {
  test("go wherever they show up again, however they are written", () => {
    const s = openSecrets()
    s.add("Hunter2 secret", "4242 4242 4242 4242", "493817")
    assert.equal(s.hide("Signed in with hunter2  SECRET."), "Signed in with [hidden].")
    assert.equal(s.hide("Card 4242-4242-4242-4242"), "Card [hidden]")
    assert.equal(s.hide("Your code was 493 817"), "Your code was [hidden]")
    assert.equal(s.hide("Nothing here"), "Nothing here")
  })
  test("a short one is hidden where it is all there is", () => {
    const s = openSecrets()
    s.add("12")
    assert.equal(s.hide("12"), "[hidden]")
    assert.equal(s.hide("12 apples"), "12 apples")
  })
  test("an address that carries one is cut to its site", () => {
    const s = openSecrets()
    s.add("p&ss word")
    assert.equal(s.hideIn("https://a.test/in?p=p%26ss+word"), "https://a.test/[hidden]")
    assert.equal(s.hideIn("https://a.test/in?next=%2Fgo%3Fp%3Dp%2526ss%2520word"), "https://a.test/[hidden]")
    s.add("pass+word")
    assert.equal(s.hideIn("https://a.test/in?p=pass%2Bword"), "https://a.test/[hidden]")
    assert.equal(s.hideIn("https://a.test/in?q=other"), "https://a.test/in?q=other")
  })
  test("what is being typed counts before it is finished, and its beginnings don't afterwards", () => {
    const s = openSecrets()
    s.now("c1", "hunter")
    assert.equal(s.hide("a hunter b"), "a [hidden] b")
    s.now("c1", "hunter2")
    s.now("c1", ""); s.add("hunter2")
    assert.equal(s.hide("a hunter b hunter2"), "a hunter b [hidden]")
  })
  test("a page that couldn't be asked shows nothing that is in its fields", () => {
    const s = openSecrets()
    assert.deepEqual(linesOf([{ role: "textbox", name: "Any", ref: "e1", text: "value" }], s, true), ['textbox "Any" [e1]: [hidden]'])
  })
})

const none = { hide: (x: string) => x }
test("a page is short lines, without wrappers and doubled labels", () => {
  const page: Part[] = [{ role: "generic", ref: "e1", children: [
    { role: "heading", name: "Sign in", level: 1, ref: "e2" },
    { role: "generic", ref: "e4", children: ["Name", { role: "textbox", name: "Name", ref: "e5", text: "gia" }] },
    { role: "generic", ref: "e8", children: [{ role: "checkbox", name: "Stay", checked: true, ref: "e9" }] },
    { role: "generic", ref: "e15", cursor: "pointer", text: "tap me" },
    { role: "button", name: 'Say "hi"', disabled: true, ref: "e16", children: ["Say"] },
  ] }]
  assert.deepEqual(linesOf(page, none), ['heading1 "Sign in"', 'textbox "Name" [e5]: gia', 'checkbox "Stay" [checked] [e9]', "part [e15]: tap me", 'button "Say \\"hi\\"" [disabled] [e16]'])
})
test("words and the links in them stay on one line", () => {
  assert.deepEqual(linesOf([{ role: "cell", children: ["549 points by", { role: "link", name: "ana", ref: "e1", cursor: "pointer" }, "|", { role: "link", name: "254 comments", ref: "e2", children: ["254 comments"] }] }, { role: "cell", children: ["|"] }], none), ['549 points by link "ana" [e1] | link "254 comments" [e2]'])
})
test("a long page comes in pieces, and none is too long", () => {
  const lines = linesOf(Array.from({ length: 900 }, (_, i): Part => ({ role: "listitem", text: `Line number ${i + 1} of this page` })), none)
  let from = 1, all = ""
  for (let i = 0; i < 20; i++) {
    const p = piece(lines, from)
    assert.ok(p.length < 7300)
    all += p
    const more = /Read on from line (\d+)/.exec(p)
    if (!more) break
    from = Number(more[1])
  }
  for (let i = 1; i <= 900; i++) assert.ok(all.includes(`Line number ${i} of`), String(i))
  assert.ok(piece(linesOf(["x".repeat(50_000)], none)).length < 7300)
})
test("words are found with what is around them", () => {
  const lines = ["one", "two", "Price of bread", "3 euros", "five", "six", "seven"]
  assert.equal(found(lines, "bread price"), "2: two\n3: Price of bread\n4: 3 euros\n5: five")
  assert.match(found(lines, "butter"), /Nothing in the 7 lines/)
})
test("after an action only what changed is told, or the whole if that is more", () => {
  const page = Array.from({ length: 40 }, (_, i) => `line ${i}`)
  assert.equal(changed(page, page), "(Nothing looks different since you read it last.)")
  assert.match(changed(page, [...page.slice(1), "new"])!, /^New or different:\n40: new\nGone:\nline 0\n/)
  assert.equal(changed(page, [page[3]!, ...page.slice(0, 3), ...page.slice(4)]), undefined, "the same lines in another order")
  assert.equal(changed(page, page.map((l) => `${l}!`)), undefined)
})
