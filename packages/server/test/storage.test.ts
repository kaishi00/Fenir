import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { folder } from "../../runner/test/helpers.ts"
import { open, openServer, transaction } from "../src/storage.ts"
import { stepFiles } from "../src/step-files.ts"
import { houseSteps, spaceSteps, type Step } from "../src/tables.ts"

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

test("steps in files run in the order of their times, each for its own database", (t) => {
  const at = folder(t), put = (name: string, sql: string) => fs.writeFileSync(path.join(at, name), sql)
  put("20270102-0900-space-more.sql", "ALTER TABLE x ADD COLUMN z")
  put("20270102-0800-space-first.sql", "-- What x is for.\nCREATE TABLE x (y)")
  put("20270101-0000-house-other.sql", "CREATE TABLE o (y)")
  put("20270103-0000-space-only-says-so.sql", "-- Its y means something else now.\n")
  put("README.md", "")
  assert.deepEqual(stepFiles("space", at).map((s) => s.name), ["first", "more", "only-says-so"])
  assert.deepEqual(stepFiles("house", at).map((s) => s.name), ["other"])
  const file = path.join(at, "x.db")
  open(file, stepFiles("space", at)).close()
  assert.deepEqual(ran(file), ["first", "more", "only-says-so"])
  // One that was begun earlier is merged after those, as it happens when two changes are made side by side.
  put("20270101-0000-space-side.sql", "CREATE TABLE side (y)")
  assert.deepEqual(stepFiles("space", at).map((s) => s.name), ["side", "first", "more", "only-says-so"])
  open(file, stepFiles("space", at)).close()
  assert.deepEqual([ran(file), tables(file)], [["first", "more", "only-says-so", "side"], ["side", "steps", "x"]])
  // So is one that a change still adds to the list in tables.ts, which comes before all files.
  const all = [{ name: "listed", sql: "CREATE TABLE listed (y)" }, ...stepFiles("space", at)]
  open(file, all).close()
  open(file, all).close()
  assert.deepEqual(ran(file), ["first", "more", "only-says-so", "side", "listed"])
  put("late.sql", "")
  assert.throws(() => stepFiles("space", at), /late\.sql/)
})

/** What a database has, whatever order its columns came in. Of a table, all that stands between its commas: columns, constraints, and what it is at the end. */
function shape(db: DatabaseSync): unknown {
  const all = db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type, name").all() as { type: string; name: string; sql: string }[]
  return all.map(({ type, name, sql }) => {
    if (type !== "table") return [type, name, sql]
    const text = sql.replace(/--.*/g, "").replace(/\s+/g, " "), from = text.indexOf("(") + 1, to = text.lastIndexOf(")"), parts = [""]
    let deep = 0
    for (const c of text.slice(from, to)) {
      if (c === "(") deep++
      if (c === ")") deep--
      if (c === "," && !deep) parts.push("")
      else parts[parts.length - 1] += c
    }
    return [type, name, parts.map((x) => x.trim()).sort(), text.slice(to + 1).trim()]
  })
}
/** Those of `late` that leave something else behind when they run after all others, as they do where a later one was merged first. */
function wrongWhenLate(steps: readonly Step[], late: readonly Step[]): string[] {
  /** Gives back those that couldn't run. */
  const run = (db: DatabaseSync, some: readonly Step[]) => some.filter((s) => {
    try { transaction(db, () => db.exec(s.sql)); return false } catch { return true }
  })
  const whole = new DatabaseSync(":memory:")
  try {
    assert.deepEqual(run(whole, steps).map((s) => s.name), [])
    const all = shape(whole)
    return late.filter((f) => {
      const db = new DatabaseSync(":memory:")
      try {
        const onIt = run(db, steps.filter((s) => s.name !== f.name)) // they build on it, so they came after it there too
        return run(db, [f, ...onIt]).length > 0 || !isDeepStrictEqual(shape(db), all)
      } finally { db.close() }
    }).map((f) => f.name)
  } finally { whole.close() }
}
test("a step that is merged after later ones gives the same tables in a database that already has those", () => {
  const made = { name: "made", sql: "CREATE TABLE x (y); CREATE TABLE z (y)" }, one = { name: "one", sql: "ALTER TABLE x ADD COLUMN a" }, two = { name: "two", sql: "ALTER TABLE x ADD COLUMN b" }
  const gone = { name: "gone", sql: "DROP TABLE z" }, onGone = { name: "on-gone", sql: "ALTER TABLE z ADD COLUMN a" }, again = { name: "again", sql: "CREATE TABLE IF NOT EXISTS z (other)" }
  assert.deepEqual(wrongWhenLate([made, one, two], [made, one, two]), [])
  assert.deepEqual(wrongWhenLate([made, onGone, gone], [onGone, gone]), ["on-gone"])
  assert.deepEqual(wrongWhenLate([made, gone, again], [gone, again]), ["gone"])
  // Only what a table checks is different, and a third step that builds on the first doesn't hide that.
  const checked = { name: "checked", sql: "CREATE TABLE IF NOT EXISTS c (y CHECK (y > 0)); CREATE TABLE d (y)" }, free = { name: "free", sql: "CREATE TABLE IF NOT EXISTS c (y)" }, onD = { name: "on-d", sql: "CREATE INDEX d_y ON d (y)" }
  assert.deepEqual(wrongWhenLate([checked, onD], [checked, onD]), [])
  assert.deepEqual(wrongWhenLate([checked, free, onD], [checked, onD]), ["checked"])
  for (const [of, steps, last] of [["house", houseSteps, "speaks"], ["space", spaceSteps, "skills-saved"]] as const) {
    assert.equal(new Set(steps.map((s) => s.name)).size, steps.length, "two steps have the same name")
    // All since there are files: also one that was still added to tables.ts, which runs after the files where those were first.
    const since = steps.slice(steps.findIndex((s) => s.name === last) + 1)
    assert.ok(since.length >= stepFiles(of).length)
    assert.deepEqual(wrongWhenLate(steps, since), [], "make it a file with a new time in its name")
  }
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
