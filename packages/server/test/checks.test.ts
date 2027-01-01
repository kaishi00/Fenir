// A command on the clock, without a model: what it may do with nobody there, and what is known of it after a restart.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import type { Bot } from "@fenir/protocol"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openAsks } from "../../runner/src/asks.ts"
import { openRecords } from "../../runner/src/records.ts"
import { homeFolder, lines, tally, until, windows } from "../../runner/test/helpers.ts"
import { openApprovals } from "../src/approvals.ts"
import { openChats } from "../src/chats.ts"
import { openChecks, type Check } from "../src/checks.ts"
import { openCommands } from "../src/commands.ts"
import { openPairing } from "../src/pairing.ts"
import { openJobs as openServerJobs } from "../src/jobs.ts"
import { NotFound, type Role } from "../src/storage.ts"
import { app } from "./app.ts"

/** Ana's Fenir on a computer that runs commands, with a schedule of her bot. */
async function home(t: TestContext, level: Bot["commands"], role: Role = "owner") {
  const a = await app(t, { memory: true, dir: homeFolder(t), jobsAgainMs: 200, goneAfterMs: 2000 }), kind = role === "owner" ? "local" : "household"
  if (role !== "owner") a.person("Olga", "owner")
  const ana = a.person("Ana", role), bot = a.bot(ana, "Fern"), pairing = openPairing(a.server), secret = pairing.handOver(kind)
  pairing.local(ana.person, "home", process.platform, kind)
  const dir = homeFolder(t), records = openRecords(path.join(dir, "records")), at = a.server.access(ana.person, ana.space), db = a.db(ana), schedule = randomUUID(), closing = new AbortController()
  db.prepare("UPDATE bots SET commands = ?").run(level)
  db.prepare("INSERT INTO schedules (id, bot, words, at, missed, state, created) VALUES (?, ?, 'x', '2030-01-01T08:00', 'once', 'on', 1)").run(schedule, bot.id)
  const jobs = openJobs({ dir, records }), asks = openAsks({ address: a.base, secret, can: { jobs: jobs.doing } }), loop = runLoop({ address: a.base, secret, records, late: jobs.late, waits: jobs.waits, closing: closing.signal, log: () => {} })
  t.after(async () => { closing.abort(); await loop; await asks.close() })
  const chats = openChats(a.server), commands = openCommands(a.server), approvals = openApprovals(chats)
  const open = () => openChecks(a.server, chats, commands, pairing, approvals, { lookMs: 50 }), check = (command: string, more: Partial<Check> = {}): Check => ({ id: randomUUID(), bot: bot.id, schedule, command, ...more })
  return {
    a, ana, at, bot, db, dir, open, check, commands, schedule, tally: path.join(dir, "tally"),
    run: (command: string, more: Partial<Check> = {}, signal = new AbortController().signal) => open().run(at, check(command, more), signal),
    always: (of: "command" | "site", value: string) => db.prepare("INSERT INTO allowed (bot, chat, of, value, title, at) VALUES (?, NULL, ?, ?, 'x', 1)").run(bot.id, of, value),
    ran: () => Number(db.prepare("SELECT count(*) AS n FROM commands").get()!.n),
  }
}
const pause = (seconds: number) => (windows ? `Start-Sleep ${seconds}` : `sleep ${seconds}`)

describe("a check without a model", () => {
  test("one time runs it once, also when nobody waits any more and it is asked for again", async (t) => {
    const h = await home(t, "trusted"), c = h.check(`${tally(h.tally)}; ${pause(2)}; echo over`), gone = new AbortController(), first = h.open().run(h.at, c, gone.signal)
    await until("it to run", () => lines(h.tally).length === 1)
    gone.abort()
    await assert.rejects(first)
    await assert.rejects(h.run(tally(h.tally), {}, gone.signal)) // nobody waits for it from the start, so it never begins
    assert.equal(h.ran(), 1)
    const end = await h.open().run(h.at, c, new AbortController().signal)
    assert.deepEqual([end.kind, end.kind === "ended" && [end.exitCode, end.printed.trim(), end.whole]], ["ended", [0, "over", true]])
    assert.deepEqual(await h.open().run(h.at, c, new AbortController().signal), end)
    assert.deepEqual([lines(h.tally).length, h.ran()], [1, 1])
  })

  test("a long output says where something is missing", async (t) => {
    const h = await home(t, "trusted"), end = await h.run(`"${process.execPath}" -e "console.log('a'.repeat(9000) + 'b'.repeat(9000))"`.replace(/^/, windows ? "& " : ""))
    assert.ok(end.kind === "ended" && !end.whole)
    assert.match(end.printed, /^a+\n\[… [\d,]+ bytes aren't shown here …\]\nb+\s*$/)
    // Bytes that are no text are nothing that is missing.
    const odd = await h.run(`${windows ? "& " : ""}"${process.execPath}" -e "process.stdout.write(Buffer.from([0xe9]))"`)
    assert.ok(odd.kind === "ended" && odd.whole && !odd.printed.includes("…"))
  })

  test("what would need a yes doesn't run and asks nobody, and what is always allowed does", { tags: ["commands.ask"] }, async (t) => {
    const h = await home(t, "ask"), command = "echo hello"
    assert.equal((await h.run(command)).kind, "person")
    h.always("command", command)
    assert.equal((await h.run(command)).kind, "ended")
    assert.equal((await h.run(`${command} you`)).kind, "person")
    h.db.prepare("UPDATE bots SET commands = 'contained'").run()
    assert.match(JSON.stringify(await h.run(command, { sites: ["example.org", "192.168.1.5"] })), /"person".*reach 192\.168\.1\.5\./)
    h.db.prepare("UPDATE bots SET web = 0").run()
    assert.match(JSON.stringify(await h.run(command, { sites: ["example.org"] })), /"person".*example\.org/)
    h.db.prepare("UPDATE bots SET commands = 'off'").run()
    assert.equal((await h.run(command)).kind, "person")
    assert.deepEqual([h.ran(), h.db.prepare("SELECT count(*) AS n FROM approvals").get()!.n], [1, 0])
  })

  test("a guest's is in a box, whatever is saved, and remembers in a folder that goes with the bot", { tags: ["work.household", "work.files-go"], timeout: 90_000 }, async (t) => {
    const h = await home(t, "trusted", "guest"), outside = path.join(h.dir, "outside"), add = windows ? "Add-Content seen.txt x; (Get-Content seen.txt).Count" : "echo x >> seen.txt; wc -l < seen.txt"
    for (const n of ["1", "2"]) { const end = await h.run(add); assert.equal(end.kind === "ended" && end.printed.trim(), n) }
    await h.run(windows ? `Set-Content -LiteralPath '${outside}' x` : `echo x > '${outside}'`)
    assert.equal(fs.existsSync(outside), false)
    assert.match(JSON.stringify(await h.run("echo x", { sites: ["127.0.0.1"] })), /"refused".*public name/)
    const at = path.join(h.dir, "jobs", h.ana.space, h.schedule)
    assert.ok(fs.existsSync(at))
    await h.a.ok(h.ana, "DELETE", `/v1/bots/${h.bot.id}`, { name: "Fern" })
    await until("its folder to go", () => !fs.existsSync(at))
    assert.equal(h.ran(), 0)
  })

  test("whoever waits for one hears at once that its bot was deleted", { tags: ["work.files-go"] }, async (t) => {
    const h = await home(t, "trusted"), chats = openChats(h.a.server), pairing = openPairing(h.a.server)
    openServerJobs(h.a.server, chats, h.commands, { connected: () => false, ask: async () => undefined })
    // It would look by itself only after an hour.
    const over = openChecks(h.a.server, chats, h.commands, pairing, openApprovals(chats)).run(h.at, h.check(pause(60)), new AbortController().signal)
    const ended = assert.rejects(over, NotFound)
    await until("it to run", () => h.ran() === 1)
    chats.removeBot(h.at, h.bot.id, "Fern")
    await ended
  })

  test("stopping what the Bot Chat does leaves it alone, and it can be stopped itself", async (t) => {
    const h = await home(t, "trusted"), c = h.check(pause(60)), over = h.open().run(h.at, c, new AbortController().signal), chat = h.db.prepare("SELECT id FROM chats WHERE bot = ? AND kind = 'bot-chat'").get(h.bot.id)!.id as string
    await until("it to run", () => h.commands.view(h.at, c.id).state === "running")
    assert.deepEqual(h.commands.open(h.at, chat), [])
    h.open().stop(h.at, c.id)
    assert.deepEqual(await over, { kind: "stopped", by: "person" })
  })
})
