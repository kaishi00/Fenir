// Asking a runner for something at once, with the real routes and the runner's own end of it.
import assert from "node:assert/strict"
import { once } from "node:events"
import net, { type AddressInfo } from "node:net"
import { test, type TestContext } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { CantDo, openAsks, type Doing } from "../../runner/src/asks.ts"
import { folder, until } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import { serve } from "../src/routes.ts"
import { openRunnerAsks, OutcomeUnknown } from "../src/runner-asks.ts"
import { Refused } from "../src/commands.ts"
import { NotFound, openServer } from "../src/storage.ts"

/** Ana with a computer that can do `do`, and Ben. A line between the two that can be cut. */
async function home(t: TestContext, doing: Doing, o: { aliveMs?: number } = {}) {
  const server = openServer(folder(t)), runnerAsks = openRunnerAsks(server, o), web = serve(server, { runnerAsks })
  web.listen(0, "127.0.0.1")
  await once(web, "listening")
  const line = new Set<net.Socket>(), port = (web.address() as AddressInfo).port, state = { cut: false, silent: false }
  const proxy = net.createServer((a) => {
    if (state.cut) return a.destroy()
    const b = net.connect(port, "127.0.0.1")
    for (const [x, y] of [[a, b], [b, a]] as const) { line.add(x); x.on("error", () => {}); x.on("close", () => { line.delete(x); y.destroy() }) }
    a.pipe(b)
    b.on("data", (d) => { if (!state.silent) a.write(d) })
  }).listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const pairing = openPairing(server), ana = server.addPerson("Ana", "owner"), ben = server.addPerson("Ben", "member")
  const { runner, secret } = pairing.pair(pairing.newCode(ana), "mac", "darwin"), space = server.personalSpace(ana), a = server.access(ana, space)
  const seen = () => server.db.prepare("UPDATE runners SET seen = ? WHERE id = ?").run(Date.now(), runner) // as its sync does
  seen()
  const end = openAsks({ address: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, secret, can: { do: doing }, ...o })
  t.after(async () => {
    await end.close()
    proxy.close()
    const closed = once(web, "close")
    web.close(); web.closeAllConnections()
    await closed
    server.close()
  })
  await until("the connection", () => runnerAsks.connected(runner))
  return {
    server, runnerAsks, runner, secret, ana, ben, space, a, end, pairing, port,
    ask: (what: unknown, how?: Parameters<typeof runnerAsks.ask>[4]) => runnerAsks.ask(a, runner, "do", what, how),
    cut() { state.cut = true; for (const s of line) s.destroy() },
    mend() { state.cut = state.silent = false },
    /** Both ends stay open, and nothing of the server arrives anymore. */
    silence() { state.silent = true },
  }
}

test("it answers, several at once, and says what it can't do", async (t) => {
  const h = await home(t, async (space, what) => {
    if (what === "slow") await pause(300)
    if (what === "can't") throw new CantDo("There is no browser here")
    if (what === "breaks") throw new Error("secret detail")
    return { space, what }
  })
  const order: string[] = []
  await Promise.all(["slow", "é☕\n"].map(async (what) => { assert.deepEqual(await h.ask(what), { space: h.space, what }); order.push(what) }))
  assert.deepEqual(order, ["é☕\n", "slow"])
  await assert.rejects(h.ask("can't"), (e) => e instanceof Refused && e.message === "There is no browser here")
  await assert.rejects(h.ask("breaks"), OutcomeUnknown)
  await assert.rejects(h.runnerAsks.ask(h.a, h.runner, "constructor", 1), /can't do this/)
  await until("nothing left to do", () => !h.end.busy())
})

test("parts come in order, each once the last was taken", async (t) => {
  let made = 0
  const h = await home(t, async (_, __, { part }) => { for (let i = 0; i < 4; i++) { made++; await part({ i }) } return "end" }), got: unknown[] = []
  assert.equal(await h.ask(0, { part: async (p) => { await pause(30); got.push(p); assert.equal(made, got.length) } }), "end")
  assert.deepEqual(got, [{ i: 0 }, { i: 1 }, { i: 2 }, { i: 3 }])
})

test("whoever takes long over a part, such as a phone that stands still, still gets the next", async (t) => {
  const h = await home(t, async (_, __, { part }) => { for (let i = 0; i < 3; i++) await part({ i }); return "end" }), got: unknown[] = [], { timeout } = AbortSignal
  t.mock.method(AbortSignal, "timeout", (ms: number) => timeout.call(AbortSignal, ms === 30_000 ? 100 : ms))
  assert.equal(await h.ask(0, { part: async (p) => { got.push(p); if (got.length === 1) await pause(400) } }), "end")
  assert.equal(got.length, 3)
})

test("whoever stops taking parts ends only that, and nothing else over the same connection", async (t) => {
  const h = await home(t, async (_, what, { signal, part }) => { if (what === "act") { await pause(400); return "done" } while (!signal.aborted) await part(1) })
  const acting = h.ask("act"), stop = new AbortController()
  const watching = h.ask("watch", { signal: stop.signal, part: () => { if (stop.signal.aborted) throw new Error("Nobody watches") } })
  await pause(50)
  stop.abort()
  await watching.catch((e) => assert.ok(e instanceof OutcomeUnknown))
  assert.ok(h.runnerAsks.connected(h.runner))
  assert.equal(await acting, "done")
})

test("a result that is too long isn't passed on", async (t) => {
  const h = await home(t, async (_, n) => "x".repeat(n as number))
  assert.equal((await h.ask(1000) as string).length, 1000)
  await assert.rejects(h.ask(1 << 17), OutcomeUnknown)
  assert.equal((await h.ask(1 << 17, { most: 1 << 18 }) as string).length, 1 << 17)
})

test("what is given up on is told to stop, and says how far it came", async (t) => {
  const h = await home(t, (_, __, { signal }) => new Promise((r) => signal.addEventListener("abort", () => r("half")))), stop = new AbortController()
  const asked = h.ask(0, { signal: stop.signal })
  await until("the start", () => h.end.busy())
  stop.abort()
  assert.equal(await asked, "half")
  await assert.rejects(h.ask(0, { signal: stop.signal }), Refused)
})

test("a connection that ends leaves it unknown, ends the work, and is opened again", async (t) => {
  let begun = 0, stopped = 0
  const h = await home(t, async (_, what, { signal }) => { begun++; if (what === "quick") return "done"; await once(signal, "abort"); stopped++ })
  const asked = h.ask("long")
  await until("the start", () => begun === 1)
  h.cut()
  await assert.rejects(asked, OutcomeUnknown)
  await until("the end of the work", () => stopped === 1 && !h.end.busy())
  await assert.rejects(h.ask("quick"), /isn't connected/)
  h.mend()
  await until("another connection", () => h.runnerAsks.connected(h.runner))
  assert.equal(await h.ask("quick"), "done")
  assert.equal(begun, 2, "nothing was asked again")
})

test("only who the computer works for can ask it, and it answers only what it was asked", async (t) => {
  const h = await home(t, async (_, __, { signal }) => { await once(signal, "abort") }), ben = h.server.access(h.ben, h.server.personalSpace(h.ben))
  await assert.rejects(h.runnerAsks.ask(ben, h.runner, "do", 0), NotFound)
  // In a project it is Ana's to offer, and to take away while it works.
  const project = h.server.addProject("Garden", [h.ana, h.ben]), there = h.server.access(h.ben, project)
  await assert.rejects(h.runnerAsks.ask(there, h.runner, "do", 0), NotFound)
  // Another's computer can't answer in its place, whatever it guesses.
  const other = h.pairing.pair(h.pairing.newCode(h.ben), "pc", "linux"), asked = h.ask(0)
  await until("the start", () => h.end.busy())
  for (const n of [1, 2, 3, 4]) {
    const r = await fetch(`http://127.0.0.1:${h.port}/v1/runner/answers`, { method: "POST", headers: { authorization: `Bearer ${other.secret}` }, body: JSON.stringify({ asks: "guess", n, result: "forged" }) })
    assert.equal(r.status, 404)
  }
  h.cut()
  await assert.rejects(asked, OutcomeUnknown)
})

test("a computer that was removed, or isn't heard of anymore, is let go", async (t) => {
  const h = await home(t, async (_, __, { signal }) => { await once(signal, "abort") }, { aliveMs: 100 }), asked = h.ask(0)
  asked.catch(() => {})
  await pause(300)
  assert.ok(h.runnerAsks.connected(h.runner))
  h.server.db.prepare("UPDATE runners SET seen = 1 WHERE id = ?").run(h.runner)
  await assert.rejects(asked, OutcomeUnknown)
})

test("a computer that stood still for a while keeps its connection, since what came meanwhile is only not read yet", async (t) => {
  let ended = 0
  const h = await home(t, async (_, __, { signal }) => { await once(signal, "abort"); ended++ }, { aliveMs: 100 }), asked = h.ask(0)
  asked.catch(() => {})
  await until("the start", () => h.end.busy())
  const still = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  still(1500)
  await pause(600)
  still(500) // and again, just before the next look
  await pause(300)
  assert.deepEqual([ended, h.runnerAsks.connected(h.runner)], [0, true])
})

test("a connection over which nothing comes anymore is given up on, and another is made", async (t) => {
  let ended = 0
  const h = await home(t, async (_, what, { signal }) => { if (what === "again") return "here"; await once(signal, "abort"); ended++ }, { aliveMs: 100 }), asked = assert.rejects(h.ask("wait"), OutcomeUnknown)
  await until("the start", () => h.end.busy())
  h.silence()
  await until("the end of what ran", () => ended === 1)
  await asked
  h.mend()
  await until("a new connection", () => h.runnerAsks.connected(h.runner))
  assert.equal(await h.ask("again"), "here")
})
