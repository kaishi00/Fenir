import assert from "node:assert/strict"
import dgram from "node:dgram"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { Refused } from "../src/commands.ts"
import { html, readApart, readInto, type Limits } from "../src/long/apart.ts"
import { app } from "./app.ts"

const reader = (name: string) => new URL(`./readers/${name}.ts`, import.meta.url), none = new Uint8Array(), going = () => new AbortController().signal
const limits: Limits = { ms: 60_000, megabytes: 512, output: 2 ** 20 }

test("a reader gets at no file, address, database or program", async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), database = a.server.fileOf(a.server.access(ana.person, ana.space)), file = path.join(path.dirname(database), "secret.txt")
  fs.writeFileSync(file, "secret")
  let came = 0
  // One port for both. Windows can give one for TCP that it keeps to itself for UDP, and then another one is tried.
  const both = async (left = 20): Promise<number> => {
    const server = http.createServer((_, r) => { r.end("x") }).on("connection", () => { came++ }), heard = dgram.createSocket("udp4").on("message", () => { came++ })
    let port = 0
    try {
      server.listen(0, "127.0.0.1")
      await once(server, "listening")
      port = (server.address() as AddressInfo).port
      heard.bind(port, "127.0.0.1")
      await once(heard, "listening")
    } catch (e) {
      server.close()
      heard.close()
      if (!left) throw e
      return both(left - 1)
    }
    t.after(() => { server.close(); heard.close() })
    return port
  }
  const port = await both()
  process.env.FENIR_TEST_SECRET = "secret"
  t.after(() => { delete process.env.FENIR_TEST_SECRET })

  const address = JSON.stringify({ file, folder: path.dirname(file), database, port }), got = (await readApart(reader("tries"), none, { address }, going())).texts.map((x) => x.text)
  assert.equal(got.length, 17)
  assert.deepEqual(got.filter((x) => !x.endsWith(": no")), [])
  assert.equal(came, 0)
  assert.equal(fs.existsSync(`${file}.new`), false)
  // The same tries work out here, so that they say something.
  const { read } = await import("./readers/tries.ts"), out = (await read(none, { address })).texts.map((x) => x.text)
  assert.deepEqual(out.filter((x) => x.endsWith(": no")), ["more rights: no"])
  assert.ok(came > 0)
})

test("a reader that never ends, takes too much or breaks is ended, and the reason is said", async () => {
  const why = (address: string, o: Partial<Limits> = {}) => readApart(reader("misbehaves"), none, { address }, going(), { ...limits, ...o }).then(() => "read", (e) => { assert.ok(e instanceof Refused); return e.message })
  assert.deepEqual(await Promise.all([why("never", { ms: 1500 }), why("waits", { ms: 1500 }), why("text"), why("leaves"), why("breaks"), why("nonsense")]), [
    "It couldn't be read: it takes too long.", "It couldn't be read: it takes too long.", "It couldn't be read: there is too much text in it.", "It couldn't be read. It may be damaged.", "It couldn't be read. It may be damaged.", "It couldn't be read. It may be damaged.",
  ])
  for (const what of ["objects", "bytes"]) assert.equal(await why(what, { megabytes: 200 }), "It couldn't be read: it takes too much memory.")
})

test("text that can't be saved ends with that, however much there is", { timeout: 20_000 }, async (t) => {
  const a = await app(t)
  await assert.rejects(readInto(path.join(a.dir, "nowhere", "x.text"), html, new TextEncoder().encode("<p>Some words here".repeat(300_000)), {}, going()), { code: "ENOENT" })
})

test("what a reader prints goes nowhere and doesn't hold it up", async () => {
  assert.deepEqual(await readApart(reader("misbehaves"), none, { address: "prints" }, going(), { ...limits, ms: 10_000 }), { texts: [{ text: "done" }] })
})

test("Stop ends a tool that never ends, and closes what it had open", { tags: ["work.stop"] }, async (t) => {
  const began = Promise.withResolvers<void>(), closed = Promise.withResolvers<unknown>()
  const a = await app(t, { tools: [{
    name: "wait", description: "Waits", input: { type: "object" },
    async run(_a, _chat, _input, signal) {
      const reading = readApart(reader("misbehaves"), none, { address: "never" }, signal) // it rejects once the process is gone
      began.resolve()
      try { await reading } catch (e) { closed.resolve(signal.aborted); throw e }
      return { text: "" }
    },
  }] }), ana = a.person("Ana", "owner"), chat = await a.chat(ana, a.bot(ana, "Fern").id)
  a.ai.next.push({ name: "wait", input: {} })
  await a.send(ana, chat, "Wait")
  await began.promise
  const messages = await a.messages(ana, chat)
  await a.ok(ana, "POST", `/v1/chats/${chat}/stop`, { message: messages.at(-1)!.id })
  assert.equal(await closed.promise, true)
})

test("a page comes back as text from there", async () => {
  const page = new TextEncoder().encode("<title>Garden</title><h1>Beans</h1><p>Sow them in <a href='/may'>May</a>.")
  assert.deepEqual(await readApart(html, page, { address: "https://example.org/a" }, going()), { title: "Garden", texts: [{ text: "# Beans\n\nSow them in [May](https://example.org/may)." }], links: ["https://example.org/may"] })
})
