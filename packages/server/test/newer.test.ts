// Updates: when one may start, that only a signed one counts, and that a program and its data go back together.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test, type TestContext } from "node:test"
import { folder } from "../../runner/test/helpers.ts"
import { openRecords } from "../../runner/src/records.ts"
import { ask, take } from "../src/newer/apply.ts"
import { copies, endGoingBack, goBack, itRuns, makeCopy, needsCopy, tidyCopies } from "../src/newer/copies.ts"
import { mostMissed, openKeeper } from "../src/newer/keeper.ts"
import { get, isNewer, look, signed } from "../src/newer/release.ts"
import { atFirst, inHours, mayStart, type Hours } from "../src/newer/when.ts"
import { workIn } from "../src/newer/work.ts"
import { openPeople } from "../src/people.ts"
import { openServer, type Server } from "../src/storage.ts"

const night: Hours = { alone: true, from: "23:00", to: "05:00", zone: "America/New_York", soon: 15, copies: 7, aside: 30 }, idle = { tasks: 0, answers: 0, commands: 0, browsers: 0, next: null }
/** 2026-12-31 in New York, where it is five hours before UTC. */
const at = (clock: string) => Date.parse(`2026-12-31T${clock}:00-05:00`)

function household(t: TestContext) {
  const dir = folder(t)
  let server = openServer(dir)
  const people = Object.fromEntries((["Ana", "Ben"] as const).map((n, i) => [n, server.addPerson(n, i ? "member" : "owner")])) as Record<"Ana" | "Ben", string>
  t.after(() => server.close())
  const self = {
    dir, people, get server(): Server { return server },
    db: (n: "Ana" | "Ben") => server.space(server.access(people[n], server.personalSpace(people[n]))),
    folder: (n: "Ana" | "Ben") => path.join(dir, "spaces", server.personalSpace(people[n])),
    stop: () => server.close(), start: () => { server = openServer(dir) },
    say(n: "Ana" | "Ben", text: string, state: string | null = null, chat = `c-${n}`): void {
      const db = self.db(n)
      db.prepare("INSERT OR IGNORE INTO bots (id, n, name, created) VALUES ('b', 1, 'Bo', 1)").run()
      db.prepare("INSERT OR IGNORE INTO chats (id, bot, kind, n, title, created, active) VALUES (?, 'b', 'session', 1, '', 1, 1)").run(chat)
      db.prepare("INSERT INTO messages (id, chat, n, created, text, sender, state) VALUES (?, ?, 1, (SELECT coalesce(max(created), 0) + 1 FROM messages), ?, ?, ?)").run(randomUUID(), chat, text, state ? "model" : "person", state)
    },
    said: (n: "Ana" | "Ben") => self.db(n).prepare("SELECT text FROM messages ORDER BY created").all().map((r) => r.text),
  }
  self.db("Ana"); self.db("Ben")
  return self
}

test("it starts by itself only if that was turned on, within its hours, with nothing at work and nothing due soon", { tags: ["update.choose"] }, () => {
  assert.equal(mayStart(idle, at("23:30"), { ...night, alone: false }), "off")
  assert.deepEqual(["22:59", "23:00", "04:59", "05:00", "12:00"].map((c) => mayStart(idle, at(c), night)), ["hours", "go", "go", "hours", "hours"])
  for (const k of ["tasks", "answers", "commands", "browsers"]) assert.equal(mayStart({ ...idle, [k]: 1 }, at("23:30"), night), "work", k)
  assert.equal(mayStart({ ...idle, next: at("23:30") + 15 * 60_000 - 1 }, at("23:30"), night), "soon")
  assert.equal(mayStart({ ...idle, next: at("23:30") + 15 * 60_000 }, at("23:30"), night), "go")
  assert.equal(mayStart({ ...idle, next: 1 }, at("23:30"), night), "soon") // it is late already
  assert.ok(inHours({ ...night, from: "03:00", to: "03:00" }, at("12:00")))
  // 02:30 isn't on the clocks there on 2027-03-14, which costs nobody the night.
  assert.ok(inHours({ ...night, from: "02:00", to: "04:00" }, Date.parse("2027-03-14T03:30:00-04:00")))
})

test("what runs is counted for everyone in the household, while the server runs and after it was stopped", (t) => {
  const h = household(t)
  assert.deepEqual(workIn(h.dir), idle)
  h.say("Ben", "so far", "writing")
  h.say("Ana", "waits to ask its model again", "writing", "c-waits")
  h.db("Ana").exec("UPDATE messages SET until = 9000 WHERE chat = 'c-waits'")
  h.say("Ana", "waits for her yes", "writing", "c-asks")
  h.db("Ana").exec("INSERT INTO parts (message, nr, text, call, name, input) SELECT id, 1, '', 'x', 'run', '{}' FROM messages WHERE chat = 'c-asks'")
  h.db("Ana").exec("INSERT INTO approvals (id, message, of, value, title, may, part, later) SELECT 'q', id, 'command', 'ls', 'x', '[]', 1, '{}' FROM messages WHERE chat = 'c-asks'")
  h.say("Ana", "so far", "writing", "c-task")
  h.db("Ana").exec("INSERT INTO tasks (chat, asked, state, most, began) VALUES ('c-task', '', 'running', 1, 1)")
  h.server.db.prepare("INSERT INTO runners (id, person, name, platform, kind) VALUES ('here', ?, 'x', 'linux', 'local'), ('far', ?, 'y', 'linux', 'remote')").run(h.people.Ana, h.people.Ana)
  const command = h.db("Ben").prepare("INSERT INTO commands (id, runner, person, created, command, state) VALUES (?, ?, ?, 1, '{}', 'running')")
  command.run("c1", "here", h.people.Ben)
  command.run("c2", "far", h.people.Ben) // that computer goes on by itself
  h.db("Ben").exec("INSERT INTO schedules (id, bot, words, at, missed, state, next, created) VALUES ('s', 'b', 'w', 'x', 'once', 'on', 5000, 1)")
  const all = { tasks: 1, answers: 1, commands: 1, browsers: 0, next: 5000 }
  assert.deepEqual(workIn(h.dir), all)
  h.stop()
  assert.deepEqual(workIn(h.dir), all)
  h.start()
})

/** A place with a release, as GitHub has it. */
async function place(t: TestContext, version = "0.2.0") {
  const key = generateKeyPairSync("ed25519"), by = [key.publicKey.export({ format: "der", type: "spki" }).toString("base64")], files = new Map<string, Buffer>()
  const publish = (v: string, body = `Fenir ${v}`, k = key.privateKey) => {
    const name = `fenir-${v}-linux-x64.tar.xz`, of = JSON.stringify({ version: v, commit: "abc", files: [{ name, system: "linux-x64", size: body.length, sha256: createHash("sha256").update(body).digest("hex") }] })
    files.set(name, Buffer.from(body)).set("fenir.json", Buffer.from(of)).set("fenir.json.sig", Buffer.from(signed(of, k) + "\n"))
    return name
  }
  publish(version)
  const web = http.createServer((q, r) => { const f = files.get(q.url!.slice(1)); r.writeHead(f ? 200 : 404).end(f) }).listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.close(); web.closeAllConnections() })
  return { at: `http://127.0.0.1:${(web.address() as AddressInfo).port}`, by, files, publish }
}
const than = { version: "0.1.0", system: "linux-x64" }

test("only a newer release that Fenir signed is taken, and only its own file", { tags: ["update.signed"] }, async (t) => {
  const p = await place(t), to = folder(t), found = (await look(than, p))!
  assert.equal(found.version, "0.2.0")
  assert.equal(fs.readFileSync(await get(found, to, p), "utf8"), "Fenir 0.2.0")
  assert.deepEqual([isNewer("0.10.0", "0.9.9"), isNewer("0.2.0", "0.2.0"), isNewer("0.1.9", "0.2.0")], [true, false, false])
  assert.equal(await look({ ...than, version: "0.2.0" }, p), undefined)
  assert.equal(await look({ ...than, version: "0.3.0" }, p), undefined) // an old one, though it is signed
  assert.equal(await look({ ...than, system: "mac-x64" }, p), undefined)
  await assert.rejects(look(than, { at: p.at }), /isn't signed/)
  p.publish("0.9.0", "bad", generateKeyPairSync("ed25519").privateKey)
  await assert.rejects(look(than, p), /isn't signed/)
  for (const [body, why] of [["Fenir 0.2.1", /isn't the file/], ["Fenir 0.2.0 and more", /longer/]] as const) {
    fs.rmSync(path.join(to, found.file.name), { force: true })
    p.files.set(found.file.name, Buffer.from(body))
    await assert.rejects(get(found, to, p), why)
    assert.deepEqual(fs.readdirSync(to), [])
  }
})

test("it waits through nights with work, says so after some, and goes in the first quiet moment", { tags: ["update.choose"] }, async (t) => {
  const h = household(t), p = await place(t), put: string[] = []
  let now = at("20:00")
  const k = openKeeper(h.server, { ...p, than, folder: folder(t), now: () => now, everyMs: 1 << 30, install: (n) => { put.push(n.version) } })
  t.after(() => k.close())
  await k.start()
  assert.deepEqual([k.status().newest, k.status().hours.alone, k.status().waits], ["0.2.0", false, null]) // off at first
  k.setHours(night)
  h.say("Ben", "so far", "writing")
  for (let n = 1; n <= mostMissed; n++) {
    for (now = at("23:30") + (n - 1) * 86_400_000; now < at("23:30") + (n - 1) * 86_400_000 + 7 * 3600_000; now += 3600_000) await k.start()
    assert.deepEqual([put, k.status().missed, k.status().noQuiet], [[], n, n === mostMissed])
  }
  h.db("Ben").exec("UPDATE messages SET state = 'done'")
  await k.start()
  assert.deepEqual([put, k.status().waits], [[], "hours"])
  now = at("23:30") + 5 * 86_400_000
  await k.start()
  assert.deepEqual(put, ["0.2.0"])
})

test("with all day to go in, each day without a quiet moment counts too", { tags: ["update.choose"] }, async (t) => {
  const h = household(t), p = await place(t)
  let now = at("12:00")
  const k = openKeeper(h.server, { ...p, than, folder: folder(t), now: () => now, everyMs: 1 << 30, install: () => assert.fail("it waits") })
  t.after(() => k.close())
  k.setHours({ ...night, from: "03:00", to: "03:00" })
  h.say("Ben", "so far", "writing")
  await k.start()
  for (let hours = 0; hours < mostMissed * 24; hours++) { now += 3600_000; await k.start() }
  assert.deepEqual([k.status().missed, k.status().noQuiet], [mostMissed, true])
})

test("it is handed over once, until it is known what came of it, and a download that fails isn't tried all the time", async (t) => {
  const h = household(t), p = await place(t), put: string[] = [], to = folder(t), file = p.files.get("fenir-0.2.0-linux-x64.tar.xz")!
  let now = at("23:30"), came: { version: string; outcome: "work" | "failed"; at: number } | undefined, gets = 0
  const open = () => openKeeper(h.server, { ...p, than, folder: to, now: () => now, everyMs: 1 << 30, said: () => came, install: (n) => { put.push(n.version); fs.writeFileSync(path.join(to, "wanted.json"), "{}") } })
  let k = open()
  t.after(() => k.close())
  k.setHours(night)
  const get = p.files.get.bind(p.files)
  p.files.get = (name) => { if (name.endsWith(".xz")) gets++; return get(name) }
  p.files.set("fenir-0.2.0-linux-x64.tar.xz", Buffer.from("Fenir 0.2.x"))
  for (let n = 0; n < 60; n++) { await k.start(); now += 60_000 }
  assert.ok(gets > 2 && gets < 8, `${gets} times in an hour`)
  assert.match(k.status().problem!, /isn't the file/)
  await k.update("not")
  assert.equal(k.status().problem, null) // nothing tries again now
  p.files.set("fenir-0.2.0-linux-x64.tar.xz", file)
  await k.update("idle") // pressing it doesn't wait
  assert.deepEqual([put.length, k.status().busy, k.status().problem], [1, true, null])
  for (let n = 0; n < 5; n++) { now += 60_000; await k.start() }
  // The server was ended and started, and what installs it hasn't said anything yet.
  k.close(); k = open()
  await k.start()
  assert.deepEqual([put.length, k.status().busy], [1, true])
  assert.ok(fs.existsSync(path.join(to, "wanted.json")))
  // An error that doesn't say of which version holds back that one, and not the next.
  came = { version: "", outcome: "failed", at: now }
  await k.start()
  assert.deepEqual([put.length, k.status().failed, k.status().asked], [1, "failed", false])
  p.publish("0.3.0")
  now += 60_000
  await k.look()
  await k.start()
  assert.deepEqual([put, k.status().failed], [["0.2.0", "0.3.0"], null])
  // Taken back before it was looked at.
  await k.update("not")
  assert.deepEqual([fs.existsSync(path.join(to, "wanted.json")), k.status().busy], [false, false])
})

test("the owner can have it wait for what runs, take that back, or not wait", { tags: ["update.choose"] }, async (t) => {
  const h = household(t), p = await place(t), put: string[] = [], k = openKeeper(h.server, { ...p, than, folder: folder(t), everyMs: 1 << 30, said: () => came, install: (n) => { put.push(n.version) } })
  let came: { version: string; outcome: "work"; at: number } | undefined
  t.after(() => k.close())
  await k.start()
  h.say("Ben", "so far", "writing")
  await k.update("idle")
  assert.deepEqual([put, k.status().asked, k.status().waits, k.status().work.answers], [[], true, "work", 1])
  await k.update("not")
  h.db("Ben").exec("UPDATE messages SET state = 'done'")
  await k.start()
  assert.deepEqual(put, [])
  await k.update("idle")
  assert.deepEqual(put, ["0.2.0"])
  came = { version: "0.2.0", outcome: "work", at: Date.now() }
  h.say("Ben", "more", "writing")
  await k.update("now")
  assert.deepEqual(put, ["0.2.0", "0.2.0"])
})

/** A newer Fenir gives one person's database a shape that this one doesn't know. */
const newShape = (h: ReturnType<typeof household>) => h.db("Ben").exec("CREATE TABLE later (x TEXT); INSERT INTO steps VALUES ('from-the-future')")

test("the data goes back with the program only if its shape changed, for everyone, and what came since is set aside", { tags: ["update.back"] }, (t) => {
  const h = household(t)
  h.say("Ana", "ana before"); h.say("Ben", "ben before")
  const keptFile = path.join(h.folder("Ben"), "files", "f1")
  fs.mkdirSync(path.dirname(keptFile)); fs.writeFileSync(keptFile, "a picture")
  // A runner's record in the same folder, as when Fenir isn't installed for the whole computer.
  const records = openRecords(path.join(h.dir, "runner", "commands")), before = records.changes
  h.stop()
  const copy = makeCopy(h.dir, "0.1.0")
  h.start()
  assert.equal(needsCopy(h.dir, copy), false)
  h.say("Ana", "ana after"); h.say("Ben", "ben after")
  fs.rmSync(keptFile); fs.writeFileSync(path.join(h.folder("Ben"), "files", "f2"), "a later one")
  records.receive({ id: randomUUID(), space: "s", command: "x" } as never)
  assert.ok(records.changes > before)
  newShape(h)
  assert.equal(needsCopy(h.dir, copy), true)
  h.stop()
  const { aside } = goBack(h.dir, copy.id, { ran: true })
  h.start()
  assert.deepEqual([h.said("Ana"), h.said("Ben")], [["ana before"], ["ben before"]])
  assert.equal(fs.readFileSync(keptFile, "utf8"), "a picture")
  assert.equal(needsCopy(h.dir, copy), false)
  assert.equal(openRecords(path.join(h.dir, "runner", "commands")).changes, records.changes) // it still knows what ran
  const old = path.join(h.dir, "aside", aside!), db = new DatabaseSync(path.join(old, path.relative(h.dir, h.folder("Ben")), "space.db"), { readOnly: true })
  t.after(() => db.close())
  assert.deepEqual(db.prepare("SELECT text FROM messages ORDER BY created").all().map((r) => r.text), ["ben before", "ben after"])
  assert.equal(fs.readFileSync(path.join(old, path.relative(h.dir, h.folder("Ben")), "files", "f2"), "utf8"), "a later one")
})

test("what was taken away since the copy doesn't come back with it", (t) => {
  const h = household(t), db = () => h.server.db, session = (id: string) => db().prepare("INSERT INTO sessions (id, person, fingerprint, device, created, seen) VALUES (?, ?, ?, 'x', 1, 1)").run(id, h.people.Ben, `f-${id}`)
  session("stays"); session("signed out")
  db().prepare("UPDATE people SET password = 'old'").run()
  db().prepare("INSERT INTO runners (id, person, name, platform, fingerprint, kind) VALUES ('here', ?, 'x', 'linux', 'old secret', 'local'), ('gone', ?, 'y', 'linux', 'its', 'remote')").run(h.people.Ana, h.people.Ana)
  h.stop()
  const copy = makeCopy(h.dir, "0.1.0")
  h.start()
  session("came later")
  db().exec("DELETE FROM sessions WHERE id = 'signed out'; UPDATE sessions SET phone = 'its key' WHERE id = 'stays'; UPDATE people SET password = 'new' WHERE name = 'Ben'; UPDATE runners SET fingerprint = NULL WHERE id = 'gone'; UPDATE runners SET fingerprint = 'new secret' WHERE id = 'here'")
  h.stop()
  goBack(h.dir, copy.id, { ran: true })
  h.start()
  assert.deepEqual(db().prepare("SELECT id, phone FROM sessions").all().map((r) => [r.id, r.phone]), [["stays", "its key"]])
  assert.deepEqual(db().prepare("SELECT password FROM people ORDER BY name").all().map((r) => r.password), ["old", "new"])
  assert.deepEqual(db().prepare("SELECT id, fingerprint FROM runners ORDER BY id").all().map((r) => ({ ...r })), [{ id: "gone", fingerprint: null }, { id: "here", fingerprint: "new secret" }])
})

test("after going back, a sign-in still works on its own phone only, never on another person's", { tags: ["away.keys"] }, async (t) => {
  const dir = folder(t), password = "a long enough one"
  let server = openServer(dir), people = openPeople(server)
  t.after(() => server.close())
  const ana = await people.setUp(people.setUpCode()!, "Ana", password, "x", "ana's phone")
  const ben = await people.join(people.invite(ana.session.person, "Ben", "member").code, password, "y")
  server.close()
  const copy = makeCopy(dir, "0.1.0")
  server = openServer(dir); people = openPeople(server)
  assert.equal(people.check(ben.secret, "ben's phone")?.person, ben.session.person) // tied to it only after the copy
  server.close()
  goBack(dir, copy.id, { ran: true })
  server = openServer(dir); people = openPeople(server)
  assert.equal(people.check(ben.secret, "ana's phone"), undefined) // first, or a sign-in that lost its phone would take this one
  assert.equal(people.check(ana.secret, "ben's phone"), undefined)
  assert.equal(people.check(ben.secret, "ben's phone")?.person, ben.session.person)
  assert.equal(people.check(ana.secret, "ana's phone")?.person, ana.session.person)
})

test("cut off at any step, there is all of the old data or all of the new", (t) => {
  const steps = ["renameSync", "copyFileSync", "linkSync", "rmSync", "writeFileSync"] as const, h = household(t)
  h.say("Ana", "ana before"); h.say("Ben", "ben before")
  fs.mkdirSync(path.join(h.folder("Ben"), "files")); fs.writeFileSync(path.join(h.folder("Ben"), "files", "f1"), "x")
  h.stop()
  const copy = makeCopy(h.dir, "0.1.0")
  h.start()
  h.say("Ana", "ana after"); h.say("Ben", "ben after"); newShape(h)
  h.stop()
  const code = (n: number, act: string) => `
    import fs from "node:fs"
    import { syncBuiltinESMExports } from "node:module"
    let left = ${n}
    for (const f of ${JSON.stringify(steps)}) { const real = fs[f]; fs[f] = (...x) => { if (left-- === 0) process.kill(process.pid, "SIGKILL"); return real(...x) } }
    syncBuiltinESMExports()
    const { goBack, makeCopy } = await import(${JSON.stringify(new URL("../src/newer/copies.ts", import.meta.url).href)})
    ${act}`
  let ended = 0
  const seen = new Set<string>()
  for (let n = 0; !ended && n < 60; n++) {
    const dir = path.join(folder(t), "data")
    fs.cpSync(h.dir, dir, { recursive: true })
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code(n, `goBack(${JSON.stringify(dir)}, "${copy.id}", { ran: true })`)], { encoding: "utf8" })
    if (r.status === 0) ended = n
    else assert.ok(r.signal === "SIGKILL" || process.platform === "win32", r.stderr)
    const s = openServer(dir), said = Object.values(h.people).map((p) => s.space(s.access(p, s.personalSpace(p))).prepare("SELECT text FROM messages ORDER BY created DESC LIMIT 1").get()!.text)
    s.close()
    assert.ok(["ana before,ben before", "ana after,ben after"].includes(said.join()), `${n}: ${said.join()}`)
    seen.add(said.join())
    assert.equal(fs.existsSync(path.join(dir, "going-back.json")), false)
    assert.equal(copies(dir).length, 1)
  }
  assert.ok(ended > 10, `${ended} steps`)
  assert.equal(seen.size, 2)
  // And a copy that was cut off is none.
  const dir = path.join(folder(t), "data")
  fs.cpSync(h.dir, dir, { recursive: true })
  spawnSync(process.execPath, ["--input-type=module", "-e", code(3, `makeCopy(${JSON.stringify(dir)}, "0.2.0")`)])
  assert.deepEqual(copies(dir).map((c) => c.version), ["0.1.0"])
  h.start()
})

test("a new version that never ran leaves nothing aside, and copies don't stay for long", (t) => {
  const h = household(t)
  h.say("Ana", "ana before")
  h.stop()
  const day = 86_400_000, first = makeCopy(h.dir, "0.1.0", day), second = makeCopy(h.dir, "0.2.0", 2 * day)
  assert.deepEqual(goBack(h.dir, second.id, { ran: false }), { aside: null })
  assert.deepEqual(fs.readdirSync(path.join(h.dir, "aside")), [])
  tidyCopies(h.dir, atFirst, 3 * day)
  assert.deepEqual(copies(h.dir).map((c) => c.id), [second.id])
  itRuns(h.dir) // what the scripts look for
  assert.ok(fs.existsSync(path.join(h.dir, "copies", second.id, "ran")))
  goBack(h.dir, second.id, { ran: true, now: 3 * day })
  tidyCopies(h.dir, { copies: null, aside: null }, 1000 * day)
  assert.equal(copies(h.dir).length, 1)
  tidyCopies(h.dir, atFirst, 10 * day)
  assert.deepEqual([copies(h.dir), fs.readdirSync(path.join(h.dir, "aside")).length], [[], 1])
  tidyCopies(h.dir, atFirst, 34 * day)
  assert.deepEqual(fs.readdirSync(path.join(h.dir, "aside")), [])
  assert.throws(() => goBack(h.dir, first.id, { ran: true }), /no such copy/)
  endGoingBack(h.dir)
  h.start()
  assert.deepEqual(h.said("Ana"), ["ana before"])
})

test("the program that an installation calls copies, leaves alone what is at work, and puts back", { tags: ["update.back"] }, (t) => {
  const h = household(t), run = (...a: string[]) => spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/newer/change.ts"), ...a], { encoding: "utf8" })
  h.say("Ana", "ana before")
  h.say("Ben", "ben before")
  h.stop()
  const db = new DatabaseSync(path.join(h.dir, "spaces", fs.readdirSync(path.join(h.dir, "spaces"))[0]!, "space.db")), last = db.prepare("SELECT id, state FROM messages ORDER BY created DESC LIMIT 1").get()!
  const state = (s: unknown) => db.prepare("UPDATE messages SET state = ? WHERE id = ?").run(s as string, last.id as string)
  state("writing")
  const house = new DatabaseSync(path.join(h.dir, "server.db")), set = (name: string, value: unknown) => house.prepare("INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(name, JSON.stringify(value))
  set("update-handed", { version: "0.2.0", at: 1 }); set("update-asked", "0.2.0")
  const busy = run("before", h.dir, "idle")
  assert.deepEqual([busy.status, busy.stdout, copies(h.dir), run("may", h.dir).status], [3, "", [], 3], busy.stderr)
  state(last.state)
  db.close()
  assert.equal(run("may", h.dir).status, 0)
  // Their hours are over by now, or they changed their mind.
  const clock = (ms: number) => new Date(Date.now() + ms).toISOString().slice(11, 16)
  set("update-asked", null); set("update-hours", { ...atFirst, alone: true, from: clock(-7200_000), to: clock(-3600_000) })
  assert.equal(run("may", h.dir).status, 3)
  set("update-hours", { ...atFirst, alone: true, from: clock(-3600_000), to: clock(3600_000) })
  assert.equal(run("may", h.dir).status, 0)
  house.close()
  const made = run("before", h.dir, "idle"), id = made.stdout.trim()
  assert.equal(made.status, 0, made.stderr)
  assert.deepEqual(copies(h.dir).map((c) => c.id), [id])
  h.start()
  h.say("Ana", "ana after")
  h.stop()
  assert.equal(run("back", h.dir, id).status, 0)
  assert.equal(fs.readdirSync(path.join(h.dir, "aside")).length, 1)
  h.start()
  assert.deepEqual([h.said("Ana"), h.said("Ben")], [["ana before"], ["ben before"]])
  assert.equal(run("back", h.dir).status, 1)
})

test("one that didn't start isn't tried again by itself, only when the owner asks", { tags: ["update.back"] }, async (t) => {
  const h = household(t), p = await place(t), put: string[] = []
  let now = at("23:30"), came: { version: string; outcome: "work" | "back"; at: number } | undefined
  const k = openKeeper(h.server, { ...p, than, folder: folder(t), now: () => now, everyMs: 1 << 30, said: () => came, install: (n) => { put.push(n.version) } })
  t.after(() => k.close())
  k.setHours(night)
  await k.start()
  came = { version: "0.2.0", outcome: "work", at: now } // something had begun, so it goes on trying
  await k.start()
  assert.equal(put.length, 2)
  came = { version: "0.2.0", outcome: "back", at: now }
  await k.start()
  assert.deepEqual([put.length, k.status().failed], [2, "back"])
  now += 60_000
  await k.update("idle")
  assert.deepEqual([put.length, k.status().failed], [3, null])
})

test("what installs an update believes nothing that the server's folder holds", { tags: ["update.signed"] }, async (t) => {
  const p = await place(t), data = folder(t), at = path.join(data, "update"), found = (await look(than, p))!
  fs.mkdirSync(at)
  const file = await get(found, at, p), into = () => folder(t), wanted = path.join(at, "wanted.json")
  ask(data, found, false)
  const it = take(data, into(), than, p.by)
  assert.deepEqual([it.version, it.now, fs.readFileSync(it.file, "utf8")], ["0.2.0", false, "Fenir 0.2.0"])
  assert.throws(() => take(data, into(), { ...than, version: "0.2.0" }, p.by), /newer/)
  assert.throws(() => take(data, into(), than, [generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).toString("base64")]), /isn't signed/)
  for (const body of ["Fenir 0.2.1", "Fenir 0.2.0 and more"]) { fs.writeFileSync(file, body); assert.throws(() => take(data, into(), than, p.by), /isn't the file/) }
  if (process.platform === "win32") return // a link needs an administrator there
  const other = path.join(folder(t), "other")
  fs.writeFileSync(other, "Fenir 0.2.0")
  fs.rmSync(file); fs.symlinkSync(other, file)
  assert.throws(() => take(data, into(), than, p.by), /Not a file/)
  fs.renameSync(wanted, other); fs.symlinkSync(other, wanted)
  assert.throws(() => take(data, into(), than, p.by), /Not a file/)
})

test("a release is signed where no package is installed", (t) => {
  const root = path.join(import.meta.dirname, "..", "..", ".."), to = folder(t)
  for (const x of ["scripts/release", "packages/server/src/newer", "packages/protocol/src"]) fs.cpSync(path.join(root, x), path.join(to, x), { recursive: true })
  fs.writeFileSync(path.join(to, "package.json"), '{"type":"module"}')
  assert.match(spawnSync(process.execPath, [path.join(to, "scripts", "release", "sign.ts")], { encoding: "utf8" }).stderr, /Usage: FENIR_RELEASE_KEY/)
})
