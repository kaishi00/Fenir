// Extra computers: a second runner that a person paired, and tasks whose files go there and come back.
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { openAsks } from "../../runner/src/asks.ts"
import { openCode } from "../../runner/src/code.ts"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { homeFolder, until, windows } from "../../runner/test/helpers.ts"
import { app } from "./app.ts"
import { g, home, write } from "./coding.ts"

const skip = windows && "its commands are for a Unix shell"
const run = (command: string, machine?: string, more: object = {}) => ({ name: "run", input: { command, ...(machine ? { machine } : {}), ...more } })

/** Another computer of Ana's, as it is after `pair` and `run` there. */
async function other(t: TestContext, h: Awaited<ReturnType<typeof home>>, name: string | undefined = "Studio") {
  const { code } = await h.a.ok(h.ana, "POST", "/v1/runners/code", name === undefined ? undefined : { name })
  const r = await fetch(`${h.a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ code, name: "studio.local", platform: process.platform }) }), { runner, secret } = await r.json() as { runner: string; secret: string }
  const at = homeFolder(t), records = openRecords(path.join(at, "records")), kept: string[] = []
  let stop: (() => Promise<void>) | undefined
  const c = {
    /** Versions that had no place to go back to, when files come there the next time. */
    kept, runner, at, work: (task: string) => path.join(at, "jobs", h.ana.space, task, "work"),
    on(): void {
      const closing = new AbortController(), work = openCode({ dir: at }), asks = openAsks({ address: h.a.base, secret, can: { code: async (space, what, how) => ((what as { do: string }).do === "lay" && kept.length ? { late: true, kept: kept.splice(0) } : work.doing(space, what, how)), jobs: openJobs({ dir: at, records, desks: work.desks, clear: work.clear }).doing } })
      const loop = runLoop({ address: h.a.base, secret, records, closing: closing.signal, log: () => {} }).catch(() => {}) // it ends when the computer is removed
      stop = async () => { stop = undefined; closing.abort(); await asks.close(); await work.close(); await loop }
    },
    off: async () => { await stop?.() },
  }
  t.after(c.off)
  c.on()
  return c
}
const connected = (h: Awaited<ReturnType<typeof home>>, runner: string) => until("the other computer", async () => (await h.a.ok(h.ana, "GET", "/v1/runners")).runners.find((r: { id: string }) => r.id === runner)?.connection === "connected")

test("another computer belongs to the person who added it, until they remove it", { tags: ["computers.pair"] }, async (t) => {
  const a = await app(t), ana = a.person("Ana", "owner"), ben = a.person("Ben", "member")
  const { code } = await a.ok(ben, "POST", "/v1/runners/code", { name: "Studio" })
  const { runner } = await a.ok(ben, "POST", "/v1/pair", { code, name: "studio.local", platform: process.platform })
  const names = async (who: typeof ana) => (await a.ok(who, "GET", "/v1/runners")).runners.filter((r: { kind: string }) => r.kind === "remote").map((r: { name: string }) => r.name)
  assert.deepEqual([await names(ben), await names(ana)], [["Studio"], []])
  assert.equal((await a.call(ben, "POST", "/v1/pair", { code, name: "again", platform: process.platform })).status, 403)
  assert.notEqual((await a.call(ana, "DELETE", `/v1/runners/${runner}`)).status, 200)
  assert.deepEqual(await names(ben), ["Studio"])
  await a.ok(ben, "DELETE", `/v1/runners/${runner}`)
  assert.deepEqual(await names(ben), [])
})

describe("a second computer", { skip }, () => {
  test("has the name that its person gave it, which no other has, and runs a chat's commands in a folder of its own", { tags: ["computers.pair", "computers.run"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await connected(h, c.runner)
    assert.equal((await h.a.call(h.ana, "POST", "/v1/runners/code", { name: "studio" })).status, 409)
    assert.equal((await h.a.call(h.ana, "POST", "/v1/runners/code", { name: "a/b" })).status, 409)
    const names = async () => (await h.a.ok(h.ana, "GET", "/v1/runners")).runners.filter((r: { kind: string }) => r.kind === "remote").map((r: { name: string }) => r.name).sort()
    assert.deepEqual(await names(), ["Studio"])
    h.a.ai.next.push(run("echo here > a.txt; pwd", "studio", { give: ["a.txt"] }))
    await h.a.send(h.ana, h.chat, "Go on")
    const { text } = await h.a.answered(h.ana, h.chat)
    assert.match(text, /^exit 0[^]*Given: [^]*a\.txt/)
    assert.ok(fs.existsSync(path.join(c.work(h.chat), "a.txt")) && !fs.existsSync(path.join(h.work(h.chat), "a.txt")))
    assert.deepEqual((await h.cards("command", h.chat)).map((x) => [x.machine, x.boxed]), [["Studio", true]])
    assert.match(JSON.stringify(h.a.ai.asked.at(-1)!.tools), /"enum":\["Studio"\]/)
    await h.a.ok(h.ana, "DELETE", `/v1/runners/${c.runner}`)
    assert.deepEqual(await names(), [])
    h.a.ai.next.push(run("pwd", "Studio"))
    await h.a.send(h.ana, h.chat, "Go on")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /There is no machine of this name/)
  })

  test("with \"Ask first\" each command there is asked about, and a yes for always is for that one and ends when it is removed", { tags: ["computers.run"], timeout: 60_000 }, async (t) => {
    const h = await home(t, { level: "ask" }), c = await other(t, h)
    await connected(h, c.runner)
    h.a.ai.next.push(run("echo one", "Studio"))
    await h.a.send(h.ana, h.chat, "Go on")
    const q = await h.open(h.chat)
    assert.deepEqual([q.of, q.value, q.title.endsWith("wants to run a command on Studio.")], ["command", "echo one\n\nOn Studio.", true])
    await h.say(q, "always")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /one/)
    const bot = (await h.a.bots(h.ana))[0]!.id, allowed = async () => (await h.a.ok(h.ana, "GET", `/v1/bots/${bot}/allowed`)).allowed.length
    assert.equal(await allowed(), 1)
    h.a.ai.next.push(run("echo one", "Studio"))
    await h.a.send(h.ana, h.chat, "Go on")
    assert.match((await h.a.answered(h.ana, h.chat)).text, /one/)
    assert.equal((await h.cards("approval", h.chat)).length, 1, "it was allowed for good")
    for (const [command, machine] of [["echo two", "Studio"], ["echo one", undefined], ["echo one\n\nOn Studio.", undefined]] as const) {
      h.a.ai.next.push(run(command, machine))
      await h.a.send(h.ana, h.chat, "Go on")
      await h.say(await h.open(h.chat), "declined")
      await h.a.answered(h.ana, h.chat)
    }
    await h.a.ok(h.ana, "DELETE", `/v1/runners/${c.runner}`)
    assert.equal(await allowed(), 0)
  })
})

describe("a task's command on a second computer", { skip }, () => {
  test("has the files as they are now, committed or not, and what it changes comes back", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t, { setup: "echo ready > .set-up; echo .set-up >> .git/info/exclude" }), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(write("new.txt", "new\n"), run("git add new.txt && git commit -qm New && echo loose > loose.txt"),
      run("cat tea.txt new.txt loose.txt; echo built > out.txt; rm tea.txt; echo more >> new.txt", "Studio"), run("ls; cat new.txt out.txt; git log --format=%s -1; git status --porcelain"),
      run("ls", "Studio", { give: ["out.txt"] }))
    await h.ended(task)
    const [, , there, here, again] = h.results(task)
    assert.match(there!, /The repository's set-up command hasn't run on that computer: echo ready.*\nChanged there, and now in your copy too: new\.txt, out\.txt, tea\.txt\.\nexit 0\n<outside>\none\ntwo\nnew\nloose/s)
    assert.match(here!, /loose\.txt\nnew\.txt\nout\.txt\nnew\nmore\nbuilt\nNew\n/)
    assert.match(here!, / D tea\.txt/)
    assert.match(again!, /^It changed no files that Git knows of\.\nexit 0\n<outside>\nloose\.txt\nnew\.txt\nout\.txt[^]*Given: [^]*out\.txt/)
    assert.deepEqual((await h.changes(task)).files.map((f) => [f.path, f.how]).sort(), [["loose.txt", "added"], ["new.txt", "added"], ["out.txt", "added"], ["tea.txt", "deleted"]])
    assert.equal(g(h.dir, "status", "--porcelain"), "", "the person's own folder is as it was")
    await h.a.ok(h.ana, "DELETE", `/v1/chats/${task}`)
    await until("its copy to go there too", () => !fs.existsSync(c.work(task)))
  })

  test("goes back to an earlier state there too, when the task's own changes were undone", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(write("new.txt", "new\n"), run("cat new.txt", "Studio"), run("rm new.txt"), run("ls", "Studio"))
    await h.ended(task)
    const all = h.results(task)
    assert.match(all[1]!, /exit 0\n<outside>\nnew/)
    assert.match(all[3]!, /exit 0\n<outside>\ntea\.txt\s*<\/outside>/)
  })

  test("waits while the computer is away, also over a restart, and can be given up", { tags: ["computers.away"], timeout: 90_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    await c.off()
    const task = await h.task(run("echo built > out.txt", "Studio"))
    await until("the command", async () => (await h.cards("command", task)).length === 1)
    assert.match((await h.cards("command", task))[0]!.why!, /^Studio is asleep or away\. This starts when it is back\.$/)
    await h.restart()
    c.kept.push(".git/take-2.kept")
    c.on()
    await until("what it changed", () => fs.existsSync(path.join(h.work(task), "out.txt")))
    assert.equal((await h.cards("command", task))[0]!.state, "ended")
    await h.ended(task)
    assert.match(String(h.a.db(h.ana).prepare("SELECT note FROM trips").get()!.note), /On that computer: [^\n]*is kept as \.git\/take-2\.kept/)
    // Another one that is stopped before it starts goes nowhere.
    await c.off()
    await h.more(task, run("echo no > no.txt", "Studio"))
    await until("the second", async () => (await h.cards("command", task)).length === 2)
    await h.a.ok(h.ana, "POST", `/v1/chats/${task}/commands/${(await h.cards("command", task)).at(-1)!.id}/stop`, {})
    await until("its end", async () => (await h.cards("command", task)).at(-1)!.state === "stopped")
    c.on()
    await h.ended(task)
    assert.ok(!fs.existsSync(path.join(c.work(task), "no.txt")))
  })

  test("brings back what it changed, however often Fenir's own computer was away meanwhile", { tags: ["computers.files"], timeout: 90_000 }, async (t) => {
    // Its clock is moved on below, and no computer may seem gone by that.
    const h = await home(t, { goneAfterMs: 1e9 }), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(run("while [ ! -f go ]; do sleep 0.1; done; rm go; echo built > out.txt", "Studio")), card = async () => (await h.cards("command", task))[0]
    await until("it", async () => (await card())?.state === "running")
    await h.off()
    fs.writeFileSync(path.join(c.work(task), "go"), "")
    await until("its end", async () => (await card())!.state === "ended")
    // Each time it is waited for, that takes a minute.
    const says = async () => /didn't get through so far/.test((await card())!.why ?? "")
    for (let n = 0; n < 150 && !await says(); n++) { h.clock.ahead += 61_000; await new Promise((f) => setTimeout(f, 250)) }
    assert.ok(await says())
    assert.ok(!fs.existsSync(path.join(h.work(task), "out.txt")))
    h.on()
    for (let n = 0; n < 100 && !fs.existsSync(path.join(h.work(task), "out.txt")); n++) { h.clock.ahead += 10_000; await new Promise((f) => setTimeout(f, 250)) }
    await h.ended(task)
    assert.match(h.results(task)[0]!, /now in your copy too: out\.txt\.\nexit 0/)
  })

  test("keeps its task from ending until what it changed is back", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h), trip = (state: string) => h.a.db(h.ana).prepare("UPDATE trips SET state = ?").run(state)
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(run("echo built > out.txt", "Studio"), run("sleep 2"))
    await until("the second", async () => (await h.cards("command", task)).length === 2)
    trip("back")
    await until("the refusal", () => h.results(task).some((x) => x.startsWith("A command of yours hasn't ended")))
    trip("done")
    assert.equal((await h.ended(task)).state, "done")
  })

  test("runs beside others of the task there, which keep what they changed and get what is new", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    // The first is as an app that runs while its tests do: it writes all the time, and sees a file that comes later.
    const app = "echo app > app.txt; while [ ! -f tests.txt ]; do date +%N >> log.txt; sleep 0.02; done; while [ ! -f over.txt ]; do sleep 0.05; done; cat tests.txt > seen.txt; echo more >> app.txt"
    const task = await h.task(run(app, "Studio"))
    await until("it to run there", () => fs.existsSync(path.join(c.work(task), "log.txt")))
    fs.writeFileSync(path.join(h.work(task), "tests.txt"), "tests\n")
    fs.writeFileSync(path.join(h.work(task), "tea.txt"), "here\n")
    await h.more(task, run("cat tea.txt app.txt tests.txt; echo passed > result.txt", "Studio"), run("cat app.txt result.txt; echo over > over.txt", "Studio"), run("sleep 1; ls; cat app.txt seen.txt tea.txt"))
    await h.ended(task)
    const all = h.results(task), at = (words: RegExp) => assert.ok(all.some((x) => words.test(x)), `${words} in ${all.join("\n---\n")}`)
    at(/exit 0\n<outside>\nhere\napp\ntests/)
    at(/exit 0\n<outside>\napp\npassed/)
    for (const [name, text] of [["app.txt", "app\nmore\n"], ["seen.txt", "tests\n"], ["result.txt", "passed\n"], ["tea.txt", "here\n"]] as const) await until(name, () => fs.existsSync(path.join(h.work(task), name)) && fs.readFileSync(path.join(h.work(task), name), "utf8") === text)
  })

  test("brings the files that the person listed for the repository, and no other that Git ignores", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t, {}), c = await other(t, h), big = "0123456789abcdef".repeat(80_000)
    fs.writeFileSync(path.join(h.dir, ".gitignore"), "*.bin\nprivate\n")
    g(h.dir, "add", "."); g(h.dir, "commit", "-qm", "Ignore")
    fs.mkdirSync(path.join(h.dir, "keys"))
    for (const [name, text] of [[".env", "KEY=1\n"], ["keys/big.bin", big], ["empty", ""], ["private", "no\n"], ["../secret", "no\n"]] as const) fs.writeFileSync(path.join(h.dir, name), text)
    await h.add({ files: [".env", "keys/big.bin", "empty", "gone"] })
    await connected(h, c.runner)
    const task = await h.task(run("cat .env; wc -c < keys/big.bin; ls -A; git status --porcelain; echo KEY=2 > .env; echo built > out.txt", "Studio"), run("cat .env", "Studio"), run("cat .env out.txt"))
    await h.ended(task)
    const [first, second, here] = h.results(task)
    assert.match(first!, /These came along, though they aren't in Git: \.env, keys\/big\.bin, empty\.\nChanged there, and now in your copy too: out\.txt\.\nexit 0\n<outside>\nKEY=1\n\s*1280000\n/)
    assert.doesNotMatch(first!, /private|secret|\?\?/)
    assert.match(second!, /exit 0\n<outside>\nKEY=2/, "what a command changed there stays there")
    assert.match(here!, /KEY=1\nbuilt/)
    assert.deepEqual((await h.changes(task)).files.map((f) => f.path), ["out.txt"])
    assert.deepEqual(fs.readdirSync(path.dirname(c.work(task))).filter((x) => x.startsWith("listed")), [], "nothing is left beside the copy")
    assert.equal(JSON.stringify(h.a.db(h.ana).prepare("SELECT * FROM trips").all()).includes("KEY="), false)
  })

  test("begins with what is here when it gets there, not when it was asked for", { tags: ["computers.files", "computers.away"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    await c.off()
    const task = await h.task(run("cat tea.txt", "Studio"))
    await until("the command", async () => (await h.cards("command", task)).length === 1)
    fs.writeFileSync(path.join(h.work(task), "tea.txt"), "newer\n")
    c.on()
    await h.ended(task)
    assert.match(h.results(task)[0]!, /exit 0\n<outside>\nnewer/)
  })

  test("keeps what another one changed there that ends while its files have to wait", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(run("echo first > first.txt; while [ ! -f go ]; do sleep 0.05; done; rm go; echo last >> first.txt", "Studio"))
    await until("it to run there", () => fs.existsSync(path.join(c.work(task), "first.txt")))
    h.late.times = 3
    h.late.kept = [".git/take-1.kept"]
    await h.more(task, run("cat first.txt", "Studio"))
    await until("the wait", () => h.late.times < 3)
    fs.writeFileSync(path.join(c.work(task), "go"), "")
    await h.ended(task)
    assert.equal(h.late.times, 0)
    assert.ok(h.a.db(h.ana).prepare("SELECT note FROM trips").all().some((x) => /is kept as \.git\/take-1\.kept/.test(String(x.note))))
    assert.ok(h.results(task).some((x) => /exit 0\n<outside>\nfirst\nlast/.test(x)), h.results(task).join("\n---\n"))
    await until("it here", () => fs.existsSync(path.join(h.work(task), "first.txt")) && fs.readFileSync(path.join(h.work(task), "first.txt"), "utf8") === "first\nlast\n")
  })

  test("brings nothing back any more once that was stopped", { tags: ["computers.files", "computers.away"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h)
    await h.add()
    await connected(h, c.runner)
    h.late.times = 1000
    const task = await h.task(run("echo built > out.txt", "Studio")), card = async () => (await h.cards("command", task))[0]
    await until("the wait", () => h.late.times < 1000)
    await h.a.ok(h.ana, "POST", `/v1/chats/${task}/commands/${(await card())!.id}/stop`, {})
    h.late.times = 0
    await h.ended(task)
    assert.match(h.results(task)[0]!, /^This was stopped while what it changed in files was on its way back\. What of it is not in your copy is still on that computer, and comes with the next command there\./)
    assert.ok(!fs.existsSync(path.join(h.work(task), "out.txt")) && fs.existsSync(path.join(c.work(task), "out.txt")))
    // Nobody waits for it, and it isn't lost either.
    fs.writeFileSync(path.join(h.work(task), "tea.txt"), "here\n")
    await h.more(task, run("cat out.txt tea.txt", "Studio"))
    await until("the next one", () => h.results(task).some((x) => /exit 0\n<outside>\nbuilt\nhere/.test(x)))
    assert.equal(fs.readFileSync(path.join(h.work(task), "out.txt"), "utf8"), "built\n")
  })

  test("a stop in the moment in which the command ended counts, and one after a break says that nobody knows which files came", { tags: ["computers.files", "computers.away"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h), trip = () => h.a.db(h.ana).prepare("SELECT state, stop, behind, note FROM trips ORDER BY rowid DESC LIMIT 1").get()!
    await h.add()
    await connected(h, c.runner)
    h.late.times = 1000
    h.late.files = ["half.txt"]
    const task = await h.task(run("echo built > out.txt", "Studio")), stop = async () => h.a.ok(h.ana, "POST", `/v1/chats/${task}/commands/${(await h.cards("command", task)).at(-1)!.id}/stop`, {})
    await until("the wait", () => h.late.times < 1000)
    // Nothing is under way any more that could say how it ended.
    await h.off()
    await new Promise((f) => setTimeout(f, 500))
    // As if the server had been stopped while files were put in place, before it knew that the command ended.
    h.a.db(h.ana).prepare("UPDATE trips SET state = 'there', taking = 1").run()
    await stop()
    assert.equal(trip().stop, 1)
    await h.restart()
    await until("its end", () => trip().state === "done")
    assert.equal(trip().behind, 1)
    assert.match(String(trip().note), /now in your copy[^\n]*half\.txt/)
    assert.match(String(trip().note), /may have come into your copy before, and nobody knows which/)
  })

  test("files that were put in place in a moment nobody heard the end of come all the same, and it says so", { tags: ["computers.files", "computers.away"], timeout: 60_000 }, async (t) => {
    const h = await home(t), c = await other(t, h), trip = () => h.a.db(h.ana).prepare("SELECT state, taking, note FROM trips ORDER BY rowid DESC LIMIT 1").get()!
    await h.add()
    await connected(h, c.runner)
    h.late.times = 1000
    await h.task(run("echo built > out.txt", "Studio"))
    await until("the wait", () => h.late.times < 1000)
    await c.off()
    await h.restart(() => { h.late.times = 0; h.a.db(h.ana).prepare("UPDATE trips SET taking = 1").run() })
    c.on()
    await until("its end", () => trip().state === "done")
    assert.equal(trip().taking, 0)
    assert.match(String(trip().note), /nobody knows which[^]*out\.txt/)
  })

  test("doesn't write over what was changed in the same places here meanwhile", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
    const h = await home(t, { level: "contained" }), c = await other(t, h), go = path.join(c.at, "jobs")
    await h.add()
    await connected(h, c.runner)
    const task = await h.task(run("while [ ! -f go ]; do sleep 0.1; done; rm go; echo there > tea.txt; echo new > other.txt", "Studio"), run("cat tea.txt other.txt", "Studio"))
    await until("it to run there", async () => (await h.cards("command", task))[0]?.state === "running")
    fs.writeFileSync(path.join(h.work(task), "tea.txt"), "here\n")
    fs.writeFileSync(path.join(go, h.ana.space, task, "work", "go"), "")
    await h.ended(task)
    const [first, second] = h.results(task), commit = /now in your copy too: other\.txt\. The same places were changed here meanwhile, so these weren't written over: tea\.txt\. The other version is in your copy as the commit ([0-9a-f]{12})\./.exec(first!)?.[1]
    assert.ok(commit, first)
    assert.match(second!, /exit 0\n<outside>\nhere\nnew/, "the next one there has what is here")
    assert.equal(g(h.work(task), "show", `${commit}:tea.txt`), "there", "and nothing that the first one did is lost")
    assert.equal(fs.readFileSync(path.join(h.work(task), "tea.txt"), "utf8"), "here\n")
  })
})
