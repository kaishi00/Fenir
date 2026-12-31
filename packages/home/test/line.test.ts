// The one line between Fenir and its virtual machine.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import http from "node:http"
import net, { type AddressInfo } from "node:net"
import { duplexPair } from "node:stream"
import { buffer, text } from "node:stream/consumers"
import { test, type TestContext } from "node:test"
import { leadsTo, lineOf, openDoors, openLine } from "../src/line.ts"

async function listening(t: TestContext, s: net.Server): Promise<number> {
  s.listen(0, "127.0.0.1")
  await once(s, "listening")
  t.after(() => s.close())
  return (s.address() as AddressInfo).port
}

test("many go through at once, each to its door, and none to another", async (t) => {
  const [inside, outside] = duplexPair(), big = randomBytes(3_000_000), seen: string[] = []
  const web = http.createServer((q, r) => { seen.push(q.url!); q.resume(); r.end(q.url === "/big" ? big : q.url) }), port = await listening(t, web)
  const doors = openDoors(outside, { web: leadsTo(() => ({ port, host: "127.0.0.1" })), who: (s) => { s.end("me") } }), line = openLine(inside)
  t.after(() => doors.close())
  const near = line.entry("web"), at = `http://127.0.0.1:${await listening(t, near)}`
  assert.equal(await text(line.through("who")), "me")
  await assert.rejects(text(line.through("elsewhere")), /no such door/)
  await assert.rejects(text(line.through("constructor")), /no such door/)
  // One that nobody reads doesn't hold up the others.
  const slow = await fetch(`${at}/big`)
  const all = await Promise.all(Array.from({ length: 200 }, async (_, i) => (await fetch(`${at}/${i}`)).text()))
  assert.deepEqual(all, all.map((_, i) => `/${i}`))
  assert.ok(Buffer.from(await slow.arrayBuffer()).equals(big))
  assert.equal(seen.length, 201)
  near.closeAllConnections()
})

test("a door that leads nowhere ends what came, and the line's end ends everything", async (t) => {
  const [inside, outside] = duplexPair(), quiet = net.createServer(() => {}), port = await listening(t, quiet)
  const doors = openDoors(outside, { closed: leadsTo(() => ({ port: 1, host: "127.0.0.1" })), quiet: leadsTo(() => ({ port, host: "127.0.0.1" })) }), line = openLine(inside)
  await buffer(line.through("closed")).catch(() => {}) // it ends, one way or the other
  const near = line.entry("quiet"), c = net.connect(await listening(t, near), "127.0.0.1")
  c.on("error", () => {})
  c.write("x")
  await once(quiet, "connection")
  doors.close()
  await Promise.all([once(c, "close"), line.ended, doors.ended])
  const late = net.connect((near.address() as AddressInfo).port, "127.0.0.1")
  late.on("error", () => {})
  await once(late, "close")
})

test("a program that says something else, or ends at once, only ends the line", async () => {
  for (const code of ["", "console.log('There is no machine with this name'); process.exitCode = 1", "process.stdin.destroy(); setTimeout(() => {}, 200)", "process.stdout.write('PRI * HTTP/2.0\\r\\n\\r\\nSM\\r\\n\\r\\n')"]) {
    const p = spawn(process.execPath, ["-e", code], { stdio: ["pipe", "pipe", "inherit"] })
    await openDoors(lineOf(p.stdout, p.stdin), {}).ended
    p.kill()
  }
})

test("a door that fails ends only what came through it, with an error", async () => {
  const [inside, outside] = duplexPair()
  const doors = openDoors(outside, { broken: () => { throw new Error("no such folder") }, who: (s) => { s.end("me") } }), line = openLine(inside)
  await assert.rejects(text(line.through("broken")), /That door failed/)
  assert.equal(await text(line.through("who")), "me")
  doors.close()
  await line.ended
})
