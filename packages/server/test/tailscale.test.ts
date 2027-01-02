// Fenir over Tailscale: that it goes on by itself, what the owner sees on the way, and what the jobs of an administrator do.
import assert from "node:assert/strict"
import { describe, test, type TestContext } from "node:test"
import { until } from "../../runner/test/helpers.ts"
import { does, freePort, serving, type Doing } from "../src/away/jobs.ts"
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

describe("what an administrator's rights do for it", { tags: ["away.tailscale"] }, () => {
  /** What is passed on, by port, and every command. */
  function tailscale(o: { state?: string; on?: Record<number, string>; says?: string } = {}) {
    const on = o.on ?? {}, ran: string[][] = []
    let state = o.state ?? "NeedsLogin", link = ""
    const d: Doing = {
      port: 8420, install: async () => { ran.push(["install"]) },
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
  test("only a page of Tailscale's own is handed on as a link", async () => {
    assert.deepEqual(await does("pass-on", tailscale({ says: "Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   https://login.tailscale.com/f/serve?node=abc\n" }).d), { link: "https://login.tailscale.com/f/serve?node=abc" })
    await assert.rejects(does("pass-on", tailscale({ says: "visit https://login.tailscale.com.example.org/a" }).d), /visit/)
  })
  test("only what is Fenir's alone counts as Fenir's", () => {
    const web = (handlers: object) => ({ TCP: { 443: { HTTPS: true } }, Web: { "a.ts.net:443": { Handlers: handlers } } }), mine = { Proxy: "http://127.0.0.1:8420" }
    assert.deepEqual([web({ "/": mine }), web({ "/": mine, "/x": mine }), web({ "/x": mine }), web({ "/": { Path: "/srv" } }), {}].map((x) => serving(x, 8420).some((s) => s.ours)), [true, false, false, false, false])
    assert.equal(freePort([443, 8443, 10000].map((port) => ({ port, ours: false }))), 8444)
  })
})
