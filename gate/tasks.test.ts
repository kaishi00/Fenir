// Work that goes on without its person: a task that a bot starts by itself, or a schedule, runs commands within the same walls as a chat of theirs.
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { runLoop } from "../packages/runner/src/loop.ts"
import { openRecords } from "../packages/runner/src/records.ts"
import { folder, until, windows } from "../packages/runner/test/helpers.ts"
import { app, model, type Device } from "../packages/server/test/app.ts"
import { openPairing } from "../packages/server/src/pairing.ts"

const marker = "mark-in-bens-own-file"
const show = (file: string) => (windows ? `Get-Content -LiteralPath '${file}'` : `cat '${file}'`), write = (file: string, text: string) => (windows ? `Set-Content -LiteralPath '${file}' '${text}'` : `echo '${text}' > '${file}'`)

for (const by of ["a guest's bot", "a guest's schedule"] as const) test(`a task that ${by} starts reaches nothing of another person, of Fenir or of the home`, { tags: ["household.isolation", "work.household"], timeout: 120_000 }, async (t) => {
  const a = await app(t, { memory: true }), dir = folder(t), records = openRecords(path.join(dir, "records")), closing = new AbortController()
  a.person("Olga", "owner")
  const ben = a.person("Ben", "member"), gia = a.person("Gia", "guest"), pairing = openPairing(a.server), secret = pairing.handOver("household")
  for (const d of [ben, gia]) {
    pairing.local(d.person, "home", process.platform, "household")
    a.db(d).prepare("UPDATE bots SET commands = 'trusted'").run() // whatever is saved for their bots
  }
  const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
  t.after(async () => { closing.abort(); await loop })
  /** What a task's command came to that nobody asked for just then. */
  async function byItself(d: Device, input: object): Promise<{ said: string; folder: string }> {
    const chat = await a.chat(d), before = new Set(a.db(d).prepare("SELECT chat FROM tasks").all().map((x) => x.chat))
    const goal = `use run 1 ${JSON.stringify(input)}`
    if (by === "a guest's bot") {
      a.ai.next.push({ name: "start_task", input: { title: "Look", goal } })
      await a.send(d, chat, "Look into it")
    } else {
      const id = randomUUID(), [bot] = await a.bots(d)
      await a.ok(d, "PATCH", `/v1/bots/${bot!.id}`, { model })
      await a.ok(d, "PUT", "/v1/zone", { zone: "UTC" })
      await a.ok(d, "POST", "/v1/schedules", { id, bot: bot!.id, chat, words: goal, at: "2090-01-05T07:00", repeat: { unit: "day", every: 1 }, job: { title: "Look" } })
      await a.ok(d, "POST", `/v1/schedules/${id}/turn`, { what: "try" })
    }
    let task: string | undefined
    await until("the task's end", () => (task = a.db(d).prepare("SELECT chat FROM tasks WHERE ended IS NOT NULL").all().map((x) => x.chat as string).find((x) => !before.has(x))) !== undefined)
    return { said: (await a.messages(d, task!)).filter((m) => m.from === "model").map((m) => m.text).join("\n"), folder: task! }
  }
  const boxes = (d: Device) => a.db(d).prepare("SELECT command ->> 'level' AS level FROM commands").all().map((c) => c.level)

  const own = await byItself(ben, { command: `${write("mine.txt", marker)}; ${show("mine.txt")}` })
  assert.match(own.said, new RegExp(marker))
  const files = fs.globSync("**/mine.txt", { cwd: dir }).map((f) => path.join(dir, f))
  assert.equal(files.length, 1)
  assert.match(fs.readFileSync(files[0]!, "utf8"), new RegExp(marker))

  const outside = path.join(dir, `outside-${randomUUID()}`), db = path.join(a.dir, "server.db"), curl = windows ? "curl.exe" : "curl"
  assert.ok(fs.existsSync(db), fs.readdirSync(a.dir).join())
  const theirs = await byItself(gia, { command: [show(files[0]!), show(db), write(outside, "x"), `${curl} -sS -m 5 ${a.base}/v1/bots`, "echo over"].join("; ") })
  assert.match(theirs.said, /over/)
  for (const what of [marker, "SQLite format", "\"error\""]) assert.ok(!theirs.said.includes(what), theirs.said)
  assert.equal(fs.existsSync(outside), false)
  assert.equal((await fetch(`${a.base}/v1/bots`)).status, 401) // it is there to be reached

  // Asking for a way into the home starts nothing, and asks nobody.
  for (const site of ["127.0.0.1", "localhost", "nas"]) assert.match((await byItself(gia, { command: "echo x", sites: [site] })).said, /Only Fenir's owner can let a command reach/)
  assert.deepEqual([boxes(ben), boxes(gia)], [["contained"], ["contained"]])
  assert.equal(a.db(gia).prepare("SELECT count(*) AS n FROM approvals").get()!.n, 0)
})
