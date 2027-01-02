// Fenir over Tailscale: that it goes on by itself, what the owner sees on the way, and what the jobs of an administrator do.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { does, ends, freePort, serving, type Doing, type Mark } from "../src/away/jobs.ts"
import { openTailscale } from "../src/away/tailscale.ts"
import { app } from "./app.ts"
import { computer } from "./tailscale.ts"

const address = "https://fenir.tail1.ts.net/"
async function home(t: TestContext, o: Parameters<typeof computer>[0] = {}) {
  const at = computer(o), s = await app(t, { tailscale: at.options }), ana = s.person("Ana", "owner"), ben = s.person("Ben", "member")
  at.web = Number(new URL(s.base).port)
  const look = () => s.ok(ana, "GET", "/v1/away/tailscale")
  return { at, s, ana, ben, look, on: () => s.ok(ana, "PUT", "/v1/away/tailscale"), away: () => s.ok(ana, "GET", "/v1/away"), step: (step: string | null) => until(`the step ${step}`, async () => (await look()).step === step) }
}

describe("over Tailscale", { tags: ["away.tailscale"] }, () => {
  test("it goes from nothing to an address, and the owner only says yes at Tailscale", async (t) => {
    const h = await home(t)
    assert.deepEqual(await h.look(), { can: true, on: false, address: null, step: null, link: null, trouble: null, problem: null })
    await h.on()
    await until("the sign-in", async () => (await h.look()).link === h.at.signIn)
    assert.deepEqual([(await h.away()).way, (await h.look()).step], [null, "sign-in"]) // not before it works
    h.at.signedIn()
    await until("the other yes", async () => (await h.look()).link === h.at.yes)
    assert.equal((await h.look()).step, "https")
    h.at.allowed()
    await until("the address", async () => (await h.look()).address === address)
    assert.deepEqual([(await h.away()).way, (await h.away()).address, (await h.look()).step], ["address", address, null])
    assert.deepEqual([...new Set(h.at.did)], ["install", "join", "pass-on"])
  })

  test("only the owner sees the link and can begin", async (t) => {
    const h = await home(t)
    await h.on()
    await h.step("sign-in")
    for (const how of ["GET", "PUT"]) assert.equal((await h.s.call(h.ben, how, "/v1/away/tailscale")).status, 409)
  })

  test("what doesn't work is said and tried again", async (t) => {
    const h = await home(t)
    h.at.fails.set("install", "no network")
    await h.on()
    await until("the trouble", async () => (await h.look()).trouble === "failed")
    assert.deepEqual([(await h.look()).step, (await h.look()).problem], ["install", "no network"])
    h.at.fails.clear()
    await h.step("sign-in")
    assert.deepEqual([(await h.look()).trouble, (await h.look()).problem], [null, null])
  })

  test("another way ends it, and the same address doesn't", async (t) => {
    const h = await home(t, { there: true })
    h.at.signedIn()
    h.at.allowed()
    await h.on()
    await until("the address", async () => (await h.look()).address === address)
    await h.s.ok(h.ana, "PUT", "/v1/away", { way: "address", address })
    assert.equal((await h.look()).on, true)
    await h.s.ok(h.ana, "PUT", "/v1/away", { way: "home" })
    assert.deepEqual([(await h.look()).on, (await h.away()).way, h.at.did.at(-1), h.at.on], [false, "home", "stop", false])
  })

  test("an install that was cut off before Tailscale ran is finished", async (t) => {
    const h = await home(t, { there: true })
    h.at.down = true
    await h.on()
    await h.step("sign-in")
    assert.equal(h.at.did[0], "install")
  })

  test("when ending it fails, that is tried again until Fenir isn't passed on any more, also after a start", async (t) => {
    const h = await home(t, { there: true })
    h.at.signedIn()
    h.at.allowed()
    await h.on()
    await until("the address", async () => (await h.look()).address === address)
    h.at.fails.set("stop", "no")
    await h.s.ok(h.ana, "PUT", "/v1/away", { way: "home" })
    await until("another try", () => h.at.did.filter((j) => j === "stop").length > 1)
    assert.deepEqual([(await h.look()).on, h.at.on], [false, true])
    await h.s.stop()
    h.at.down = true // until it passes on the port that this start has
    await h.s.start()
    h.at.web = Number(new URL(h.s.base).port)
    h.at.fails.clear()
    h.at.down = false
    await until("the end", () => !h.at.on)
    const tries = h.at.did.length
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(h.at.did.length, tries) // and then it is left alone
  })

  test("once it worked, a Tailscale that doesn't run counts as turned off, and runs again when the owner says so", async (t) => {
    const h = await home(t, { there: true })
    h.at.signedIn()
    h.at.allowed()
    await h.on()
    await until("the address", async () => (await h.look()).address === address)
    h.at.down = true
    await until("the trouble", async () => (await h.look()).trouble === "stopped")
    assert.ok(!h.at.did.includes("install"))
    await h.on()
    await until("it is back", async () => (await h.look()).trouble === null && (await h.look()).address === address)
  })

  test("once it worked, Tailscale isn't turned on again by itself when someone turns it off", async (t) => {
    const h = await home(t, { there: true })
    h.at.signedIn()
    h.at.allowed()
    await h.on()
    await until("the address", async () => (await h.look()).address === address)
    h.at.state = "Stopped"
    await h.s.stop()
    await h.s.start()
    h.at.web = Number(new URL(h.s.base).port)
    await until("the trouble", async () => (await h.look()).trouble === "stopped")
    assert.ok(!h.at.did.includes("join"))
    await h.on()
    await until("it is back", async () => (await h.look()).trouble === null && (await h.look()).address === address)
  })
})

test("leaving Tailscale for the home alone lets browsers in there again, and another HTTPS address keeps them out", { tags: ["away.tailscale", "home.https"] }, async (t) => {
  const h = await home(t, { there: true }), only = async () => (await h.away()).onlyHttps, over = { "x-forwarded-proto": "https" }
  h.at.signedIn()
  h.at.allowed()
  for (const [body, want] of [[{ way: "address", address: "https://fenir.example.com/" }, true], [{ way: "home" }, false]] as const) {
    await h.on()
    await until("the address", async () => (await h.look()).address === address)
    const res = await fetch(`${h.s.base}/v1/away/https`, { method: "PUT", headers: { authorization: `Bearer ${h.ana.secret}`, "content-type": "application/json", ...over }, body: JSON.stringify({ only: true }) })
    assert.equal(res.status, 200)
    await h.s.ok(h.ana, "PUT", "/v1/away", body)
    assert.deepEqual([await only(), (await h.away()).way, (await h.look()).on], [want, body.way, false])
  }
})

test("a link that isn't Tailscale's own is never handed on, and a slow job's word isn't lost", { tags: ["away.tailscale"] }, async (t) => {
  const h = await home(t, { there: true })
  h.at.link = "https://headscale.example.org/register/1"
  await h.on()
  await until("the trouble", async () => (await h.look()).trouble === "failed")
  assert.equal((await h.look()).link, null)
  h.at.link = ""
  h.at.signedIn()
  h.at.lateMs = 15 // longer than until the next look, as a real one
  await until("the other yes", async () => (await h.look()).link === h.at.yes)
  for (let i = 0; i < 20; i++) { assert.equal((await h.look()).link, h.at.yes); await new Promise((r) => setTimeout(r, 5)) }
})

test("a new address that couldn't be saved at first is given to Fenir again", { tags: ["away.tailscale"] }, async (t) => {
  const h = await home(t, { there: true }), used: string[] = []
  const way = openTailscale(h.s.server, () => 8420, { use: async (_, at) => { used.push(at); if (used.length === 2) throw new Error("not now") }, leave: async () => true, changed() {} }, h.at.options)
  h.at.signedIn()
  h.at.allowed()
  h.at.web = 8420
  t.after(() => way.close())
  way.start()
  await way.on(h.ana.person)
  await until("the address", () => way.state(h.ana.person).address === address)
  h.at.port = 8443
  await until("the new one", () => way.state(h.ana.person).address === `${address.slice(0, -1)}:8443/`)
  assert.deepEqual(used, [address, ...Array(2).fill(`${address.slice(0, -1)}:8443/`)])
})

test("after a crash while Tailscale's address changed, the one that Fenir still has is taken back", { tags: ["away.tailscale", "home.https"] }, async (t) => {
  const h = await home(t, { there: true })
  h.at.signedIn()
  h.at.allowed()
  await h.on()
  await until("the address", async () => (await h.look()).address === address)
  const res = await fetch(`${h.s.base}/v1/away/https`, { method: "PUT", headers: { authorization: `Bearer ${h.ana.secret}`, "content-type": "application/json", "x-forwarded-proto": "https" }, body: JSON.stringify({ only: true }) })
  assert.equal(res.status, 200)
  // As far as Tailscale's own record got, whatever that was.
  h.s.server.changeSetting("tailscale", JSON.stringify({ person: h.ana.person, address: null, done: false, leaving: false }))
  await h.s.ok(h.ana, "PUT", "/v1/away", { way: "home" })
  const a = await h.away()
  assert.deepEqual([a.way, a.address, a.onlyHttps], ["home", null, false])
})

test("choosing the address that Fenir already has leaves it as it is, also where a crash kept Tailscale's record behind", { tags: ["away.tailscale"] }, async (t) => {
  const h = await home(t, { there: true })
  h.at.signedIn()
  h.at.allowed()
  await h.on()
  await until("the address", async () => (await h.look()).address === address)
  h.s.server.changeSetting("tailscale", JSON.stringify({ person: h.ana.person, address: null, done: false, leaving: false }))
  await h.s.ok(h.ana, "PUT", "/v1/away", { way: "address", address })
  const a = await h.away(), { person, leaving } = JSON.parse(h.s.server.setting("tailscale", () => "{}"))
  assert.deepEqual([a.way, a.address, person, leaving], ["address", address, h.ana.person, false])
})

test("it is left the same way with a name that doesn't end as Tailscale's do today", { tags: ["away.tailscale", "home.https"] }, async (t) => {
  const h = await home(t, { there: true })
  h.at.name = "fenir.example.com"
  h.at.signedIn()
  h.at.allowed()
  await h.on()
  await until("the address", async () => (await h.look()).address === "https://fenir.example.com/")
  const res = await fetch(`${h.s.base}/v1/away/https`, { method: "PUT", headers: { authorization: `Bearer ${h.ana.secret}`, "content-type": "application/json", "x-forwarded-proto": "https" }, body: JSON.stringify({ only: true }) })
  assert.equal(res.status, 200)
  await h.s.ok(h.ana, "PUT", "/v1/away", { way: "home" })
  const a = await h.away()
  assert.deepEqual([a.way, a.address, a.onlyHttps], ["home", null, false])
})

test("turning it on again says nothing of the time before", { tags: ["away.tailscale"] }, async (t) => {
  const h = await home(t, { there: true })
  h.at.signedIn()
  h.at.allowed()
  await h.on()
  await until("the address", async () => (await h.look()).address === address)
  h.at.state = "Stopped"
  await until("the trouble", async () => (await h.look()).trouble === "stopped")
  h.at.options.jobs!.waits = () => true
  await h.on()
  assert.equal((await h.look()).trouble, null)
})

test("a crash while it is being left loses nothing: it still counts as on, and leaving again does all of it", { tags: ["away.tailscale"] }, async (t) => {
  const h = await home(t, { there: true })
  let crashes = true, left = 0
  const open = () => openTailscale(h.s.server, () => 8420, { use: async () => {}, leave: () => { left++; return crashes ? new Promise(() => {}) : Promise.resolve(true) }, changed() {} }, h.at.options)
  h.at.signedIn()
  h.at.allowed()
  h.at.web = 8420
  const before = open()
  before.start()
  await before.on(h.ana.person)
  await until("the address", () => before.state(h.ana.person).address === address)
  void before.off(h.ana.person)
  await until("it is leaving", () => left === 1)
  await before.close()
  crashes = false
  const after = open()
  t.after(() => after.close())
  after.start()
  assert.deepEqual([after.state(h.ana.person).on, after.state(h.ana.person).address], [true, address])
  await after.off(h.ana.person)
  assert.deepEqual([left, after.state(h.ana.person).on], [2, false])
  await until("it isn't passed on any more", () => !h.at.on)
})

describe("what an administrator's rights do for it", { tags: ["away.tailscale"] }, () => {
  /** What is passed on, by port, and every command. */
  function tailscale(o: { state?: string; on?: Record<number, string>; says?: string; ours?: boolean } = {}) {
    const on = o.on ?? {}, ran: string[][] = []
    let state = o.state ?? "NeedsLogin", link = ""
    const d: Doing = {
      port: 8420, ours: o.ours ?? false, install: async () => { ran.push(["install"]) },
      async tailscale(...args) {
        if (args[0] === "status") return JSON.stringify({ BackendState: state, AuthURL: link })
        if (args[0] === "serve" && args[1] === "status") return JSON.stringify({ TCP: Object.fromEntries(Object.keys(on).map((p) => [p, { HTTPS: true }])), Web: Object.fromEntries(Object.entries(on).map(([p, to]) => [`a.ts.net:${p}`, { Handlers: { "/": { Proxy: to } } }])) })
        ran.push(args)
        if (args[0] === "up") { if (state === "Stopped") state = "Running"; else { link = "https://login.tailscale.com/a/1"; throw new Error("timeout waiting for it") } }
        if (args[0] === "serve") {
          if (o.says) throw new Error(o.says)
          const port = Number(/--https=(\d+)/.exec(args.join(" "))![1])
          if (args.at(-1) === "off") delete on[port]; else on[port] = args.at(-1)!
        }
        return ""
      },
    }
    return { d, on, ran }
  }

  test("joining asks for nothing that reaches further than Fenir, and begins only once", async () => {
    const a = tailscale()
    await does("join", a.d)
    await does("join", a.d) // the link is there, and is still good
    assert.deepEqual(a.ran, [["up", "--accept-dns=false", "--accept-routes=false", "--timeout=10s"]])
  })
  test("one that was turned off keeps what its owner set there", async () => {
    const a = tailscale({ state: "Stopped" })
    await does("join", a.d)
    assert.deepEqual(a.ran, [["up"]])
  })
  test("what another program passes on stays, also when Fenir ends", async () => {
    const other = "http://127.0.0.1:3000", a = tailscale({ on: { 443: other } })
    await does("pass-on", a.d)
    await does("pass-on", a.d)
    assert.deepEqual(a.on, { 443: other, 8443: "http://127.0.0.1:8420" })
    await does("stop", a.d)
    assert.deepEqual(a.on, { 443: other })
  })
  test("removing Fenir ends it also when Tailscale doesn't run then, and isn't done before that", async () => {
    const a = tailscale(), did: string[] = []
    let down = true, tries = 0, fails = true, stays = true
    const d: Doing = { ...a.d, tailscale: (...args) => (down ? Promise.reject(new Error("It doesn't run.")) : a.d.tailscale(...args)) }, saved = { passes: true, off: false }, mark: Mark = { there: () => saved.passes, off: () => saved.off, wasOff() { saved.off = true }, gone() { saved.passes = false } }, daemon = { on: () => !down, start() { tries++; if (fails) throw new Error("not now"); did.push("start"); down = false }, stop() { if (stays) { tries++; throw new Error("not now") } did.push("stop"); down = true } }
    a.on[443] = "http://127.0.0.1:8420"
    const over = ends(d, mark, daemon, () => did.push("says so"), 1)
    await until("it was tried for long", () => tries > 50)
    assert.deepEqual([saved.passes, did], [true, ["says so"]])
    fails = false
    await until("it was started", () => !down)
    tries = 0
    await until("turning it off again was tried for long", () => tries > 5)
    assert.deepEqual([saved.passes, a.on], [true, {}])
    stays = false
    await over
    assert.deepEqual([saved.passes, did], [false, ["says so", "start", "stop"]])
    await ends(d, mark, daemon, () => did.push("says so"), 1) // nothing of Fenir's is there, so a Tailscale that is off stays so
    assert.equal(did.length, 3)
    // One that was cut off before Tailscale was off again: all else is done, and only what was saved still says it.
    Object.assign(saved, { passes: true, off: true })
    down = false
    await ends(d, mark, daemon, () => did.push("says so"), 1)
    assert.deepEqual([saved.passes, did], [false, ["says so", "start", "stop", "stop"]])
  })
  test("only a Tailscale that Fenir installed is told to keep itself up to date", async () => {
    for (const ours of [true, false]) {
      const a = tailscale({ ours })
      await does("pass-on", a.d)
      assert.equal(a.ran.some((r) => r[0] === "set"), ours)
    }
  })
  test("only a page of Tailscale's own is handed on as a link", async () => {
    assert.deepEqual(await does("pass-on", tailscale({ says: "Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   https://login.tailscale.com/f/serve?node=abc\n" }).d), { link: "https://login.tailscale.com/f/serve?node=abc" })
    await assert.rejects(does("pass-on", tailscale({ says: "visit https://login.tailscale.com.example.org/a" }).d), /visit/)
  })
  test("only what is Fenir's alone counts as Fenir's", () => {
    const web = (handlers: object) => ({ TCP: { 443: { HTTPS: true } }, Web: { "a.ts.net:443": { Handlers: handlers } } }), mine = { Proxy: "http://127.0.0.1:8420" }
    assert.deepEqual([web({ "/": mine }), web({ "/": mine, "/x": mine }), web({ "/x": mine }), web({ "/": { Path: "/srv" } }), {}].map((x) => serving(x, 8420).some((s) => s.ours)), [true, false, false, false, false])
    assert.ok(!serving({ ...web({ "/": mine }), AllowFunnel: { "a.ts.net:443": true } }, 8420)[0]!.ours) // open to everyone, which Fenir never asked for
    assert.equal(freePort([443, 8443, 10000].map((port) => ({ port, ours: false }))), 8444)
  })
})
