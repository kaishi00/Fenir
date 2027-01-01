// The runner's side of the conversation, against a stand-in for the server.
import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { test } from "node:test"
import type { Command, SyncRequest, SyncResponse } from "@fenir/protocol"
import { Removed, runLoop } from "../src/loop.ts"
import { computer } from "./contained.ts"
import { until, windows } from "./helpers.ts"

test("contained commands of two people both run, on Windows one after the other", async (t) => {
  const c = computer(t)
  const queue: Command[] = ["ana", "ben"].map((who) => ({
    id: who, space: `s-${who}`, job: "j1", command: windows ? "Start-Sleep 2" : "until [ -e both ]; do sleep 0.1; done", shell: windows ? "powershell" : "bash", level: "contained", hosts: [], timeoutMs: 100_000,
  }))
  const ended = new Map<string, unknown>()
  let together = false, asked = 0, held = true
  const server = http.createServer(async (req, res) => {
    const { reports } = JSON.parse(Buffer.concat(await req.toArray()).toString()) as SyncRequest
    asked++
    if (reports.filter((r) => r.state === "running").length > 1 && !together) {
      together = true
      for (const q of queue) fs.writeFileSync(path.join(c.work(q.job, q.space), "both"), "") // elsewhere each waits for the other, however long that takes to start
    }
    for (const r of reports) if (r.state === "settled") ended.set(r.id, r.outcome)
    const busy = reports.filter((r) => r.state === "running").map((r) => r.id)
    const answer: SyncResponse = { run: queue.filter((q) => !ended.has(q.id) && !busy.includes(q.id)), stop: [], settled: [...ended.keys()], send: [], notFound: [] }
    await new Promise((r) => setTimeout(r, 100))
    res.end(JSON.stringify(answer))
  }).listen(0, "127.0.0.1")
  await once(server, "listening")
  const closing = new AbortController()
  const loop = runLoop({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: "s", records: c.records, closing: closing.signal, log: () => {}, waits: () => held })
  try {
    await until("both to be asked for", () => asked > 2)
    assert.deepEqual(c.records.all(), []) // held back, as while their folder is emptied
    held = false
    await until("both to end", () => ended.size === 2)
  } finally {
    closing.abort()
    await loop
    server.close()
  }
  assert.deepEqual([...ended.values()], [{ kind: "ended", exitCode: 0 }, { kind: "ended", exitCode: 0 }])
  assert.equal(together, !windows)
})

test("on the server's own computer it waits until the server knows it, and one that was paired ends", async (t) => {
  let asked = 0
  const server = http.createServer((req, res) => {
    req.resume()
    res.writeHead(++asked < 3 ? 401 : 200).end(JSON.stringify({ run: [], stop: [], settled: [], notFound: [], send: [] } satisfies SyncResponse))
  }).listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { server.closeAllConnections(); server.close() })
  const closing = new AbortController(), said: string[] = []
  const o = { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, secret: "s", records: computer(t).records, closing: closing.signal, log: (line: string) => { said.push(line) } }
  await assert.rejects(runLoop(o), Removed)
  const loop = runLoop({ ...o, local: true })
  try { await until("it to connect", () => said.includes("Connected again")) } finally {
    closing.abort()
    await loop
  }
})
