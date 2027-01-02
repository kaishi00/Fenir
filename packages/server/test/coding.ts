// A household with a repository, and the runner that works in it on Fenir's own computer. For the tests of tasks that change code.
import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type { TestContext } from "node:test"
import type { Bot, Changes, Did, Task } from "@fenir/protocol"
import { openAsks } from "../../runner/src/asks.ts"
import { openCode } from "../../runner/src/code.ts"
import { openJobs } from "../../runner/src/jobs.ts"
import { runLoop } from "../../runner/src/loop.ts"
import { openRecords } from "../../runner/src/records.ts"
import { homeFolder, until } from "../../runner/test/helpers.ts"
import { openPairing } from "../src/pairing.ts"
import type { Role } from "../src/storage.ts"
import { app } from "./app.ts"

export type Card<K extends Did["kind"]> = Extract<Did, { kind: K }>
export const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@example.org", "-c", "commit.gpgSign=false", ...args], { cwd, encoding: "utf8" }).trim()
export const day = 24 * 3600_000

export type Step = { name: string; input: Record<string, unknown> }
export async function home(t: TestContext, o: { level?: Bot["commands"]; role?: Role; setup?: string; files?: string[]; /** Its computer takes folders from a member too. */ folders?: boolean; /** When it first looks again for a newest state that it couldn't have. */ newestAgainMs?: number; goneAfterMs?: number } = {}) {
  const { level = "contained", role = "owner" } = o, clock = { ahead: 0 }, a = await app(t, { memory: true, dir: homeFolder(t), now: () => Date.now() + clock.ahead, ...(o.newestAgainMs === undefined ? {} : { newestAgainMs: o.newestAgainMs }), ...(o.goneAfterMs === undefined ? {} : { goneAfterMs: o.goneAfterMs }) }), ana = a.person("Ana", role), chat = await a.chat(ana)
  const kind = role === "owner" ? "local" : "household", pairing = openPairing(a.server), secret = pairing.handOver(kind)
  pairing.local(ana.person, "home", process.platform, kind)
  const at = homeFolder(t), dir = path.join(homeFolder(t), "kitchen"), { ask } = a.ai
  a.db(ana).prepare("UPDATE bots SET commands = ?").run(level)
  /** So often it says that what comes back has to wait, since its files change just then. */
  const late = { times: 0, files: [] as string[], kept: [] as string[] }
  let stop = async () => {}
  function runs(): void {
    const closing = new AbortController(), code = openCode({ dir: at, shared: role !== "owner" && !o.folders }), records = openRecords(path.join(at, "records")), asks = openAsks({ address: a.base, secret, can: { code: async (space, what, how) => ((what as { do: string }).do === "take" && late.times > 0 ? (late.times--, { late: true, files: late.files.splice(0), more: 0, kept: late.kept.splice(0) }) : code.doing(space, what, how)), jobs: openJobs({ dir: at, records, clear: code.clear }).doing } })
    const loop = runLoop({ address: a.base, secret, records, closing: closing.signal, log: () => {} })
    stop = async () => { closing.abort(); await asks.close(); await code.close(); await loop }
  }
  runs()
  t.after(() => stop())
  /** What the model of a task does next, in this order. */
  const steps: Step[] = []
  a.ai.ask = async (r) => {
    await new Promise((f) => setTimeout(f, 20))
    const step = r.system.includes("# The task") && r.tools.length ? steps.shift() : undefined
    if (!step) return ask(r)
    a.ai.asked.push(r)
    return { text: "", calls: [{ id: `s${a.ai.asked.length}`, ...step }], tokens: { input: 20, output: 5, cached: 0 }, cut: false, kept: "{}" }
  }
  fs.mkdirSync(dir)
  g(dir, "init", "-q", "-b", "main")
  fs.writeFileSync(path.join(dir, "tea.txt"), "one\ntwo\n")
  g(dir, "add", ".")
  g(dir, "commit", "-q", "-m", "Begin")
  const id = randomUUID()
  const h = {
    a, ana, chat, at, dir, clock, steps, repository: id,
    add: async (more: object = {}) => (await a.ok(ana, "POST", "/v1/repositories", { id, folder: dir, setup: o.setup ?? "", files: o.files ?? [], ...more })).repository,
    /** A task whose model calls these, one after the other, and then says that it is done. */
    task: async (...calls: Step[]): Promise<string> => { steps.push(...calls); const task = randomUUID(); await a.ok(ana, "POST", "/v1/tasks", { id: task, from: chat, goal: "Say hello", title: "More tea", repository: id }); return task },
    of: async (task: string): Promise<Task> => (await a.ok(ana, "GET", `/v1/chats/${task}`)).chat.task,
    ended: async (task: string): Promise<Task> => { await until("its end", async () => ["done", "partly", "failed", "stopped"].includes((await h.of(task)).state)); return h.of(task) },
    more: async (task: string, ...calls: Step[]) => { steps.push(...calls); await a.send(ana, task, "Go on") },
    results: (task: string) => a.db(ana).prepare("SELECT p.result FROM parts p JOIN messages m ON m.id = p.message WHERE m.chat = ? AND p.call IS NOT NULL ORDER BY m.created, p.nr").all(task).map((r) => String(r.result)),
    cards: async <K extends Did["kind"]>(kind: K, of: string) => (await a.messages(ana, of)).flatMap((m) => (m.from === "model" ? m.did ?? [] : [])).filter((d): d is Card<K> => d.kind === kind),
    open: async (of: string): Promise<Card<"approval">> => { let q: Card<"approval"> | undefined; await until("the question", async () => (q = (await h.cards("approval", of)).findLast((x) => x.answer === "open")) !== undefined); return q! },
    say: (q: Card<"approval">, answer: string) => a.ok(ana, "POST", `/v1/approvals/${q.id}`, { answer }),
    changes: async (task: string): Promise<Changes> => (await a.ok(ana, "GET", `/v1/tasks/${task}/changes`)).changes,
    hand: async (task: string, how: string, now: string | null) => a.call(ana, "POST", `/v1/tasks/${task}/changes`, { how, now }),
    work: (task: string) => path.join(at, "jobs", ana.space, task, "work"),
    late,
    /** Fenir's own computer goes away. */
    async off() { await stop() },
    on() { runs() },
    async restart(before = () => {}) { await a.stop(); await a.start(); await stop(); before(); runs() },
  }
  return h
}
export const write = (file: string, text: string) => ({ name: "write_file", input: { path: file, text } })

/** Another computer of Ana's, as it is after `pair` and `run` there. */
export async function other(t: TestContext, h: Awaited<ReturnType<typeof home>>, name: string | undefined = "Studio") {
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
export const connected = (h: Awaited<ReturnType<typeof home>>, runner: string) => until("the other computer", async () => (await h.a.ok(h.ana, "GET", "/v1/runners")).runners.find((r: { id: string }) => r.id === runner)?.connection === "connected")
