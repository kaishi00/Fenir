// The files of a deleted chat's commands, with a real runner and its live connection.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Command } from "@fenir/protocol"
import { openAsks } from "../../runner/src/asks.ts"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { folder, until, windows } from "../../runner/test/helpers.ts"
import { openCommands } from "../src/commands.ts"
import { openPairing } from "../src/pairing.ts"
import { app } from "./app.ts"

async function home(t: TestContext) {
  const a = await app(t, { jobsAgainMs: 200 }), ana = a.person("Ana", "owner"), bot = a.bot(ana, "Fern")
  const { code } = await a.ok(ana, "POST", "/v1/runners/code"), { runner, secret } = await a.ok(ana, "POST", "/v1/pair", { code, name: "pc", platform: process.platform })
  const dir = folder(t), records = openRecords(path.join(dir, "records")), at = a.server.access(ana.person, ana.space), commands = openCommands(a.server)
  let stop: (() => Promise<void>) | undefined, busy = 0
  t.after(() => stop?.())
  const work: Omit<Command, "id" | "space"> = { job: "", command: "", shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 60_000 }
  return {
    a, ana, bot, records, chat: () => a.chat(ana, bot.id),
    /** As a bot's tool does it: the job has the chat's ID. */
    run: (chat: string, command: string) => commands.queue(at, runner, { ...work, job: chat, command }, chat),
    view: (id: string) => commands.view(at, id),
    at: (job: string) => path.join(dir, "jobs", ana.space, job),
    noted: () => records.all().map((id) => records.command(id).job),
    connect() {
      const closing = new AbortController(), jobs = openJobs({ dir, records }), asks = openAsks({ address: a.base, secret, can: { jobs: async (...x) => { if (busy-- > 0) throw new Error("busy"); return await jobs.doing(...x) } } }), loop = runLoop({ address: a.base, secret, records, late: jobs.late, closing: closing.signal, log: () => {} })
      stop = async () => { closing.abort(); await loop; await asks.close(); stop = undefined }
    },
    leave: () => stop!(), fail(times: number) { busy = times },
    pending: () => a.db(ana).prepare("SELECT count(*) AS n FROM gone_jobs").get()!.n,
  }
}
const writes = windows ? "Set-Content notes.txt secret" : "echo secret > notes.txt; mkdir -p kept/deep; echo x > kept/deep/x; chmod -R a-w kept; mkdir shut; chmod 000 shut"

describe("the files of a deleted chat's commands", { tags: ["work.files-go"] }, () => {
  test("they go with the chat, also while one runs, and others stay", async (t) => {
    const h = await home(t), [one, two] = [await h.chat(), await h.chat()]
    const sleep = (seconds: number) => `${windows ? "Start-Sleep" : "sleep"} ${seconds}`
    const all = [h.run(one, writes), h.run(two, writes)], running = h.run(one, sleep(50)), other = h.run(two, sleep(8))
    h.connect()
    await until("two to end, and one to run", () => all.every((id) => h.view(id).state === "settled") && h.view(running).state === "running")
    assert.ok(fs.existsSync(path.join(h.at(one), "work", "notes.txt")))
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${one}`)
    await until("the files to go", () => !fs.existsSync(h.at(one)) && !h.noted().includes(one))
    assert.deepEqual([[...new Set(h.noted())], fs.readFileSync(path.join(h.at(two), "work", "notes.txt"), "utf8").trim()], [[two], "secret"])
    await until("the other chat's to end", () => h.view(other).state === "settled")
    assert.deepEqual(h.view(other).outcome, { kind: "ended", exitCode: 0 })
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}`, { name: "Fern" })
    await until("the bot's to go", () => !fs.existsSync(h.at(two)) && !h.noted().length)
  })

  test("a computer that was away hears of it when it is back", async (t) => {
    const h = await home(t), chat = await h.chat()
    h.connect()
    const id = h.run(chat, writes)
    await until("it to end", () => h.view(id).state === "settled" && !h.records.open().length)
    await h.leave()
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${chat}`)
    assert.ok(fs.existsSync(h.at(chat)))
    assert.equal(h.pending(), 1)
    h.fail(1)
    h.connect()
    await until("the files to go, though the first try failed", () => !fs.existsSync(h.at(chat)) && !h.noted().length && h.pending() === 0)
  })

  test("a server that was put back to an older state removes nothing it doesn't know", async (t) => {
    const h = await home(t), chat = await h.chat()
    h.connect()
    const id = h.run(chat, writes)
    await until("it to end", () => h.view(id).state === "settled" && !h.records.open().length)
    await h.leave()
    h.a.db(h.ana).exec(`DELETE FROM chats WHERE id = '${chat}'`) // as if there never was one
    const other = await h.chat()
    h.connect()
    await until("another to run", () => h.records.open().length === 0)
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${other}`)
    await new Promise((r) => setTimeout(r, 500))
    assert.ok(fs.existsSync(path.join(h.at(chat), "work", "notes.txt")))
  })

  test("the runner that several people share is started for it, and removes only that person's", { tags: ["household.isolation"] }, async (t) => {
    const a = await app(t, { jobsAgainMs: 200 }), ana = a.person("Ana", "owner"), people = [a.person("Ben", "member"), a.person("Cleo", "member")] as const, pairing = openPairing(a.server), commands = openCommands(a.server)
    const secret = pairing.handOver("household"), wanted = path.join(a.server.dir, "household-wanted")
    pairing.local(ana.person, "here", "linux", "household")
    const chats = await Promise.all(people.map(async (p) => await a.chat(p, a.bot(p, "Fern").id) as string))
    people.forEach((p, i) => commands.queue(a.server.access(p.person, p.space), undefined, { job: chats[i]!, command: "x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 }))
    const synced = await fetch(`${a.base}/v1/runner/sync`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ protocol: 1, record: { id: "r1", changes: 1 }, turn: { start: "t1", n: 0 }, reports: [] }) })
    assert.equal((await synced.json() as { run: unknown[] }).run.length, 2)
    fs.rmSync(wanted, { force: true })
    await a.ok(people[0], "DELETE", `/v1/chats/${chats[0]}`)
    assert.ok(fs.existsSync(wanted))
    const heard: [string, unknown][] = [], asks = openAsks({ address: a.base, secret, can: { jobs: async (space, what) => { heard.push([space, what]) } } })
    t.after(() => asks.close())
    await until("it to be done", () => a.db(people[0]).prepare("SELECT count(*) AS n FROM gone_jobs").get()!.n === 0)
    assert.deepEqual(heard, [[people[0].space, { do: "drop", job: chats[0] }]])
    // The other clears theirs, once it is started.
    await asks.close()
    fs.rmSync(wanted, { force: true })
    a.db(people[1]).exec("UPDATE commands SET state = 'settled'")
    const cleared = a.ok(people[1], "DELETE", `/v1/chats/${chats[1]}/commands/files`)
    await until("it to be wanted", () => fs.existsSync(wanted))
    const again = openAsks({ address: a.base, secret, can: { jobs: async (space, what) => { heard.push([space, what]) } } })
    t.after(() => again.close())
    await cleared
    assert.deepEqual(heard.at(-1), [people[1].space, { do: "clear", job: chats[1] }])
  })
})

test("a chat's files can be cleared, and the chat goes on", { tags: ["work.clear"] }, async (t) => {
  const h = await home(t), [one, two] = [await h.chat(), await h.chat()], clear = (chat: string) => h.a.call(h.ana, "DELETE", `/v1/chats/${chat}/commands/files`), ran = async (chat: string) => (await h.a.ok(h.ana, "GET", `/v1/chats/${chat}`)).ran
  assert.equal(await ran(one), false)
  h.connect()
  const ids = [h.run(one, writes), h.run(two, writes)], running = h.run(one, windows ? "Start-Sleep 50" : "sleep 50")
  await until("two to end, and one to run", () => ids.every((id) => h.view(id).state === "settled") && h.view(running).state === "running")
  assert.equal(await ran(one), true)
  assert.deepEqual(await clear(one), { status: 409, body: { error: "A command of this chat still runs. Stop it first" } })
  assert.ok(fs.existsSync(path.join(h.at(one), "work", "notes.txt")))
  openCommands(h.a.server).requestStop(h.a.server.access(h.ana.person, h.ana.space), running)
  await until("it to stop", () => h.view(running).state === "settled", 40_000)
  assert.equal((await clear(one)).status, 200)
  assert.deepEqual([h.at(one), path.join(h.at(two), "work", "notes.txt")].map((f) => fs.existsSync(f)), [false, true])
  assert.equal((await clear(one)).status, 200, "once more does no harm")
  const next = h.run(one, windows ? "(Get-ChildItem).Count; Set-Content new.txt x" : "ls | wc -l; echo x > new.txt")
  await until("the next one", () => h.view(next).state === "settled")
  assert.deepEqual(h.view(next).outcome, { kind: "ended", exitCode: 0 })
  assert.equal(h.view(next).output!.head.trim(), "0")
  await h.leave()
  await until("the server to notice", async () => (await clear(one)).status === 409) // nothing is removed later
  assert.ok(fs.existsSync(path.join(h.at(one), "work", "new.txt")))
})
