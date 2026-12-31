// A server and a runner as real processes, with a line between them that can be cut.
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import type { TestContext } from "node:test"
import { folder, kill, pausing, until, windows, type Point } from "../../runner/test/helpers.ts"
import type { View } from "../src/commands.ts"

const src = (pkg: string) => path.join(import.meta.dirname, "..", "..", pkg, "src", "main.ts")

export async function rig(t: TestContext) {
  const dir = folder(t)
  const serverDir = path.join(dir, "server"), runnerDir = path.join(dir, "r")
  let key = ""
  const live: { server?: ChildProcess; runner?: ChildProcess } = {}
  const killed = new Set<string>()
  let port = 0, shut: Promise<unknown> | undefined
  let log = ""

  const line = { cut: false, open: new Set<net.Socket>() }
  const proxy = net.createServer((a) => {
    if (line.cut) return a.destroy()
    const b = net.connect(port, "127.0.0.1")
    for (const [x, y] of [[a, b], [b, a]] as const) {
      line.open.add(x)
      x.on("error", () => {})
      x.on("close", () => { line.open.delete(x); y.destroy() })
      x.pipe(y)
    }
  })
  proxy.listen(0, "127.0.0.1")
  await once(proxy, "listening")
  const address = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`

  async function start(name: "server" | "runner", args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const p = spawn(process.execPath, [src(name), ...args], { env, stdio: ["ignore", "pipe", "pipe", "ipc"] })
    live[name] = p
    let out = ""
    for (const s of [p.stdout!, p.stderr!]) s.on("data", (d) => { out += d; log += `[${name}] ${d}` })
    await until(`the ${name}`, () => { if (p.exitCode !== null) throw new Error(log); return /Listening|Running/.test(out) })
    if (name === "server") port = Number(/:(\d+)\s/.exec(out)![1])
    return p
  }

  const r = {
    dir, address,
    tally: path.join(dir, "tally"),
    log: () => log,
    startServer: () => start("server", ["serve", "--dir", serverDir, "--port", String(port), "--no-downloads", "--no-runner", "--gone-after", "4"], process.env),
    /** The server hears of a shutdown a moment before the runner has ended, and two can't use one folder. */
    async startRunner(point?: Point) { await shut; return start("runner", ["run", "--dir", runnerDir], pausing(point)) },
    killServer: () => kill(live.server!),
    killRunner: () => kill(live.runner!),
    async shutRunner() {
      shut = once(live.runner!, "close")
      live.runner!.send("shutdown")
      await shut
    },
    cut() { line.cut = true; for (const s of line.open) s.destroy() },
    mend() { line.cut = false },
    async api(method: string, at: string, body?: unknown): Promise<any> {
      const res = await fetch(`http://127.0.0.1:${port}${at}`, { method, signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${key}`, connection: "close" }, ...(body ? { body: JSON.stringify(body) } : {}) })
      const answer = await res.json()
      assert.ok(res.ok, `${method} ${at}: ${res.status} ${JSON.stringify(answer)}`)
      return answer
    },
    async queue(command: string): Promise<string> {
      return (await r.api("POST", `/v1/spaces/${r.space}/commands`, { runner: r.runner, job: "j1", command, shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 120_000 })).id
    },
    view: (id: string): Promise<View> => r.api("GET", `/v1/spaces/${r.space}/commands/${id}`),
    state: (id: string, state: string) => until(`${id} to be ${state}\n${log}`, async () => (await r.view(id)).state === state),
    records: path.join(runnerDir, "records"),
    record: (id: string) => path.join(runnerDir, "records", id),
    has: (id: string, name: string) => until(`${name} of ${id}\n${log}`, () => fs.existsSync(path.join(r.record(id), name))),
    holderPid: (id: string) => Number(fs.readFileSync(path.join(r.record(id), "holder.pid"), "utf8")),
    /** Leaves one that has ended alone: its number can belong to another program by now, above all on Windows. */
    async killHolder(id: string) {
      // One that a test froze never ends by itself, also when its command was settled without it.
      const has = (name: string) => fs.existsSync(path.join(r.record(id), name))
      if (has("end.json") && !has("paused")) return
      const holder = `${id} ${r.holderPid(id)}`
      if (killed.has(holder)) return
      killed.add(holder)
      try { process.kill(r.holderPid(id), "SIGKILL") } catch { /* it had ended */ }
    },
    space: "", runner: "",
  }
  t.after(async () => {
    for (const p of Object.values(live)) if (p.exitCode === null && p.signalCode === null) await kill(p)
    for (const s of line.open) s.destroy()
    proxy.close()
    // Nothing that a test left behind may outlive it.
    if (fs.existsSync(r.records)) for (const id of fs.readdirSync(r.records)) if (fs.existsSync(path.join(r.record(id), "holder.pid"))) await r.killHolder(id)
  })

  await r.startServer()
  const setUp = { code: /Set-up code: (\S+)/.exec(log)![1], name: "Ana", password: "Ana's own password", device: "Test", keep: "secret" }
  key = (await r.api("POST", "/v1/set-up", setUp)).secret
  const { code } = await r.api("POST", "/v1/runners/code")
  await execute([src("runner"), "pair", address, code, "--dir", runnerDir])
  r.space = (await r.api("GET", "/v1/me")).space
  r.runner = (await r.api("GET", "/v1/runners")).runners[0].id
  return r
}

/** Not execFileSync: the proxy in this process has to answer meanwhile. */
async function execute(args: string[]): Promise<void> {
  const p = spawn(process.execPath, args, { stdio: "inherit" })
  const [code] = await once(p, "close")
  assert.equal(code, 0)
}
