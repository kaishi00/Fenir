// What the installer and the command `fenir` end with.
import assert from "node:assert/strict"
import { test } from "node:test"
import { startLink } from "@fenir/protocol"
import { encode } from "uqr"
import { drawn, opens, type Opens, type Place } from "../src/opens.ts"

const what: Opens = { ready: "Fenir is ready.", to: (at, scanned) => startLink({ at, code: "ABCD", ...(scanned ? { key: "ab".repeat(32), port: 8420 } : {}) }), scan: "Or scan this", after: ["Later"] }
const where: Place = { homes: ["http://192.168.1.5:8420", "http://10.0.0.5:8420"], port: 8420, public: undefined, env: { LANG: "en_US.UTF-8" }, user: "ana", columns: 80 }

/** The squares that a camera sees: true is black. */
function squares(text: string, halves: boolean): boolean[][] {
  return text.split("\n").flatMap((line) => {
    if (!halves) return [[...line.matchAll(/48;5;(\d+)m  /g)].map((x) => x[1] === "16")]
    const all = [...line.replace(/\x1b\[[\d;]*m/g, "")]
    return [all.map((x) => x === "█" || x === "▀"), all.map((x) => x === "█" || x === "▄")]
  })
}

test("the installer ends with an address of the home, a code to scan with all that a phone needs, and a short link to type", { tags: ["account.start-link"] }, () => {
  const said = opens(what, where)
  assert.match(said, /^    http:\/\/192\.168\.1\.5:8420\/start#ABCD$/m)
  assert.match(said, /try:\n    http:\/\/10\.0\.0\.5:8420\/start#ABCD$/m)
  assert.ok(said.includes(drawn(what.to(where.homes[0]!, true), 80, where.env)!))
  // The one that someone came in by over SSH works for them.
  assert.match(opens(what, { ...where, env: { ...where.env, SSH_CONNECTION: "10.0.0.9 5000 10.0.0.5 22" } }), /open this address:\n    http:\/\/10\.0\.0\.5:8420/)
  // Nothing to scan in a file, or where it doesn't fit.
  for (const columns of [undefined, 30]) assert.doesNotMatch(opens(what, { ...where, columns }), /scan|\x1b/)
})

test("a rented server says how to reach it without opening it to the internet, and a computer without a network that only it can", () => {
  const rented = opens(what, { ...where, homes: [], public: "203.0.113.9", user: "root" })
  assert.match(rented, /ssh -L 8420:127\.0\.0\.1:8420 root@203\.0\.113\.9/)
  assert.match(opens({ ...what, also: [1455] }, { ...where, homes: [], public: "203.0.113.9", user: "root" }), /ssh -L 8420:127\.0\.0\.1:8420 -L 1455:127\.0\.0\.1:1455 root@/)
  assert.match(rented, /^    http:\/\/127\.0\.0\.1:8420\/start#ABCD$/m)
  assert.doesNotMatch(rented, /http:\/\/203/)
  // Many of them have only an address that looks like one at home. Whoever came in by SSH gets what they typed, whatever port or computer was in between.
  const by = (from: string, o: Partial<Place> = {}) => opens(what, { ...where, homes: ["http://10.0.0.5:8420"], ...o, env: { ...where.env, SSH_CONNECTION: `${from} 5000 10.0.0.5 22` } })
  const tunnel = /ssh -L 8420:127\.0\.0\.1:8420 \.\.\.\nPut what you typed.*\n.*\n    http:\/\/127\.0\.0\.1:8420\/start#ABCD$/m
  assert.match(by("8.8.8.8"), tunnel)
  assert.match(by("8.8.8.8"), /own network.*\n    http:\/\/10\.0\.0\.5:8420\/start#ABCD$/m)
  assert.match(by("10.0.0.9"), tunnel)
  assert.match(by("10.0.0.9"), /at home, open this address:\n    http:\/\/10\.0\.0\.5:8420\/start#ABCD$/m)
  assert.match(by("8.8.8.8", { homes: [], public: "203.0.113.9" }), tunnel)
  // Only over HTTPS, and nobody here knows at which address.
  const closed = opens(what, { ...where, homes: [], closed: true })
  assert.match(closed, /only over HTTPS/)
  assert.doesNotMatch(closed, /home network|ssh/)
  assert.match(by("10.0.0.9", { homes: [], closed: true }), tunnel)
  const alone = opens(what, { ...where, homes: [] })
  assert.match(alone, /only it can open/)
  assert.doesNotMatch(alone, /ssh/)
})

test("the code to scan is the same in every kind of terminal", () => {
  for (const halves of process.platform === "win32" ? [true] : [true, false]) {
    const { data } = encode(what.to(where.homes[0]!, true), { ecc: "L", border: halves ? 4 : 2 })
    const got = squares(drawn(what.to(where.homes[0]!, true), 200, { LANG: halves ? "en_US.UTF-8" : "C" })!, halves)
    assert.deepEqual(got.slice(0, data.length), data)
  }
})
