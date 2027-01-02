import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { describe, test } from "node:test"
import type { SyncRequest, SyncResponse } from "@fenir/protocol"
import { readOutput } from "../src/holder.ts"
import { runLoop } from "../src/loop.ts"
import { keptOfBeginning, keptOfEnd, wholeOutput } from "../src/output.ts"
import { folder, received, until } from "./helpers.ts"

describe("what the server gets of an output", { tags: ["work.output"] }, () => {
  test("of a very long output the beginning and the end are kept, and what is missing is said", async (t) => {
    const { records, at } = received(folder(t), "c1", "x"), line = `${"x".repeat(98)}é\n`, bytes = Buffer.byteLength(line), count = Math.ceil((keptOfBeginning + keptOfEnd) / bytes) + 5000
    fs.writeFileSync(path.join(at, "output.log"), `first\n${line.repeat(count)}last\n`)
    const { text: all, gap } = await wholeOutput(records, "c1"), missing = gap!.bytes
    assert.ok(all.startsWith("first\n") && all.endsWith("last\n"))
    assert.ok(!all.includes("\uFFFD"), "no character is cut in half")
    const said = all.split("\n").filter((l) => l !== "[…]")
    assert.equal(said.filter((l) => l === line.trim()).length, count - missing / bytes)
    // The numbers are those of the whole output.
    const kept = all.slice(0, all.indexOf("[…]")).split("\n").length - 1
    assert.deepEqual([gap!.from, gap!.to! - gap!.from! + 1], [kept + 1, missing / bytes])
    assert.ok(all.includes("\n[…]\n"))
    assert.ok(Buffer.byteLength(all) < keptOfBeginning + keptOfEnd + 200)
  })

  test("of one whose middle stayed on another machine, no character is made of both ends", async (t) => {
    const { records, at } = received(folder(t), "c1", "x")
    fs.writeFileSync(path.join(at, "output.log"), Buffer.concat([Buffer.alloc(keptOfBeginning - 1, "x"), Buffer.from("é").subarray(0, 1), Buffer.from("é").subarray(1), Buffer.alloc(keptOfEnd - 1, "y")]))
    fs.writeFileSync(path.join(at, "cut.json"), JSON.stringify({ bytes: 1000, lines: 0 }))
    const { text, gap } = await wholeOutput(records, "c1")
    assert.deepEqual([/[^xy]+/.exec(text)![0], gap!.bytes], ["\n[…]\n", 1002])
  })

  test("without colors, and of a line that is written over only its end", async (t) => {
    const { records, at } = received(folder(t), "c1", "x")
    fs.writeFileSync(path.join(at, "output.log"), "\x1b[31mr\x1b[38:2:255:0:0med\x1b[0m\r\n 10%\r 50%\r\r100%\n\ndone\r\n\x1b]0;title\x07end\r")
    assert.equal((await wholeOutput(records, "c1")).text, "red\n100%\n\ndone\nend")
  })

  test("a very long line is cut between two characters, keeps as much as others, and holds nothing up", async (t) => {
    const { records, at } = received(folder(t), "c1", "x"), line = "é".repeat((keptOfBeginning + keptOfEnd) / 2 + 9)
    fs.writeFileSync(path.join(at, "output.log"), `a${line}\ntwo\nthree\n${line}`)
    const from = performance.now(), { text, gap } = await wholeOutput(records, "c1")
    assert.ok(performance.now() - from < 5000)
    assert.ok(!text.includes("\uFFFD"))
    const kept = Buffer.byteLength(text.replace("\n[…]\n", ""))
    assert.ok(kept > keptOfBeginning + keptOfEnd - 4)
    assert.deepEqual(gap, { from: 2, to: 3, bytes: fs.statSync(path.join(at, "output.log")).size - kept })
  })

  test("what comes with the result says nothing twice", (t) => {
    const { at } = received(folder(t), "c1", "x"), all = Array.from({ length: 2001 }, (_, i) => String.fromCodePoint(0x1f300 + i % 700)).join("")
    fs.writeFileSync(path.join(at, "output.log"), all)
    const { bytes, head, tail } = readOutput(at)!
    assert.deepEqual([bytes, head + tail], [8004, all])
  })

  test("one that is only left with its result says that the rest is gone", async (t) => {
    const { records } = received(folder(t), "c1", "x")
    records.settle("c1", { kind: "ended", exitCode: 0 }, { bytes: 9000, head: "all", tail: "it" })
    assert.deepEqual(await wholeOutput(records, "c1"), { text: "all\n[…]\nit", gap: { bytes: 8995 } })
  })

  test("a server that can't take it yet gets it later, and the result isn't confirmed before", async (t) => {
    const { records, at } = received(folder(t), "c1", "x")
    fs.writeFileSync(path.join(at, "output.log"), "all of it")
    records.settle("c1", { kind: "ended", exitCode: 0 }, { bytes: 9000, head: "all", tail: "it" })
    const came: string[] = [], reported: string[][] = []
    const server = http.createServer(async (req, res) => {
      const body = Buffer.concat(await req.toArray()).toString()
      if (req.method === "PUT") {
        came.push(`${req.url} ${body} ${fs.existsSync(path.join(at, "confirmed.json"))}`)
        res.statusCode = came.length === 1 ? 500 : 200
        return res.end("{}")
      }
      const ids = (JSON.parse(body) as SyncRequest).reports.map((r) => r.id)
      reported.push(ids)
      await new Promise((r) => setTimeout(r, 50))
      res.end(JSON.stringify({ run: [], stop: [], settled: ids, send: ids, notFound: [] } satisfies SyncResponse))
    }).listen(0, "127.0.0.1")
    await once(server, "listening")
    const closing = new AbortController(), loop = runLoop({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: "s", records, closing: closing.signal, log: () => {} })
    try { await until("the output to be gone", () => !fs.existsSync(path.join(at, "output.log")) && records.open().length === 0) } finally {
      closing.abort()
      await loop
      server.close()
    }
    assert.deepEqual(came, Array(2).fill("/v1/runner/spaces/s-ana/commands/c1/output all of it false"))
    assert.equal(reported.flat().length, 1, "meanwhile it isn't reported again and again")
  })

  test("one that is asked for while the runner closes is kept for the next start", async (t) => {
    const { records, at } = received(folder(t), "c1", "x")
    fs.writeFileSync(path.join(at, "output.log"), "all of it")
    records.settle("c1", { kind: "ended", exitCode: 0 }, { bytes: 9000, head: "all", tail: "it" })
    const server = http.createServer(async (req, res) => {
      const { reports } = JSON.parse(Buffer.concat(await req.toArray()).toString()) as SyncRequest, ids = reports.map((r) => r.id)
      res.end(JSON.stringify({ run: [], stop: [], settled: ids, send: ids, notFound: [] } satisfies SyncResponse))
    }).listen(0, "127.0.0.1")
    await once(server, "listening")
    t.after(() => server.close())
    await runLoop({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: "s", records, closing: AbortSignal.abort(), log: () => {} })
    assert.deepEqual([records.open(), fs.existsSync(path.join(at, "output.log"))], [["c1"], true])
  })
})
