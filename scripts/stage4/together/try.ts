// One job, done one way, on a server of its own with a person who was made up for it, and what came of it.
import { randomUUID } from "node:crypto"
import type { TestContext } from "node:test"
import type { Asker } from "../../../packages/engine/src/types.ts"
import { app } from "../../../packages/server/test/app.ts"
import type { Call, Check, Job } from "./jobs.ts"

/** "free": the bot hears nothing of tasks, and decides itself. */
export type Way = "one" | "group" | "free"
export type Result = {
  model: string; job: string; way: Way; n: number; right: boolean; checks: Check[]; problem?: string
  /** Seconds until the last word, without `settle`. `handed`: from when the last task ended to when the bot went on, in milliseconds. */
  seconds: number; handed: number | null
  tasks: number; helpers: number; requests: number; input: number; cached: number; output: number
  /** How often the person had to write after the first message, without what the job itself has them say. */
  stepped: number
  /** What tasks told or asked each other, answers that led to nothing, and things changed twice in the same way. */
  told: number; idle: number; twice: number
  /** All that was said and done, for a person to read. */
  script: string
}
/** The bot's other tools reach the real web or a computer, and the jobs need neither. */
const without = new Set(["search_web", "browser", "run", "read_file", "search_files", "edit_file", "write_file", "repository"])
const ended = ["done", "partly", "failed", "stopped"]

export async function tryJob(job: Job, way: Way, n: number, o: { asker: Asker; model: string; slow: number; settle: number; longest: number }): Promise<Result> {
  const afters: (() => unknown)[] = [], calls: Call[] = [], t = { after: (f: () => unknown) => afters.push(f), diagnostic() {}, name: job.id } as unknown as TestContext
  const a = await app(t, { ...{ standin: o.asker }, tools: (_long, _approvals, own) => [...own.filter((x) => !without.has(x.name)), ...job.tools(o.slow, calls)] })
  const ana = a.person("Robin", "owner"), bot = (await a.bots(ana))[0]!, db = () => a.db(ana), t0 = Date.now(), pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
  const rows = (sql: string, ...x: string[]) => db().prepare(sql).all(...x) as Record<string, any>[]
  let problem: string | undefined, yes: number | undefined, stepped = 0
  try {
    await a.ok(ana, "PATCH", `/v1/bots/${bot.id}`, { model: { account: "stand-in", model: o.model } })
    const chat = (await a.ok(ana, "POST", "/v1/chats", { id: randomUUID(), bot: bot.id })).chat.id as string
    const say = (to: string, text: string) => a.ok(ana, "POST", `/v1/chats/${to}/messages`, { id: randomUUID(), text, zone: "Europe/Zurich" })
    const tasks = () => rows("SELECT t.chat AS id, t.state, t.why FROM tasks t ORDER BY t.nr")
    const end = Date.now() + o.longest
    const until = async (what: string, f: () => boolean | Promise<boolean>) => { while (!await f()) { if (Date.now() > end) throw new Error(`Took too long: ${what}`); await pause(Math.min(200, o.settle / 10)) } }
    /** Nothing is being done any more, for as long as `settle`, except that somebody waits for the person. */
    const settled = async () => {
      let since = 0
      await until("the end", async () => {
        const now = tasks(), free = (x: { state: string; why: string }) => ended.includes(x.state) || (x.state === "waiting" && (x.why === "person" || (x.why === "others" && now.some((y) => y.why === "person"))))
        const still = now.every(free as never) && (await a.ok(ana, "GET", "/v1/chats")).chats.every((c: { doing: string }) => c.doing === "nothing" || c.doing === "asks")
          && !rows("SELECT 1 FROM messages WHERE state = 'writing'").length && rows("SELECT sender, card FROM messages WHERE chat = ? ORDER BY created DESC LIMIT 1", chat).some((m) => m.sender !== "person" && (!m.card || JSON.parse(m.card).kind !== "then"))
        if (!still) { since = 0; return false }
        since ||= Date.now()
        return Date.now() - since >= o.settle
      })
    }
    await say(chat, way === "free" ? job.ask : `${job.ask}\n\n${way === "one" ? "Please start one single task for all of this." : `Please start a separate task for ${job.split}, so that they run side by side. When all of them are done, ${job.itself ? `${job.itself} here yourself and ` : ""}give me one answer here.`}`)
    if (job.then) {
      await until("the first calls", () => calls.length >= job.then!.after)
      if ("say" in job.then) await say(chat, job.then.say)
      else { await a.stop(); await a.start() }
    }
    for (;;) {
      await settled()
      const asks = tasks().find((x) => x.why === "person")
      // What they wanted to be asked. In the chat, if the bot itself asks there.
      if (job.yes && yes === undefined && !calls.some((c) => c.tool.startsWith("book_"))) { yes = Date.now(); await say(asks?.id ?? chat, job.yes); await pause(o.settle / 2); continue }
      if (!asks || stepped >= 2) break
      stepped++
      await say(asks.id, "Please decide that yourself, by what I wrote, and finish it.")
      await pause(o.settle / 2)
    }
    const answer = rows("SELECT text FROM messages WHERE chat = ? AND sender <> 'person' ORDER BY created", chat).map((m) => m.text).join("\n\n")
    return done(job.right({ calls, answer, ...(yes === undefined ? {} : { yes }) }))
  } catch (e) {
    problem = (e as Error).message
    return done([])
  } finally { for (const f of afters.reverse()) await f() }

  function done(checks: Check[]): Result {
    const [used] = rows("SELECT count(*) AS n, total(input) AS input, total(output) AS output, total(cached) AS cached FROM requests"), all = rows("SELECT t.chat, t.ended, p.kind AS parent FROM tasks t JOIN chats c ON c.id = t.chat JOIN chats p ON p.id = c.parent")
    const messages = rows("SELECT m.id, m.chat, m.sender, m.state, m.text, m.card, m.problem, m.created, c.kind, c.title, (SELECT count(*) FROM parts WHERE message = m.id AND call IS NOT NULL AND name <> 'end_task') AS did FROM messages m JOIN chats c ON c.id = m.chat ORDER BY m.created")
    const last = rows("SELECT max(ended) AS at FROM requests")[0]?.at ?? Date.now(), card = (m: Record<string, any>) => (m.card ? JSON.parse(m.card) : undefined)
    const on = messages.findLast((m) => card(m)?.kind === "then"), before = on && Math.max(...all.map((x) => x.ended ?? 0).filter((x) => x <= on.created))
    const acts = calls.filter((c) => !c.failed && /^(save|reserve|cart|book|add)/.test(c.tool)).map((c) => `${c.tool} ${JSON.stringify(Object.entries(c.input).sort(([x], [y]) => x.localeCompare(y))).toLowerCase()}`)
    // A task that was woken by another's words, and then neither did nor said anything new.
    const idle = messages.filter((m, i) => m.sender === "model" && m.did === 0 && card(messages.slice(0, i).findLast((x) => x.chat === m.chat) ?? {})?.kind === "told").length
    return {
      model: o.model, job: job.id, way, n, right: !problem && checks.every((c) => c.ok), checks, ...(problem ? { problem } : {}),
      seconds: Math.round((last - t0) / 1000), handed: on && before ? on.created - before : null,
      tasks: all.filter((x) => x.parent !== "task").length, helpers: all.filter((x) => x.parent === "task").length,
      requests: used!.n, input: used!.input, cached: used!.cached, output: used!.output, stepped,
      told: rows("SELECT count(*) AS n FROM parts WHERE name = 'others' AND failed = 0")[0]!.n, idle, twice: acts.length - new Set(acts).size,
      script: script(messages, t0),
    }
  }
  function script(messages: Record<string, any>[], from: number): string {
    const line = (x: unknown, most: number) => String(x ?? "").replace(/\s*\n\s*/g, " / ").slice(0, most), out: string[] = []
    for (const chat of new Set(messages.map((m) => m.chat))) {
      const mine = messages.filter((m) => m.chat === chat)
      out.push(`#### ${mine[0]!.kind} "${mine[0]!.title}"`)
      for (const m of mine) {
        out.push(`- ${((m.created - from) / 1000).toFixed(1)} s, ${m.sender}${m.state && m.state !== "done" ? ` (${m.state}${m.problem ? `: ${m.problem}` : ""})` : ""}${m.card ? ` ${line(m.card, 300)}` : ""}: ${line(m.text, 1500)}`)
        for (const p of rows("SELECT name, input, result, failed FROM parts WHERE message = ? AND call IS NOT NULL ORDER BY nr", m.id)) out.push(`    - ${p.name}${p.failed ? " FAILED" : ""} ${line(p.input, 900)} gave: ${line(p.result, 400)}`)
      }
    }
    return out.join("\n")
  }
}
