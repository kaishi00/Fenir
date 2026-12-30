// The server's own computer, with real processes.
import assert from "node:assert/strict"
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { tools } from "../../runner/test/contained.ts"
import { folder, kill, lines, running, until, windows } from "../../runner/test/helpers.ts"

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
    async start(more: string[] = first): Promise<void> {
      let out = ""
      const mine = p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", dir, "--port", "0", "--no-downloads", ...more], { stdio: ["ignore", "pipe", "pipe"] })
      for (const s of [mine.stdout, mine.stderr]) s.on("data", (d) => { out += d; log += d })
      await until("the server", () => { assert.equal(mine.exitCode, null, out); return /Listening on \S+\s/.test(out) })
      base = /Listening on (\S+)/.exec(out)![1]!
    },
    async call(method: string, at: string, body?: unknown): Promise<{ status: number; body: any }> {
      const r = await fetch(base + at, { method, headers: { connection: "close", ...(key ? { authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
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
    // What it runs can't read what the server saves.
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

  test("--no-runner leaves it out", async (t) => {
    const h = await home(t, "--no-runner")
    assert.deepEqual(await h.runners(), [])
    assert.equal((await h.call("POST", `/v1/spaces/${h.space}/commands`, { job: "j1", command: "echo x", shell: "bash", level: "contained", hosts: [], timeoutMs: 1000 })).status, 409)
  })
})
