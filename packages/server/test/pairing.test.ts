import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { openPairing, WrongCode } from "../src/pairing.ts"
import { NotFound, openServer } from "../src/storage.ts"

function setup(t: Parameters<typeof folder>[0]) {
  const dir = folder(t)
  const server = openServer(dir)
  t.after(() => { try { server.close() } catch { /* closed by the test */ } })
  const clock = { now: 1_000_000 }
  const pairing = openPairing(server, () => clock.now)
  return { dir, server, clock, pairing, ana: server.addPerson("Ana", "owner"), ben: server.addPerson("Ben", "member") }
}

test("a code works once", (t) => {
  const { pairing, ana } = setup(t)
  const code = pairing.newCode(ana)
  assert.match(code, /^[A-Z2-9]{8}$/)
  const { runner, secret } = pairing.pair(` ${code.toLowerCase()} `, "mac", "darwin")
  assert.equal(pairing.checkSecret(secret), runner)
  assert.equal(pairing.checkSecret(`${secret}x`), undefined)
  assert.throws(() => pairing.pair(code, "mac", "darwin"), WrongCode)
})

test("a code stops working after 10 minutes", (t) => {
  const { pairing, ana, clock } = setup(t)
  const early = pairing.newCode(ana), late = pairing.newCode(ana)
  clock.now += 10 * 60_000 - 1
  pairing.pair(early, "mac", "darwin")
  clock.now += 1
  assert.throws(() => pairing.pair(late, "mac", "darwin"), WrongCode)
})

test("a code stops working after 5 wrong tries", (t) => {
  const { pairing, ana } = setup(t)
  const first = pairing.newCode(ana)
  for (let i = 0; i < 4; i++) assert.throws(() => pairing.pair("WRONG234", "x", "x"), WrongCode)
  pairing.pair(first, "mac", "darwin")
  const second = pairing.newCode(ana)
  for (let i = 0; i < 5; i++) assert.throws(() => pairing.pair("WRONG234", "x", "x"), WrongCode)
  assert.throws(() => pairing.pair(second, "mac", "darwin"), WrongCode)
})

test("the database holds no secret, only its fingerprint", (t) => {
  const { dir, server, pairing, ana } = setup(t)
  const key = pairing.newKey(ana), code = pairing.newCode(ana), waiting = pairing.newCode(ana)
  const { secret } = pairing.pair(code, "mac", "darwin")
  assert.equal(pairing.checkKey(key), ana)
  server.close()
  const saved = fs.readdirSync(dir).filter((f) => f.startsWith("server.db")).map((f) => fs.readFileSync(path.join(dir, f), "latin1")).join()
  assert.ok(saved.includes("mac"))
  for (const s of [key, code, waiting, secret]) assert.ok(!saved.includes(s))
})

test("a space opens only to the people in it", (t) => {
  const { server, ana, ben } = setup(t)
  const project = server.addProject("Garden", [ana])
  server.space(server.access(ana, project))
  assert.throws(() => server.access(ben, project), NotFound)
  assert.throws(() => server.access(ben, server.personalSpace(ana)), NotFound)
  assert.throws(() => server.access(ben, "no-such-space"), NotFound)
  // An object that only looks like access doesn't open anything.
  assert.throws(() => server.space({ ...server.access(ana, project) }), NotFound)
  const held = server.access(ana, project)
  server.db.prepare("DELETE FROM members WHERE person = ? AND space = ?").run(ana, project)
  assert.throws(() => server.space(held), NotFound)
})
