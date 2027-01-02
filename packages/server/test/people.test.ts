import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import net, { type AddressInfo } from "node:net"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { describe, test, type TestContext } from "node:test"
import { folder, kill, memoryMb, until } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import { openPeople } from "../src/people.ts"
import { serve } from "../src/routes.ts"
import { openServer } from "../src/storage.ts"

const main = path.join(import.meta.dirname, "..", "src", "main.ts")
const password = (who: string) => `${who}'s own password`
const day = 24 * 3600_000

function setup(t: TestContext, dir = folder(t)) {
  const server = openServer(dir), clock = { now: Date.now() }
  const people = openPeople(server, () => clock.now)
  const ended: string[] = []
  people.onEnd((s) => ended.push(s.id))
  t.after(() => { try { server.close() } catch { /* closed by the test */ } })
  return {
    dir, server, clock, people, ended,
    ana: () => people.setUp(people.setUpCode()!, "Ana", password("Ana"), "Ana's PC"),
    async join(owner: string, name: string) { return people.join(people.invite(owner, name, "member").code, password(name), `${name}'s phone`) },
  }
}

/** The same over HTTP. */
async function house(t: TestContext) {
  const s = setup(t), web = serve(s.server, { people: s.people })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  t.after(() => { web.closeAllConnections(); web.close() })
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  return {
    ...s, base,
    async call(method: string, at: string, o: { secret?: string; body?: unknown; headers?: Record<string, string> } = {}) {
      const res = await fetch(base + at, {
        method, headers: { connection: "close", ...(o.secret ? { authorization: `Bearer ${o.secret}` } : {}), ...o.headers }, ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
      })
      return { status: res.status, body: await res.json() as any, cookie: res.headers.get("set-cookie"), retry: res.headers.get("retry-after") }
    },
  }
}

describe("getting in", { tags: ["account.sign-in"] }, () => {
  test("the set-up code makes one owner", async (t) => {
    const { server, people, ana } = setup(t)
    const before = people.setUpCode()!
    const restarted = openPeople(server)
    for (const code of ["", "WRONG", before]) await assert.rejects(restarted.setUp(code, "Eve", password("Eve"), "x"), /code/, code)
    const code = people.setUpCode()!
    // Two at once: the second finds it used, although both had the right code.
    const [first, second] = await Promise.allSettled([ana(), people.setUp(` ${code.toLowerCase()} `, "Eve", password("Eve"), "x")])
    assert.deepEqual([first.status, second.status].sort(), ["fulfilled", "rejected"])
    await assert.rejects(people.setUp(code, "Eve", password("Eve"), "x"), /code/)
    assert.equal(people.setUpCode(), undefined)
    assert.equal(openPeople(server).setUpCode(), undefined)
    assert.deepEqual(server.db.prepare("SELECT role FROM people").all().map((r) => r.role), ["owner"])
  })

  test("a person signs in with their name and password, however the name is typed", async (t) => {
    const { people, ana } = setup(t)
    const first = await ana()
    const { session, secret } = await people.signIn("  aNA ", password("Ana"), "Ana's phone")
    assert.equal(session.person, first.session.person)
    assert.deepEqual(people.check(secret), session)
    assert.equal(people.check(`${secret}x`), undefined)
    const wrong = await people.signIn("Ana", password("Ben"), "x").catch((e) => e.message)
    assert.equal(await people.signIn("Nobody", password("Ana"), "x").catch((e) => e.message), wrong)
    assert.equal(await people.signIn("Ana", "x".repeat(5000), "x").catch((e) => e.message), wrong)
  })

  test("a password is long enough, and a name isn't taken twice", async (t) => {
    const { people, ana } = setup(t)
    const code = people.setUpCode()!
    for (const bad of ["123456789", "x".repeat(1001)]) await assert.rejects(people.setUp(code, "Ana", bad, "x"), /10 characters/)
    for (const bad of ["", "   ", "x".repeat(101), "a\nb"]) await assert.rejects(people.setUp(code, bad, password("Ana"), "x"), /name/)
    const { session } = await ana()
    assert.throws(() => people.invite(session.person, " ANA", "member"), /already/)
    const invited = people.invite(session.person, "Ben", "guest")
    assert.throws(() => people.invite(session.person, "ben", "guest"), /already/)
    people.withdraw(session.person, invited.id)
    people.invite(session.person, "ben", "guest")
  })

  test("an invite works once, and none that doesn't work says why", async (t) => {
    const { people, ana, clock } = setup(t)
    const owner = (await ana()).session.person
    const used = people.invite(owner, "Ben", "member"), withdrawn = people.invite(owner, "Cal", "guest")
    assert.deepEqual(people.invites(owner).map((i) => ({ ...i })), [{ id: used.id, name: "Ben", role: "member", expires: used.expires }, { id: withdrawn.id, name: "Cal", role: "guest", expires: withdrawn.expires }])
    assert.equal(used.expires, clock.now + 7 * day)
    const [first, second] = await Promise.allSettled([people.join(used.code, password("Ben"), "x"), people.join(used.code, password("Eve"), "x")])
    assert.deepEqual([first.status, second.status].sort(), ["fulfilled", "rejected"])
    people.withdraw(owner, withdrawn.id)
    const expired = people.invite(owner, "Dan", "member")
    clock.now += 7 * day
    assert.deepEqual(people.invites(owner), [])
    const said = new Set<string>()
    for (const code of [used.code, withdrawn.code, expired.code, "made-up", ""]) said.add(await people.join(code, password("Eve"), "x").then(() => "joined", (e) => e.message))
    assert.equal(said.size, 1)
    assert.ok(!said.has("joined"))
    assert.deepEqual(people.all().map((p) => [p.name, p.role]), [["Ana", "owner"], ["Ben", "member"]])
  })

  test("a code can be looked at without using it", async (t) => {
    const { people, ana, join, clock } = setup(t), owner = (await ana()).session.person, ben = (await join(owner, "Ben")).session.person
    const invite = people.invite(owner, "Theo", "guest"), withdrawn = people.invite(owner, "Cal", "guest"), older = people.reset(ben), reset = people.reset(ben)
    people.withdraw(owner, withdrawn.id)
    for (let i = 0; i < 2; i++) assert.deepEqual([people.look(invite.code), people.look(reset)], [{ kind: "invite", name: "Theo", by: "Ana" }, { kind: "reset", name: "Ben" }])
    assert.equal(people.all().length, 2, "nobody was made")
    await people.join(invite.code, password("Theo"), "x")
    clock.now += 3600_000 // the reset's
    const said = new Set([invite.code, withdrawn.code, older, reset, "made-up", ""].map((code) => { try { return people.look(code) } catch (e) { return (e as Error).message } }))
    said.add(await people.join("made-up", password("Eve"), "x").then(() => "joined", (e) => e.message))
    assert.deepEqual([...said], ["This link was used, withdrawn or has expired. Ask for a new one."])
  })

  test("a code for a forgotten password can be typed by hand", async (t) => {
    const { people, ana } = setup(t), { session } = await ana(), code = people.reset(session.person)
    assert.match(code, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/)
    for (const typed of [code.toLowerCase(), ` ${code.replaceAll("-", " ")} `, code.replaceAll("-", "")]) assert.equal(people.look(typed).name, "Ana", typed)
    assert.equal((await people.join(code.toLowerCase().replaceAll("-", ""), "another password", "x")).session.person, session.person)
  })

  test("only the owner invites", async (t) => {
    const { people, ana, join } = setup(t)
    const owner = (await ana()).session.person, ben = (await join(owner, "Ben")).session.person
    const invite = people.invite(owner, "Cal", "guest")
    for (const f of [() => people.invites(ben), () => people.invite(ben, "Eve", "member"), () => people.withdraw(ben, invite.id)]) assert.throws(f, /owner/)
    assert.equal(people.invites(owner).length, 1)
  })

  test("a reset sets a new password for the same person, once", async (t) => {
    const { people, server, ana, join, clock, ended } = setup(t)
    const owner = await ana(), ben = await join(owner.session.person, "Ben"), space = server.personalSpace(ben.session.person)
    const older = people.reset(ben.session.person), code = people.reset(ben.session.person)
    assert.ok(people.check(ben.secret), "the code alone changes nothing")
    await assert.rejects(people.join(older, "another password", "x"))
    const back = await people.join(code, "another password", "Ben's PC")
    assert.equal(back.session.person, ben.session.person)
    assert.equal(server.personalSpace(back.session.person), space)
    assert.equal(people.all().length, 2)
    assert.deepEqual([people.check(ben.secret), ended], [undefined, [ben.session.id]])
    assert.ok(people.check(owner.secret))
    await assert.rejects(people.signIn("Ben", password("Ben"), "x"))
    await people.signIn("Ben", "another password", "x")
    await assert.rejects(people.join(code, "a third password", "x"))
    const late = people.reset(ben.session.person)
    clock.now += 3600_000
    await assert.rejects(people.join(late, "a third password", "x"))
  })

  test("after 5 wrong passwords there is a wait, for a name that doesn't exist too", async (t) => {
    const { people, ana, clock } = setup(t)
    await ana()
    const answers = async (name: string) => {
      const said: string[] = []
      for (let i = 0; i < 6; i++) said.push(await people.signIn(name, "not the password", "x").then(() => "in", (e) => e.message))
      return said
    }
    const [real, none] = [await answers("Ana"), await answers("Nobody")]
    assert.deepEqual(real, none)
    assert.match(real[5]!, /1 second/)
    await assert.rejects(people.signIn("ana ", password("Ana"), "x"), /1 second/, "the right one waits as well")
    for (const wait of [1, 2, 4, 8, 16, 32, 60, 60]) {
      await assert.rejects(people.signIn("Ana", "x", "x"), (e: any) => e.seconds === wait)
      clock.now += wait * 1000
      await assert.rejects(people.signIn("Ana", "not the password", "x"), (e: any) => e.seconds === undefined)
    }
    clock.now += 60_000
    await people.signIn("Ana", password("Ana"), "x")
    await assert.rejects(people.signIn("Ana", "not the password", "x"), (e: any) => e.seconds === undefined, "a sign-in forgives the earlier ones")
  })
})

describe("devices", { tags: ["account.end-session"] }, () => {
  test("ending one session refuses its next request, and the other three carry on", async (t) => {
    const { people, ana, join, call } = await house(t)
    const a1 = await ana(), b1 = await join(a1.session.person, "Ben")
    const a2 = await people.signIn("Ana", password("Ana"), "Ana's phone"), b2 = await people.signIn("Ben", password("Ben"), "Ben's PC")
    const { devices } = (await call("GET", "/v1/devices", { secret: a1.secret })).body
    assert.deepEqual(devices.map((d: any) => [d.id, d.device]), [[a1.session.id, "Ana's PC"], [a2.session.id, "Ana's phone"]])
    assert.equal((await call("DELETE", `/v1/devices/${b1.session.id}`, { secret: a1.secret })).status, 404)
    assert.equal((await call("DELETE", `/v1/devices/${a2.session.id}`, { secret: a1.secret })).status, 200)
    const now = async () => Promise.all([a1, a2, b1, b2].map(async (s) => (await call("GET", "/v1/me", { secret: s.secret })).status))
    assert.deepEqual(await now(), [200, 401, 200, 200])
    assert.equal((await call("DELETE", "/v1/sign-in", { secret: b2.secret })).status, 200)
    assert.deepEqual(await now(), [200, 401, 200, 401])
  })

  test("a changed password ends the person's other sessions and nobody else's", async (t) => {
    const { people, ana, join, call, ended } = await house(t)
    const a1 = await ana(), b1 = await join(a1.session.person, "Ben"), a2 = await people.signIn("Ana", password("Ana"), "x")
    const code = people.reset(a1.session.person)
    const change = (now: string, next: string) => call("PUT", "/v1/me/password", { secret: a1.secret, body: { now, next } })
    assert.equal((await change("not the password", "a new password")).status, 403)
    assert.equal((await change(password("Ana"), "short")).status, 400)
    assert.deepEqual(ended, [])
    assert.equal((await change(password("Ana"), "a new password")).status, 200)
    assert.deepEqual([a1, a2, b1].map((s) => people.check(s.secret) !== undefined), [true, false, true])
    assert.deepEqual(ended, [a2.session.id])
    await assert.rejects(people.signIn("Ana", password("Ana"), "x"))
    await people.signIn("Ana", "a new password", "x")
    await assert.rejects(people.join(code, "a third password", "x"), "a code from before is void")
  })

  test("a session ends after 90 days without use, and its use is noted at most once an hour", async (t) => {
    const { people, ana, clock, ended } = setup(t)
    const { session, secret } = await ana(), start = clock.now
    const seen = () => people.sessions(session.person)[0]!.seen
    clock.now += 3600_000 - 1
    people.check(secret)
    assert.equal(seen(), start)
    clock.now += 1
    people.check(secret)
    assert.equal(seen(), clock.now)
    clock.now += 90 * day - 1
    assert.ok(people.check(secret))
    clock.now += 90 * day
    assert.equal(people.check(secret), undefined)
    assert.deepEqual([ended, people.sessions(session.person)], [[session.id], []])
  })
})

test("the routes for setting up, joining and signing in", { tags: ["account.sign-in"] }, async (t) => {
  const { people, call } = await house(t)
  assert.equal((await call("GET", "/v1/house")).body.setUp, false)
  const who = { name: "Ana", password: password("Ana"), device: "PC", keep: "secret" }
  assert.equal((await call("POST", "/v1/set-up", { body: { ...who, code: "WRONG" } })).status, 403)
  assert.equal((await call("POST", "/v1/set-up", { body: { ...who, code: people.setUpCode(), keep: "both" } })).status, 400)
  const { secret } = (await call("POST", "/v1/set-up", { body: { ...who, code: people.setUpCode() } })).body
  assert.equal((await call("GET", "/v1/house")).body.setUp, true)
  const me = (await call("GET", "/v1/me", { secret })).body
  assert.deepEqual([me.name, me.role, typeof me.person, typeof me.space, typeof me.session], ["Ana", "owner", "string", "string", "string"])

  assert.equal((await call("POST", "/v1/invites", { secret, body: { name: "Ben", role: "owner" } })).status, 400)
  const invite = (await call("POST", "/v1/invites", { secret, body: { name: "Ben", role: "guest" } })).body
  assert.deepEqual((await call("GET", "/v1/invites", { secret })).body, { invites: [{ id: invite.id, name: "Ben", role: "guest", expires: invite.expires }] })
  const ben = (await call("POST", "/v1/join", { body: { code: invite.code, password: password("Ben"), device: "Phone", keep: "secret" } })).body
  assert.deepEqual((await call("GET", "/v1/people", { secret: ben.secret })).body.people.map((p: any) => [p.name, p.role]), [["Ana", "owner"], ["Ben", "guest"]])
  assert.equal((await call("DELETE", `/v1/invites/${invite.id}`, { secret })).status, 404)

  const wrong = { name: "Ana", password: "not the password", device: "x", keep: "secret" }
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/v1/sign-in", { body: wrong })).status, 403)
  const late = await call("POST", "/v1/sign-in", { body: wrong })
  assert.deepEqual([late.status, late.retry], [429, "1"])
  // Nobody can fill the memory before they have signed in.
  assert.equal((await call("POST", "/v1/sign-in", { body: { ...wrong, device: "x".repeat(2 << 20) } })).status, 400)
})

test("what is too large is read to its end and then refused, so the answer isn't lost", { tags: ["account.sign-in"] }, async (t) => {
  const { base } = await house(t), part = Buffer.alloc(2 << 20, "x"), whole = 10
  for (const last of ["Connection: close\r\n", ""]) {
    const socket = net.connect(Number(new URL(base).port), "127.0.0.1")
    let got = "", broke: Error | undefined
    socket.on("data", (d) => { got += d }).on("error", (e) => { broke = e })
    socket.write(`POST /v1/sign-in HTTP/1.1\r\nHost: x\r\n${last}Content-Length: ${whole * part.length}\r\n\r\n`)
    for (let i = 0; i < whole; i++) {
      socket.write(part)
      await new Promise((r) => setTimeout(r, 20)) // long enough for an answer that comes too early
    }
    await until("the answer", () => broke || got.includes("too large"))
    assert.equal(broke, undefined)
    assert.match(got, /^HTTP\/1.1 400 /)
    if (!last) {
      got = ""
      socket.write("GET /v1/house HTTP/1.1\r\nHost: x\r\n\r\n")
      await until("the next answer", () => got.includes("setUp"))
    }
    socket.destroy()
  }
})

test("a wait after wrong passwords starts when the last one was found wrong", { tags: ["account.sign-in"] }, async (t) => {
  const { people, ana, clock } = setup(t)
  await ana()
  for (let i = 0; i < 4; i++) await assert.rejects(people.signIn("Ana", "not the password", "x"))
  const last = people.signIn("Ana", "not the password", "x")
  clock.now += 5000 // it takes that long to work out
  await assert.rejects(last, { name: "Error", message: /wrong/ })
  await assert.rejects(people.signIn("Ana", password("Ana"), "x"), { seconds: 1 })
})

test("a new password and the end of the other sessions are saved together or not at all", { tags: ["account.sign-in"] }, async (t) => {
  const { people, server, ana, ended } = setup(t), { session, secret } = await ana(), other = await people.signIn("Ana", password("Ana"), "Phone")
  server.db.exec("CREATE TRIGGER broken BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'broken'); END")
  await assert.rejects(people.changePassword(session, password("Ana"), password("Eve")), /broken/)
  await assert.rejects(people.join(people.reset(session.person), password("Eve"), "x"), /broken/)
  server.db.exec("DROP TRIGGER broken")
  assert.deepEqual(ended, [])
  for (const s of [secret, other.secret]) assert.ok(people.check(s))
  await assert.rejects(people.signIn("Ana", password("Eve"), "x"))
  await people.signIn("Ana", password("Ana"), "x")
})

test("a reset code that was replaced while it was used changes nothing", { tags: ["account.sign-in"] }, async (t) => {
  const { people, ana } = setup(t), { session } = await ana(), old = people.join(people.reset(session.person), password("Eve"), "x")
  const code = people.reset(session.person)
  await assert.rejects(old, /used, withdrawn or has expired/)
  assert.equal((await people.join(code, password("Cal"), "x")).session.person, session.person)
})

test("a form on another site can't change anything with the cookie, and the app can", { tags: ["account.sign-in"] }, async (t) => {
  const { ana, call, base, people } = await house(t)
  await ana()
  const body = { name: "Ana", password: password("Ana"), device: "Browser", keep: "cookie" }, own = { "sec-fetch-site": "same-origin" }
  const signIn = await call("POST", "/v1/sign-in", { body, headers: own })
  assert.equal(signIn.body.secret, undefined)
  const [, secret] = /^fenir=([\w-]{43}); HttpOnly; SameSite=Strict; Path=\/; Max-Age=7776000$/.exec(signIn.cookie!)!
  assert.match((await call("POST", "/v1/sign-in", { body, headers: { ...own, "x-forwarded-proto": "https" } })).cookie!, /; Secure$/)

  const cookie = `other=1; fenir=${secret}`, device = people.sessions(people.check(secret!)!.person)[0]!.id, at = `/v1/devices/${device}`
  const elsewhere: Record<string, string>[] = [{}, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }, { origin: "http://evil.example" }, { origin: "null" }, { origin: "http://127.0.0.1:1" }]
  for (const headers of elsewhere) {
    assert.equal((await call("DELETE", at, { headers: { cookie, ...headers } })).status, 403, JSON.stringify(headers))
    // Nor sign this browser in as someone else.
    const other = await call("POST", "/v1/sign-in", { body, headers })
    assert.deepEqual([other.status, other.cookie], [403, null])
  }
  assert.equal((await call("DELETE", at, { headers: { cookie, ...own } })).status, 200)
  // A browser on plain HTTP names only where it comes from.
  assert.equal((await call("POST", "/v1/invites", { headers: { cookie, origin: base }, body: { name: "Ben", role: "member" } })).status, 200)
  // Reading needs nothing more, and opening the app makes the cookie last again.
  assert.match((await call("GET", "/v1/me", { headers: { cookie } })).cookie!, new RegExp(`^fenir=${secret};.*Max-Age=7776000`))
  const out = await call("DELETE", "/v1/sign-in", { headers: { cookie, ...own } })
  assert.match(out.cookie!, /^fenir=;.*Max-Age=0/)
  assert.equal((await call("GET", "/v1/me", { headers: { cookie } })).status, 401)
})

test("no password, secret or code is in a log, an error or a database", async (t) => {
  const said: string[] = []
  for (const kind of ["log", "error", "warn", "info"] as const) t.mock.method(console, kind, (...x: unknown[]) => { said.push(x.join(" ")) })
  const { dir, server, people, call } = await house(t)
  const code = people.setUpCode()!, keep = "secret", device = "x"
  const post = async (at: string, body: object, secret?: string) => { const r = await call("POST", at, { body, ...(secret ? { secret } : {}) }); if (r.status !== 200) said.push(JSON.stringify(r)); return r.body }
  const ana = await post("/v1/set-up", { code, name: "Ana", password: password("Ana"), device, keep })
  const invite = await post("/v1/invites", { name: "Ben", role: "member" }, ana.secret), open = await post("/v1/invites", { name: "Cal", role: "guest" }, ana.secret)
  const ben = await post("/v1/join", { code: invite.code, password: password("Ben"), device, keep })
  const reset = people.reset(people.check(ben.secret)!.person)
  await post("/v1/join", { code: invite.code, password: password("Eve"), device, keep })
  await post("/v1/set-up", { code, name: "Eve", password: password("Eve"), device, keep })
  await post("/v1/sign-in", { name: "Ana", password: password("Eve"), device, keep })
  await call("PUT", "/v1/me/password", { secret: ana.secret, body: { now: password("Eve"), next: password("Cal") } }).then((r) => said.push(JSON.stringify(r)))
  assert.ok(said.length >= 4)
  server.close()
  const saved = fs.readdirSync(dir).filter((f) => f.startsWith("server.db")).map((f) => fs.readFileSync(path.join(dir, f), "latin1")).join()
  assert.ok(saved.includes("scrypt") && saved.includes("Cal"))
  for (const s of [code, ana.secret, ben.secret, invite.code, open.code, reset, ...["Ana", "Ben", "Eve", "Cal"].map(password)]) {
    assert.ok(!saved.includes(s))
    assert.ok(!said.some((line) => line.includes(s)))
  }
})

/** The server as its own process. */
async function started(t: TestContext, dir: string) {
  const p = spawn(process.execPath, [main, "serve", "--dir", dir, "--port", "0", "--no-downloads"], { stdio: ["ignore", "pipe", "inherit"] })
  t.after(async () => { if (p.exitCode === null && p.signalCode === null) await kill(p) })
  let out = ""
  p.stdout.on("data", (d) => { out += d })
  await until("the server", () => /Listening/.test(out))
  const base = /http:\S+/.exec(out)![0]
  return { pid: p.pid!, code: /code: (\S+)/.exec(out)?.[1], post: (at: string, body: object, secret?: string) => fetch(base + at, { method: "POST", headers: { connection: "close", ...(secret ? { authorization: `Bearer ${secret}` } : {}) }, body: JSON.stringify({ device: "x", keep: "secret", ...body }) }) }
}

test("50 wrong passwords at once for one person don't keep another out or fill the memory", { tags: ["account.sign-in"] }, async (t) => {
  const s = await started(t, folder(t))
  const { secret } = await (await s.post("/v1/set-up", { code: s.code, name: "Ana", password: password("Ana") })).json() as any
  const { code } = await (await s.post("/v1/invites", { name: "Ben", role: "member" }, secret)).json() as any
  assert.equal((await s.post("/v1/join", { code, password: password("Ben") })).status, 200)
  let most = 0, over = false
  t.after(() => { over = true })
  const watching = (async () => { while (!over) { try { most = Math.max(most, memoryMb(s.pid)) } catch { /* it just ended, and the test says why */ } await new Promise((r) => setTimeout(r, 50)) } })()
  const wrong = Promise.all(Array.from({ length: 50 }, async () => (await s.post("/v1/sign-in", { name: "Ana", password: "not the password" })).status))
  const start = Date.now()
  assert.equal((await s.post("/v1/sign-in", { name: "Ben", password: password("Ben") })).status, 200)
  const took = Date.now() - start
  const statuses = await wrong
  over = true
  await watching
  assert.ok(took < 5000, `Ben waited ${took} ms`)
  assert.ok(most < 512, `${most} MB`)
  assert.deepEqual(statuses.sort(), [...Array(5).fill(403), ...Array(45).fill(429)])
})

test("people and computers of a stage 1 folder come along", { tags: ["account.sign-in"] }, async (t) => {
  const dir = folder(t), db = new DatabaseSync(path.join(dir, "server.db"))
  db.exec(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "stage-1-server.sql"), "utf8"))
  db.exec(`INSERT INTO spaces VALUES ('s-ana', 'personal', 'eric'), ('s-ben', 'personal', 'Ben'), ('s-ben2', 'personal', 'ben');
    INSERT INTO people VALUES ('p-ana', 'eric', 'owner', 's-ana'), ('p-ben', 'Ben', 'member', 's-ben'), ('p-ben2', ' ben ', 'guest', 's-ben2');
    INSERT INTO members VALUES ('s-ana', 'p-ana'), ('s-ben', 'p-ben'), ('s-ben2', 'p-ben2');
    INSERT INTO keys VALUES ('f', 'p-ana');`)
  db.close()
  const { server, people } = setup(t, dir)
  const pairing = openPairing(server), { runner, secret } = pairing.pair(pairing.newCode("p-ben"), "mac", "darwin")
  await assert.rejects(people.signIn("eric", password("Ana"), "x"))
  await assert.rejects(people.setUp(people.setUpCode()!, "Ben", password("Ana"), "x"), /already/)
  assert.equal((await people.setUp(people.setUpCode()!, "Ana", password("Ana"), "x")).session.person, "p-ana")

  const reset = (...who: string[]) => execFileSync(process.execPath, [main, "reset-password", ...who, "--dir", dir], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  const listed = reset("Ben")
  assert.ok(listed.includes("p-ben ") && listed.includes("p-ben2 ") && !listed.includes("#"))
  // Where browsers get in only over HTTPS, it gives no address that wouldn't open, but still the code.
  server.changeSetting("away", JSON.stringify({ way: "address", address: "https://fenir.example", onlyHttps: true }))
  const closed = reset("p-ben2")
  assert.match(closed, /https:\/\/fenir\.example\/join#\S+/)
  assert.doesNotMatch(closed, /http:\/\/(?!127\.)/)
  server.changeSetting("away", JSON.stringify({ onlyHttps: true }))
  assert.match(reset("p-ben2"), /opens only over HTTPS[^]*#\S+/)
  server.changeSetting("away", "{}")
  const code = /\/join#(\S+)/.exec(reset("p-ben"))![1]!
  assert.equal((await people.join(code, password("Ben"), "x")).session.person, "p-ben")
  assert.equal((await people.signIn("Ben", password("Ben"), "x")).session.person, "p-ben")
  assert.throws(() => reset("Nobody"), /called Nobody/)
  for (const none of ["", " ", "\n"]) assert.throws(() => reset(none), /Say whose/)
  // Without a name it says who there is. Nobody can be asked here.
  assert.throws(() => reset(), (e: Error & { stdout: string }) => /1 Ana, owner/.test(e.stdout) && !e.stdout.includes("#"))
  // With the same name and the same password it can't tell whose chats to open.
  await people.join(people.reset("p-ben2"), password("Ben"), "x")
  await assert.rejects(people.signIn("Ben", password("Ben"), "x"))

  assert.deepEqual(people.all().map((p) => [p.id, p.name]), [["p-ana", "Ana"], ["p-ben", "Ben"], ["p-ben2", " ben "]])
  assert.equal(server.personalSpace("p-ana"), "s-ana")
  assert.equal(pairing.checkSecret(secret), runner)
  assert.deepEqual(server.runnerSpaces(runner), ["s-ben"])
})

test("a flood of names waits its turn, up to a point", async (t) => {
  const { people, ana } = setup(t)
  await ana()
  const said = await Promise.all(Array.from({ length: 30 }, (_, i) => people.signIn(`n${i}`, "not the password", "x").catch((e) => (e.seconds ? "later" : "wrong"))))
  assert.deepEqual([said.filter((s) => s === "wrong").length, said.filter((s) => s === "later").length], [22, 8])
})
