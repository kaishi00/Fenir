// One person's browsers as a process of their own, so that it can run inside
// that person's limits. Run as: node main.ts <the person's folder> <the folder with each bot's filter>
//
// It takes its orders from its input and ends when that ends. Whoever starts it
// uses joinBrowsers in join.ts.
import path from "node:path"
import { openBrowsers } from "./browsers.ts"
import { NoBrowser } from "./place.ts"
import { cut, readLines, type FromBrowsers, type ToBrowsers } from "./lines.ts"

const [folder, ways] = process.argv.slice(2)
if (!folder || !ways) throw new Error("Run as: node main.ts <folder> <folder of sockets>")

const say = (line: FromBrowsers) => { process.stdout.write(`${JSON.stringify(line)}\n`) }
const checks = new Map<number, (why: string | undefined) => void>()
const turns = new Map<number, { queued(): void; go(): void }>()
const calls = new Map<number, { stop: AbortController; seen: (() => void) | undefined }>()
let asked = 0

const browsers = openBrowsers({
  folder, wayOut: (bot) => path.join(ways, bot),
  check: () => new Promise((answer) => { checks.set(++asked, answer); say({ n: asked, check: true }) }),
  turn: (queued, over) => new Promise((go) => {
    const n = ++asked
    turns.set(n, { queued, go })
    over.addEventListener("abort", () => { turns.delete(n); say({ n, over: true }) }, { once: true })
    say({ n, turn: true })
  }),
})

async function pieces(n: number, p: Buffer, signal: AbortSignal, call: { seen: (() => void) | undefined }): Promise<void> {
  const seen = new Promise<void>((r) => { call.seen = r })
  say({ n, piece: p.toString("base64") })
  await seen
  signal.throwIfAborted()
}

function run(m: Exclude<ToBrowsers, { do: "stop" | "seen" | "checked" | "queued" | "go" }>, signal: AbortSignal, call: { seen: (() => void) | undefined }): unknown {
  switch (m.do) {
    case "act": return browsers.act(m.bot, m.chat, m.act, signal, (waits) => say({ n: m.n, waits }))
    case "size": return browsers.size(m.bot, m.chat, m.size)
    case "input": return browsers.input(m.bot, m.chat, m.input)
    case "watch": return (async () => {
      await browsers.watch(m.bot, m.chat, async ({ jpeg, ...rest }) => {
        const seen = new Promise<void>((r) => { call.seen = r })
        say({ n: m.n, picture: { ...rest, ...(jpeg ? { jpeg: jpeg.toString("base64") } : {}) } })
        await seen
      }, signal)
      if (!signal.aborted) await new Promise((r) => signal.addEventListener("abort", r, { once: true }))
    })()
    case "hold": return browsers.hold(m.bot, m.chat, signal)
    case "take": return browsers.take(m.bot, m.chat, m.id, (p) => pieces(m.n, p, signal, call))
    case "give": return browsers.give(m.bot, m.chat, m.file, m.from, Buffer.from(m.data, "base64"))
    case "running": return browsers.running()
    case "spare": return browsers.spare(m.ms)
    case "kept": return browsers.kept()
    case "cannot": return browsers.cannot()
    case "rest": return browsers.rest(m.bot)
    case "epoch": return browsers.epoch(m.bot)
    case "leave": return (async () => { const { data, secrets } = await browsers.leave(m.bot); await cut(data, (p) => pieces(m.n, p, signal, call)); return secrets })()
    case "bring": return browsers.bring(m.bot, m.epoch, { ...m, data: Buffer.from(m.data, "base64") })
    case "dropBot": return browsers.dropBot(m.bot)
    case "handBack": return browsers.handBack(m.bot, m.chat, { from: m.from })
    default: return browsers[m.do](m.bot, m.chat)
  }
}

async function follow(m: ToBrowsers): Promise<void> {
  if (m.do === "stop") { const c = calls.get(m.n); c?.stop.abort(); c?.seen?.(); return }
  if (m.do === "seen") return calls.get(m.n)?.seen?.()
  if (m.do === "checked") { checks.get(m.n)?.(m.why); checks.delete(m.n); return }
  if (m.do === "queued" || m.do === "go") return turns.get(m.n)?.[m.do]()
  const call = { stop: new AbortController(), seen: undefined as (() => void) | undefined }
  calls.set(m.n, call)
  try {
    say({ n: m.n, result: (await run(m, call.stop.signal, call) ?? null) as never })
  } catch (e) {
    say(e instanceof NoBrowser ? { n: m.n, none: e.message } : { n: m.n, failed: true })
  } finally {
    call.seen?.()
    calls.delete(m.n)
  }
}

let ending = false
async function end(): Promise<void> {
  if (ending) return
  ending = true
  for (const answer of checks.values()) answer("Fenir is closing.")
  await browsers.close()
  process.exit(0)
}
readLines<ToBrowsers>(process.stdin, (m) => void follow(m), () => void end())
process.stdout.on("error", () => void end())
process.on("SIGTERM", () => void end())
process.on("SIGINT", () => void end())
