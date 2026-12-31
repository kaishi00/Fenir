import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { appLink, parseAppLink } from "../src/index.ts"

const key = "a".repeat(64), code = "Zm9v_-9"

describe("what a phone scans", { tags: ["away.scan"] }, () => {
  test("says which server it is, how to get there and what for", () => {
    for (const x of [
      { key, relay: "https://relay.example.org/", at: ["192.168.1.5:45871", "[fd00::1]:45871"], address: null, code },
      { key, relay: null, at: ["192.168.1.5:45871"], address: null, code },
      { key: null, relay: null, at: [], address: "https://fenir.example.ts.net/", code },
      { key, relay: "https://relay.example.org/", at: [], address: null, code: null },
    ]) {
      const link = appLink(x)
      assert.match(link, /^fenir:\/\/open#/)
      assert.ok(!link.includes(" "))
      assert.deepEqual(parseAppLink(link), x)
    }
  })
  test("is refused when it isn't one, or leads nowhere", () => {
    for (const x of ["", "https://example.org/#k=1", "fenir://open", "fenir://open#c=abc", `fenir://open#k=short&c=abc`, `fenir://open#k=${key}&r=http://relay.example.org`, "fenir://open#u=javascript:alert(1)", `fenir://open#k=${key}&a=nonsense`])
      assert.equal(parseAppLink(x), undefined, x)
  })
  test("leaves out what it doesn't know, so a newer Fenir can say more", () => {
    assert.equal(parseAppLink(`fenir://open#k=${key}&zz=1&c=${code}`)?.code, code)
  })
})
