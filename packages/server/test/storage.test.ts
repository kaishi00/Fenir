import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { open, openServer } from "../src/storage.ts"
import { spaceSteps, type Step } from "../src/tables.ts"

const names = (file: string, sql: string) => {
  const db = new DatabaseSync(file)
  try { return db.prepare(sql).all().map((r) => r.name as string) } finally { db.close() }
}
const tables = (file: string) => names(file, "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
const ran = (file: string) => names(file, "SELECT name FROM steps ORDER BY rowid")
const step = (name: string, sql = `CREATE TABLE ${name} (x TEXT) STRICT`): Step => ({ name, sql })

test("a folder made by stage 1 opens, and everything in it is still there", (t) => {
  const dir = folder(t), space = path.join(dir, "spaces", "s-ana")
  fs.mkdirSync(space, { recursive: true })
  const made = (at: string, schema: string, rows: string) => {
    const db = new DatabaseSync(at)
    db.exec(fs.readFileSync(path.join(import.meta.dirname, "fixtures", schema), "utf8"))
    db.exec(rows)
    db.close()
  }
  made(path.join(dir, "server.db"), "stage-1-server.sql", `
    INSERT INTO settings VALUES ('chatgpt-others', 'on');
    INSERT INTO spaces VALUES ('s-ana', 'personal', 'Ana');
    INSERT INTO people VALUES ('p-ana', 'Ana', 'owner', 's-ana');
    INSERT INTO members VALUES ('s-ana', 'p-ana');
    INSERT INTO runners (id, person, name, platform, fingerprint) VALUES ('r-mac', 'p-ana', 'mac', 'darwin', 'f');`)
  made(path.join(space, "space.db"), "stage-1-space.sql", `
    INSERT INTO commands (id, runner, person, created, command) VALUES ('c1', 'r-mac', 'p-ana', 1, '{}');
    INSERT INTO sign_ins VALUES ('openai', 'sealed');`)
  for (let time = 1; time <= 2; time++) {
    const server = openServer(dir), s = server.space(server.access("p-ana", server.personalSpace("p-ana")))
    assert.equal(server.setting("chatgpt-others", () => "off"), "on")
    assert.deepEqual(server.runnerSpaces("r-mac"), ["s-ana"])
    assert.deepEqual({ ...s.prepare("SELECT id, state FROM commands").get() }, { id: "c1", state: "queued" })
    assert.deepEqual({ ...s.prepare("SELECT * FROM sign_ins").get() }, { provider: "openai", sealed: "sealed" })
    server.close()
  }
})

test("a step that fails leaves the database as it was, and says which one", (t) => {
  const file = path.join(folder(t), "x.db")
  open(file, [step("one")]).close()
  const bad = step("two", "CREATE TABLE two (x TEXT) STRICT; INSERT INTO one VALUES ('half'); INSERT INTO nowhere VALUES (1)")
  assert.throws(() => open(file, [step("one"), bad, step("three")]), (e: any) => e.code === "two" && /x\.db.*step "two".*nowhere/.test(e.message))
  assert.deepEqual([tables(file), ran(file), names(file, "SELECT x AS name FROM one")], [["one", "steps"], ["one"], []])
  // Once it is mended, it goes on from there.
  open(file, [step("one"), step("two"), step("three")]).close()
  assert.deepEqual(ran(file), ["one", "two", "three"])
})

test("a database that has some of the steps gets only the rest", (t) => {
  const file = path.join(folder(t), "x.db")
  const all = [step("one"), step("two"), step("three")]
  open(file, all.slice(0, 2)).close()
  open(file, all).close() // a second CREATE TABLE of the same name would throw
  assert.deepEqual([tables(file), ran(file)], [["one", "steps", "three", "two"], ["one", "two", "three"]])
})

test("the server names a step that failed when it starts", (t) => {
  const dir = folder(t), db = new DatabaseSync(path.join(dir, "server.db"))
  db.exec("CREATE TABLE x (y); CREATE INDEX people ON x (y)") // so that no table can have that name
  db.close()
  const said = spawnSync(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", dir, "--port", "0"], { encoding: "utf8", timeout: 30_000 })
  assert.equal(said.status, 1)
  assert.match(said.stderr, /server\.db.*step "stage-1"/)
})

test("requests made before an answer could take several are all still there, in the same order", (t) => {
  const file = path.join(folder(t), "x.db"), at = spaceSteps.findIndex((s) => s.name === "parts")
  const before = open(file, spaceSteps.slice(0, at))
  const add = before.prepare("INSERT INTO requests (id, chat, message, account, model, purpose, state, counted, estimate, input, started, ended, looks, look_at) VALUES (?, 'c', 'm', 'a', 'b', 'chat', 'done', 'final', 3, 4, 5, 6, 2, ?)")
  for (const id of ["z", "a", "k"]) add.run(id, id === "a" ? 9 : null)
  before.exec("DELETE FROM requests WHERE id = 'z'")
  const all = (db: DatabaseSync) => db.prepare("SELECT rowid AS row, * FROM requests ORDER BY rowid").all().map((r) => ({ ...r })), was = all(before), indexes = "SELECT name FROM sqlite_schema WHERE type = 'index' AND name LIKE 'requests_%' ORDER BY name", had = names(file, indexes)
  before.close()
  const after = open(file, spaceSteps)
  t.after(() => after.close())
  // Steps that came later added columns and an index of their own.
  const now = all(after).map((r) => Object.fromEntries(Object.keys(was[0]!).map((k) => [k, (r as Record<string, unknown>)[k]])))
  assert.deepEqual([was.map((r) => r.id), now, had.filter((n) => !names(file, indexes).includes(n))], [["a", "k"], was, []])
})

test("a setting that is there is only read: nothing is made for it, and nobody who is saving holds it up", (t) => {
  const dir = folder(t), server = openServer(dir), other = new DatabaseSync(path.join(dir, "server.db"))
  t.after(() => { other.close(); server.close() })
  assert.equal(server.setting("mine", () => "first"), "first")
  other.exec("BEGIN IMMEDIATE")
  assert.equal(server.setting("mine", () => assert.fail("made again")), "first")
  other.exec("ROLLBACK")
})
