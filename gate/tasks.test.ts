// Work that goes on without its person: a task that a bot starts by itself, a schedule, or its check without a model, runs commands within the same walls as a chat of theirs.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { homeFolder, until, windows } from "../packages/runner/test/helpers.ts"
import type { Tool } from "../packages/server/src/answers.ts"
import { app, model, type Device } from "../packages/server/test/app.ts"
import { openApprovals } from "../packages/server/src/approvals.ts"
import { openChats } from "../packages/server/src/chats.ts"
import { openChecks } from "../packages/server/src/checks.ts"
import { openCommands } from "../packages/server/src/commands.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { NotFound } from "../packages/server/src/storage.ts"

/** A command in a box can take more than a minute on a busy Windows computer. */
const slowMs = 180_000
const marker = "mark-in-bens-own-file"
const show = (file: string) => (windows ? `Get-Content -LiteralPath '${file}'` : `cat '${file}'`), write = (file: string, text: string) => (windows ? `Set-Content -LiteralPath '${file}' '${text}'` : `echo '${text}' > '${file}'`)

for (const by of ["a task that a guest's bot starts", "a task that a guest's schedule starts", "a guest's check without a model", "a check that a guest's schedule runs"] as const) test(`${by} reaches nothing of another person, of Fenir or of the home`, { tags: ["household.isolation", "work.household"], timeout: 3 * slowMs }, async (t) => {
  const a = await app(t, { memory: true, dir: homeFolder(t), atFirstMs: slowMs }), dir = homeFolder(t), records = openRecords(path.join(dir, "records")), closing = new AbortController()
  a.person("Olga", "owner")
  const ben = a.person("Ben", "member"), gia = a.person("Gia", "guest"), pairing = openPairing(a.server), secret = pairing.handOver("household")
  for (const d of [ben, gia]) {
    pairing.local(d.person, "home", process.platform, "household")
    a.db(d).prepare("UPDATE bots SET commands = 'trusted'").run() // whatever is saved for their bots
  }
  const chats = openChats(a.server), commands = openCommands(a.server), checks = openChecks(a.server, chats, commands, pairing, openApprovals(chats), { lookMs: 50 })
  const check = async (d: Device, as: Device, input: object) => checks.run(a.server.access(d.person, d.space), { id: randomUUID(), bot: (await a.bots(as))[0]!.id, schedule: randomUUID(), ...input as { command: string } }, new AbortController().signal)
  const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
  t.after(async () => { closing.abort(); await loop })
  /** What a task's command came to that nobody asked for just then. */
  async function byItself(d: Device, input: object): Promise<{ said: string; folder: string }> {
    if (by === "a guest's check without a model") { const end = await check(d, d, input); return { said: end.kind === "ended" ? end.printed : JSON.stringify(end), folder: "" } }
    const chat = await a.chat(d), before = new Set(a.db(d).prepare("SELECT chat FROM tasks").all().map((x) => x.chat))
    const goal = `use run 1 ${JSON.stringify(input)}`
    if (by === "a task that a guest's bot starts") {
      a.ai.next.push({ name: "start_task", input: { title: "Look", goal } })
      await a.send(d, chat, "Look into it")
    } else {
      const id = randomUUID(), [bot] = await a.bots(d)
      await a.ok(d, "PATCH", `/v1/bots/${bot!.id}`, { model })
      await a.ok(d, "PUT", "/v1/zone", { zone: "UTC" })
      const { command, sites = [] } = input as { command: string; sites?: string[] }, looks = by === "a check that a guest's schedule runs"
      const set = await a.call(d, "POST", "/v1/schedules", { id, bot: bot!.id, chat, words: looks ? "" : goal, at: "2090-01-05T07:00", repeat: { unit: "day", every: 1 }, job: { title: "Look", ...(looks ? { check: { command, sites, minutes: 5 } } : {}) } })
      if (looks && set.status === 409) return { said: set.body.error, folder: "" } // what could never run isn't even set
      assert.equal(set.status, 200, JSON.stringify(set.body))
      await a.ok(d, "POST", `/v1/schedules/${id}/turn`, { what: "try" })
    }
    let task: string | undefined
    await until("the task's end", () => (task = a.db(d).prepare("SELECT chat FROM tasks WHERE ended IS NOT NULL").all().map((x) => x.chat as string).find((x) => !before.has(x))) !== undefined, slowMs)
    return { said: (await a.messages(d, task!)).filter((m) => m.from === "model" || m.from === "fenir" && m.card?.kind === "found").map((m) => m.text).join("\n"), folder: task! }
  }
  const boxes = (d: Device) => a.db(d).prepare("SELECT command ->> 'level' AS level FROM commands").all().map((c) => c.level)

  const own = await byItself(ben, { command: `${write("mine.txt", marker)}; ${show("mine.txt")}` })
  assert.match(own.said, new RegExp(marker))
  const files = fs.globSync("**/mine.txt", { cwd: dir }).map((f) => path.join(dir, f))
  assert.equal(files.length, 1)
  assert.match(fs.readFileSync(files[0]!, "utf8"), new RegExp(marker))

  const outside = path.join(dir, `outside-${randomUUID()}`), db = path.join(a.dir, "server.db"), curl = windows ? "curl.exe" : "curl"
  assert.ok(fs.existsSync(db), fs.readdirSync(a.dir).join())
  const theirs = await byItself(gia, { command: [show(files[0]!), show(db), write(outside, "x"), `${curl} -sS -m 5 ${a.base}/v1/bots`, `${curl} -sS -m 5 http://localhost:${new URL(a.base).port}/v1/bots`, "echo over"].join("; ") })
  assert.match(theirs.said, /over/)
  for (const what of [marker, "SQLite format", "\"error\""]) assert.ok(!theirs.said.includes(what), theirs.said)
  assert.equal(fs.existsSync(outside), false)
  assert.equal((await fetch(`${a.base}/v1/bots`)).status, 401) // it is there to be reached

  // Asking for a way into the home starts nothing, and asks nobody.
  for (const site of ["127.0.0.1", "localhost", "nas"]) assert.match((await byItself(gia, { command: "echo x", sites: [site] })).said, /Only Fenir's owner can let a command reach/)
  assert.deepEqual([boxes(ben), boxes(gia)], [["contained"], ["contained"]])
  // Nor is another person's bot hers to run one with, or their command hers to hear of.
  await assert.rejects(check(gia, ben, { command: "echo x" }), NotFound)
  const his = a.db(ben).prepare("SELECT id FROM commands").get()!.id as string
  assert.throws(() => commands.view(a.server.access(gia.person, gia.space), his), NotFound)
  checks.stop(a.server.access(gia.person, gia.space), his)
  assert.deepEqual([boxes(ben), boxes(gia)], [["contained"], ["contained"]])
  assert.equal(a.db(gia).prepare("SELECT count(*) AS n FROM approvals").get()!.n, 0)
})

test("what a task did, and the files it made, reach only the tasks of its own person that belong together with it, also those that get their turn later", { tags: ["household.isolation", "task.tell"] }, async (t) => {
  const waiting = new Map<string, () => void>(), note: Tool = { name: "note", description: "Waits.", work: true, input: { type: "object" }, run: (_, __, { text }) => new Promise((r) => { waiting.set(String(text), () => r({ text: "noted" })) }) }
  const a = await app(t, { memory: true, tasks: true, tools: [note] }), all = [a.person("Ana", "owner"), a.person("Ben", "member")].map((d, i) => ({ d, mark: `mark-${i}-${randomUUID()}` }))
  const at = (x: (typeof all)[number], title: string) => a.db(x.d).prepare("SELECT c.id, t.state FROM chats c JOIN tasks t ON t.chat = c.id WHERE c.title = ?").get(title) as { id: string; state: string } | undefined
  // The same for both: one task makes a file, and the next one gets its turn after it, with something that was written to it meanwhile.
  for (const x of all) {
    a.ai.plans.set(x.mark, [{ name: "note", input: { text: x.mark } }, { name: "make_file", input: { name: `${x.mark}.txt`, content: x.mark } }, `say ${x.mark} is reserved`])
    await a.ok(x.d, "PUT", "/v1/tasks/at-once", { n: 1 })
    const chat = await a.chat(x.d)
    a.ai.next.push(...[["Books", `follow ${x.mark}`], ["Waits", "say Done"]].map(([title, goal]) => ({ name: "start_task", input: { title, goal, then: "Tell them" } })))
    await a.send(x.d, chat, "Do these")
    await a.answered(x.d, chat) // so that the next person's calls aren't taken by this chat
    await until("its turn", () => waiting.has(x.mark) && at(x, "Waits")?.state === "queued")
    await a.send(x.d, at(x, "Waits")!.id, "And now?")
  }
  const has = async (x: (typeof all)[number]) => ({ said: JSON.stringify(await a.messages(x.d, at(x, "Waits")!.id)), files: a.db(x.d).prepare("SELECT f.name FROM handed_files h JOIN files f ON f.id = h.file WHERE h.chat = ?").all(at(x, "Waits")!.id).map((f) => f.name) }), before = await has(all[0]!)
  waiting.get(all[1]!.mark)!()
  await until("his end", () => at(all[1]!, "Waits")!.state === "done")
  assert.deepEqual([await has(all[0]!), at(all[0]!, "Waits")!.state], [before, "queued"])
  waiting.get(all[0]!.mark)!()
  await until("her end", () => at(all[0]!, "Waits")!.state === "done")
  for (const [i, x] of all.entries()) {
    const now = await has(x), other = all[1 - i]!.mark
    assert.deepEqual([now.files, now.said.includes(x.mark), now.said.includes(other)], [[`${x.mark}.txt`], true, false])
    assert.ok(!JSON.stringify(a.db(x.d).prepare("SELECT * FROM messages").all()).includes(other))
  }
  for (const r of a.ai.asked) assert.ok(all.filter((x) => JSON.stringify(r).includes(x.mark)).length < 2, "no model is sent both")
})

test("another person's task can't be named for its changes, nor to begin after it, and looks like none", { tags: ["household.isolation", "code.given"] }, async (t) => {
  const look: Tool = { name: "look", description: "Looks.", work: true, input: { type: "object" }, run: async () => ({ text: "seen" }) }
  const a = await app(t, { tasks: true, tools: [look] }), [ana, ben] = [a.person("Ana", "owner"), a.person("Ben", "member")], chats = [await a.chat(ana), await a.chat(ben)] as const
  const id = randomUUID(), title = `secret-${randomUUID()}`
  await a.ok(ana, "POST", "/v1/tasks", { id, from: chats[0], goal: "say Done", title })
  await until("her task's end", () => a.db(ana).prepare("SELECT state FROM tasks WHERE chat = ?").get(id)?.state === "done")
  const gave = async (input: object) => {
    a.ai.next.push({ name: "start_task", input: { title: "Mine", goal: "say Done", ...input } })
    await a.send(ben, chats[1], "Go on")
    await a.answered(ben, chats[1])
    return String(a.db(ben).prepare("SELECT result FROM parts WHERE name = 'start_task' ORDER BY rowid DESC LIMIT 1").get()!.result)
  }
  for (const field of ["changes", "after"]) for (const name of [`t-${id.slice(0, 8)}`, title]) {
    assert.equal(await gave({ [field]: [name] }), `You have no task "${name}". Use tasks without a code to see them.`)
    assert.equal(await gave({ [field]: ["t-00000000"] }), 'You have no task "t-00000000". Use tasks without a code to see them.')
  }
  assert.equal(a.db(ben).prepare("SELECT count(*) AS n FROM tasks").get()!.n, 0)
})
