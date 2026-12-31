// The server's own computer, with real processes.
import assert from "node:assert/strict"
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { tools } from "../../runner/test/contained.ts"
import { folder, kill, lines, running, until, windows } from "../../runner/test/helpers.ts"

const main = path.join(import.meta.dirname, "..", "src", "main.ts")
const pause = (seconds: number) => (windows ? `Start-Sleep ${seconds}` : `sleep ${seconds}`)
const count = windows ? "Add-Content tally x" : "echo x >> tally"

async function home(t: TestContext, ...first: string[]) {
  const dir = path.join(folder(t), "server"), runner = path.join(dir, "runner")
  fs.mkdirSync(runner, { recursive: true })
  fs.writeFileSync(path.join(runner, "settings.json"), JSON.stringify({ readable: tools }))
  let p: ChildProcess | undefined, base = "", log = "", key = ""
  const h = {
    dir, space: "", log: () => log,
    get server() { return p! },
    get base() { return base },
    async start(more: string[] = first): Promise<void> {
      let out = ""
      const mine = p = spawn(process.execPath, [main, "serve", "--dir", dir, "--port", "0", "--no-downloads", ...more], { stdio: ["ignore", "pipe", "pipe"] })
      for (const s of [mine.stdout, mine.stderr]) s.on("data", (d) => { out += d; log += d })
      await until("the server", () => { assert.equal(mine.exitCode, null, out); return /Listening on \S+\s/.test(out) })
      base = /Listening on (\S+)/.exec(out)![1]!
    },
    async call(method: string, at: string, body?: unknown, as = key): Promise<{ status: number; body: any }> {
      const r = await fetch(base + at, { method, headers: { connection: "close", ...(as ? { authorization: `Bearer ${as}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: r.status, body: await r.json() }
    },
    async ok(method: string, at: string, body?: unknown): Promise<any> {
      const r = await h.call(method, at, body)
      assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(r.body)}\n${log}`)
      return r.body
    },
    runners: async () => (await h.ok("GET", "/v1/runners")).runners as { id: string; kind: string; connection: string }[],
    /** Names no computer. */
    queue: async (command: string): Promise<string> => (await h.ok("POST", `/v1/spaces/${h.space}/commands`, { job: "j1", command, shell: windows ? "powershell" : "bash", level: "contained", hosts: [], timeoutMs: 120_000 })).id,
    async state(id: string, state: string): Promise<any> {
      let v: any
      await until(`${id} to be ${state}\n${log}`, async () => (v = await h.ok("GET", `/v1/spaces/${h.space}/commands/${id}`)).state === state, 120_000)
      return v
    },
    tally: () => lines(path.join(runner, "jobs", h.space, "j1", "work", "tally")).length,
  }
  t.after(async () => { if (p && p.exitCode === null && p.signalCode === null) await kill(p) })
  await h.start()
  key = (await h.ok("POST", "/v1/set-up", { code: /code: (\S+)/.exec(log)![1], name: "Ana", password: "Ana's own password", device: "x", keep: "secret" })).secret
  h.space = (await h.ok("GET", "/v1/me")).space
  return h
}

describe("the server's own computer", { concurrency: 2 }, () => {
  test("it runs the owner's command right after set-up, and signing in adds no computer", { tags: ["work.local"] }, async (t) => {
    const h = await home(t), v = await h.state(await h.queue("echo hello"), "settled")
    assert.deepEqual([v.outcome, v.output.head.trim()], [{ kind: "ended", exitCode: 0 }, "hello"])
    const before = await h.runners()
    assert.deepEqual(before.map((r) => [r.kind, r.connection]), [["local", "connected"]])
    await h.ok("POST", "/v1/sign-in", { name: "Ana", password: "Ana's own password", device: "A phone", keep: "secret" })
    assert.deepEqual((await h.runners()).map((r) => r.id), before.map((r) => r.id))
    // What it runs can't read what the server saves. Without containment it could, since the two have one account here.
    const { id } = await h.ok("POST", `/v1/spaces/${h.space}/commands`, { job: "j1", command: "echo x", shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 60_000 })
    assert.match((await h.state(id, "settled")).outcome.why, /same account/)
    const seen = await h.state(await h.queue(`${windows ? "Get-Content" : "cat"} '${path.join(h.dir, "server.db")}'`), "settled")
    assert.notDeepEqual(seen.outcome, { kind: "ended", exitCode: 0 })
  })

  test("a command that runs while the server is killed and comes back runs once, and its result arrives", { tags: ["work.local", "work.recover.result-arrives"] }, async (t) => {
    const h = await home(t), id = await h.queue(`${count}\n${pause(5)}`)
    await h.state(id, "running")
    await until("the command's first line", () => h.tally() === 1)
    const [before] = await h.runners()
    await kill(h.server)
    await h.start()
    assert.deepEqual((await h.state(id, "settled")).outcome, { kind: "ended", exitCode: 0 })
    assert.equal(h.tally(), 1)
    assert.deepEqual((await h.runners()).map((r) => r.id), [before!.id])
  })

  test("its runner is started again when it ends, and ends with the server", { skip: windows && "it looks for the process by its command line" }, async (t) => {
    const h = await home(t)
    await h.state(await h.queue("true"), "settled")
    const find = () => execFileSync("ps", ["-ww", "-eo", "pid=,args="], { encoding: "utf8" }).split("\n").filter((l) => l.includes(`run --dir ${path.join(h.dir, "runner")}`)).map((l) => Number.parseInt(l))
    const [first, ...others] = find()
    assert.deepEqual([first !== undefined, others], [true, []])
    process.kill(first!, "SIGKILL")
    assert.deepEqual((await h.state(await h.queue("true"), "settled")).outcome, { kind: "ended", exitCode: 0 })
    const [second] = find()
    assert.notEqual(second, first)
    const ended = once(h.server, "exit")
    h.server.kill("SIGTERM")
    assert.deepEqual(await ended, [0, null])
    await until("the runner to end", () => !running(second!))
  })

  test("before it is removed, a command that still runs is ended, with all that it started", { skip: windows && "windows-owner.ps1 tries it there" }, async (t) => {
    const h = await home(t), id = await h.queue("sleep 986 & sleep 986"), at = path.join(h.dir, "runner")
    await h.state(id, "running")
    await kill(h.server)
    execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "..", "runner", "src", "main.ts"), "leave", "--dir", at])
    const left = execFileSync("ps", ["-ww", "-eo", "args="], { encoding: "utf8" }).split("\n").filter((l) => l.startsWith("sleep 986"))
    assert.deepEqual(left, [])
    await h.start()
    assert.equal((await h.state(id, "settled")).outcome.kind, "stopped")
  })

  test("one that ran commands before refuses them at once with --no-runner, and runs them again without it", async (t) => {
    const h = await home(t), ask = { job: "j1", command: "echo x", shell: windows ? "powershell" : "bash", level: "contained", hosts: [], timeoutMs: 60_000 }
    const [here] = await h.runners()
    await kill(h.server)
    await h.start(["--no-runner"])
    for (const more of [{}, { runner: here!.id }]) assert.equal((await h.call("POST", `/v1/spaces/${h.space}/commands`, { ...ask, ...more })).status, 409)
    await kill(h.server)
    await h.start()
    assert.deepEqual((await h.state(await h.queue("echo x"), "settled")).outcome, { kind: "ended", exitCode: 0 })
  })

  test("in a machine without a network, everyone else's commands have one line to the server and to the filter outside", { skip: process.platform !== "linux" && "a Linux machine", tags: ["work.household", "work.home-closed"] }, async (t) => {
    const h = await home(t, "--gone-after", "4"), at = path.join(path.dirname(h.dir), "household")
    const { code } = await h.ok("POST", "/v1/invites", { name: "Ben", role: "member" })
    const ben = (await h.ok("POST", "/v1/join", { code, password: "Ben's own password", device: "x", keep: "secret" })).secret, { space } = (await h.call("GET", "/v1/me", undefined, ben)).body
    fs.mkdirSync(at)
    fs.writeFileSync(path.join(at, "settings.json"), JSON.stringify({ readable: tools }))
    // Closed off from the network, as the machine is. The way in and out is what it reads and prints.
    const runner = path.join(import.meta.dirname, "..", "..", "runner", "src", "main.ts"), stopped = path.join(path.dirname(h.dir), "stopped")
    fs.writeFileSync(path.join(h.dir, "household.json"), JSON.stringify({ version: "1", make: ["sh", "-c", "sleep 2"], start: ["bwrap", "--dev-bind", "/", "/", "--unshare-net", "--die-with-parent", process.execPath, runner, "run", "--line", "--dir", at], stop: ["touch", stopped] }))
    await kill(h.server)
    await h.start()
    const run = async (command: string, hosts: string[] = []) => {
      const { status, body } = await h.call("POST", `/v1/spaces/${space}/commands`, { job: "j1", command, shell: "bash", level: "contained", hosts, timeoutMs: 60_000 }, ben)
      assert.equal(status, 200, JSON.stringify(body))
      let v: any
      await until(`Ben's command\n${h.log()}`, async () => (v = (await h.call("GET", `/v1/spaces/${space}/commands/${body.id}`, undefined, ben)).body).state === "settled", 60_000)
      return v
    }
    const v = await run("echo hello")
    assert.deepEqual([v.outcome, v.output.head.trim()], [{ kind: "ended", exitCode: 0 }, "hello"])
    // It got as far as the filter, which is outside, and no further. No such site exists.
    assert.match((await run("curl -s -m 20 http://nothing.invalid/", ["nothing.invalid"])).output.head, /inside the home, or there is none/)
    // It breaks down in the middle of a command. Another is started by itself, which says that nobody knows how it went.
    const broken = run("touch here; sleep 300")
    await until("the command", () => fs.existsSync(path.join(at, "jobs", space, "j1", "work", "here")))
    fs.rmSync(stopped, { force: true })
    execFileSync("pkill", ["-9", "-f", "--", `--line --dir ${at}`])
    execFileSync("pkill", ["-9", "-f", `holder.ts ${at}`])
    assert.equal((await broken).outcome.kind, "unknown")
    assert.ok(fs.existsSync(stopped))
    const ended = once(h.server, "exit")
    fs.rmSync(stopped)
    h.server.kill("SIGTERM")
    await ended
    await until("the machine to be stopped", () => fs.existsSync(stopped))
  })

  for (const [fails, end] of [["that fails", "exit 1"], ["it can't be noted", "mkdir household-made"]] as const) test(`a command for the household says why it waits while its machine is made, and when ${fails}`, { skip: process.platform !== "linux" && "the machine's stand-in needs Linux", tags: ["work.household"] }, async (t) => {
    const h = await home(t), { code } = await h.ok("POST", "/v1/invites", { name: "Ben", role: "member" }), go = path.join(path.dirname(h.dir), "go")
    const ben = (await h.ok("POST", "/v1/join", { code, password: "Ben's own password", device: "x", keep: "secret" })).secret, { space } = (await h.call("GET", "/v1/me", undefined, ben)).body
    fs.writeFileSync(path.join(h.dir, "household.json"), JSON.stringify({ version: "1", make: ["sh", "-c", `until [ -e '${go}' ]; do sleep 0.1; done; cd '${h.dir}'; ${end}`], start: ["false"] }))
    await kill(h.server)
    await h.start()
    const { body } = await h.call("POST", `/v1/spaces/${space}/commands`, { job: "j1", command: "echo x", shell: "bash", level: "contained", hosts: [], timeoutMs: 60_000 }, ben)
    const says = (what: RegExp) => until(String(what), async () => what.test((await h.call("GET", `/v1/spaces/${space}/commands/${body.id}`, undefined, ben)).body.waiting))
    await says(/getting this computer ready for the household\. The first time takes some minutes/)
    fs.writeFileSync(go, "")
    await says(/couldn't be made ready.*tries again/)
    assert.ok(!fs.statSync(path.join(h.dir, "household-made"), { throwIfNoEntry: false })?.isFile())
  })

  test("everyone else's commands go to a runner that is only there while someone needs it", { tags: ["work.household"] }, async (t) => {
    const h = await home(t, "--gone-after", "4"), wanted = path.join(h.dir, "household-wanted"), at = path.join(path.dirname(h.dir), "household")
    const { code } = await h.ok("POST", "/v1/invites", { name: "Ben", role: "member" })
    const ben = (await h.ok("POST", "/v1/join", { code, password: "Ben's own password", device: "x", keep: "secret" })).secret
    const { space } = (await h.call("GET", "/v1/me", undefined, ben)).body
    const see = async (id: string) => (await h.call("GET", `/v1/spaces/${space}/commands/${id}`, undefined, ben)).body
    const ask = (more = {}) => h.call("POST", `/v1/spaces/${space}/commands`, { job: "j1", command: "echo hello", shell: windows ? "powershell" : "bash", level: "contained", hosts: [], timeoutMs: 60_000, ...more }, ben)
    // Installed under the owner's account, there is no such runner, and nothing else takes its place.
    assert.equal((await ask()).status, 409)

    const secret = execFileSync(process.execPath, [main, "local-runner", "household", "--dir", h.dir], { encoding: "utf8" }).trim()
    fs.mkdirSync(at)
    fs.writeFileSync(path.join(at, "settings.json"), JSON.stringify({ readable: tools }))
    await kill(h.server)
    await h.start()
    assert.ok(!fs.existsSync(wanted))
    fs.writeFileSync(path.join(at, "identity.json"), JSON.stringify({ address: h.base, secret, server: h.dir, containedOnly: true, idleMs: 1000 }))
    assert.equal((await ask({ level: "trusted" })).status, 409)
    assert.ok(!fs.existsSync(wanted))
    for (const _ of [1, 2]) {
      const { id } = (await ask()).body
      assert.ok(fs.existsSync(wanted))
      const runner = spawn(process.execPath, [path.join(import.meta.dirname, "..", "..", "runner", "src", "main.ts"), "run", "--dir", at], { stdio: "ignore" }), ended = once(runner, "exit")
      t.after(() => { runner.kill("SIGKILL") })
      let v: any
      await until("Ben's command", async () => (v = await see(id)).state === "settled", 120_000)
      assert.deepEqual([v.outcome, v.output.head.trim()], [{ kind: "ended", exitCode: 0 }, "hello"])
      // With nothing left to do it ends by itself, and the file is gone, so nothing starts it again.
      assert.deepEqual(await ended, [0, null])
      assert.ok(!fs.existsSync(wanted))
    }
    // One that was asked for before the server stopped is still wanted when it is back.
    const { id } = (await ask()).body
    await kill(h.server)
    fs.rmSync(wanted)
    await h.start()
    await until("the file", () => fs.existsSync(wanted)) // written just after it says that it listens
    assert.equal((await see(id)).waiting, "This starts in a moment.")
  })

  test("--no-runner leaves it out", async (t) => {
    const h = await home(t, "--no-runner")
    assert.deepEqual(await h.runners(), [])
    assert.equal((await h.call("POST", `/v1/spaces/${h.space}/commands`, { job: "j1", command: "echo x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })).status, 409)
  })
})
