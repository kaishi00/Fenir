// The browsers of the people that this computer works for. Each person's run in
// a process of their own, inside that person's share, and reach only the
// internet. It is started when someone needs it, and ends soon after.
import { spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import type net from "node:net"
import os from "node:os"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { joinBrowsers, type JoinedBrowsers } from "@fenir/browser/join"
import { NoBrowser } from "@fenir/browser/place"
import { openHome, openWayOut } from "@fenir/home"
import { integer, isId, list, object, text } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { takeShare } from "./share.ts"

const main = fileURLToPath(import.meta.resolve("@fenir/browser/main"))
/** How many browsers run at once for everyone who shares this computer. One with a small page takes about 350 MB. */
const most = 2
type WayOut = net.Server & { closeAllConnections(): void }
type One = { browsers: JoinedBrowsers; child: ChildProcess; open: number; used: number; end(): void; gone: Promise<unknown> }

/** `answerMs`: how long one has to say whether it can end, so that one that hangs holds nobody up. `restMs`: how long nobody may have used a browser before it is stopped for someone else's: longer than a bot thinks between two steps. `dir`: the runner's folder. `shared`: people who aren't its owner use this computer too. `wayOut`: what stands between them and the internet, for tests. */
export function openBrowsing(o: { dir: string; shared?: boolean; idleMs?: number; waitMs?: number; restMs?: number; answerMs?: number; wayOut?: (networks: () => string[]) => WayOut }) {
  const all = new Map<string, Promise<One>>(), wayOut = o.wayOut ?? ((networks): WayOut => openWayOut(openHome({ networks })))
  /** What else is home, as Fenir's owner says. It comes with whatever the server asks. */
  let home: string[] = []
  /** For the sockets of those that run. A runner that has to end at once doesn't wait for its browsers, which end by themselves. */
  const outsides = new Set<string>(), clear = (at: string) => { outsides.delete(at); fs.rmSync(at, { recursive: true, force: true }) }
  const clearAll = () => { for (const at of outsides) clear(at) }
  process.on("exit", clearAll)
  const idleMs = o.idleMs ?? 60_000
  let closed = false

  const running = new Set<AbortSignal>()
  let line: Promise<unknown> = Promise.resolve()
  /** One after the other, whoever asked first. A computer that is its owner's alone has no line: there the person's own limit is enough. */
  async function turn(queued: () => void, over: AbortSignal): Promise<void> {
    if (!o.shared) return
    const late = setTimeout(queued, 1000), mine = line.then(async () => {
      while (!over.aborted && running.size >= most) if (!await spare()) await pause(500)
      clearTimeout(late)
      if (over.aborted) return
      running.add(over)
      over.addEventListener("abort", () => running.delete(over), { once: true })
    })
    over.addEventListener("abort", () => clearTimeout(late), { once: true })
    line = mine.catch(() => {})
    return mine
  }
  /** Stops one that has rested for a while, first of whoever has been away for longest. Its pages are there again when it is next used. */
  async function spare(): Promise<boolean> {
    const ones = (await Promise.all([...all.values()].map((run) => run.catch(() => undefined)))).filter((one) => one !== undefined).sort((x, y) => x.used - y.used)
    for (const one of ones) if (await Promise.race([one.browsers.spare(o.restMs ?? 60_000).catch(() => false), pause(o.answerMs ?? 5000, false)])) return true
    return false
  }

  async function start(space: string): Promise<One> {
    if (process.platform !== "linux") throw new CantDo("Bots can use a browser only where Fenir runs on Linux, for now")
    const folder = path.join(o.dir, "browsers", space)
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
    // Not in the runner's folder: the whole path has to be short.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-way-")), at = path.join(outside, "out"), filter = wayOut(() => home)
    outsides.add(outside)
    filter.listen(at)
    await once(filter, "listening")
    const child = spawn(process.execPath, [main, folder, at, ...(o.waitMs ? [String(o.waitMs)] : [])], { stdio: ["pipe", "pipe", "inherit"], cwd: folder })
    child.on("error", () => {})
    if (o.shared && child.pid) takeShare(space, child.pid)
    // What keeps people apart is the box, which is tried before every start. This only shares out the memory, as for commands.
    const browsers = joinBrowsers(child.stdin!, child.stdout!, async () => undefined, turn)
    const gone = browsers.ended.then(() => {
      all.delete(space)
      // It closes its browsers first. One that hangs doesn't keep them.
      setTimeout(() => child.kill("SIGKILL"), 10_000).unref()
      filter.close()
      filter.closeAllConnections()
      clear(outside)
    })
    return { browsers, child, open: 0, used: Date.now(), end: () => browsers.close(), gone }
  }
  function of(space: string): Promise<One> {
    if (closed) return Promise.reject(new CantDo("This computer is shutting down"))
    return all.getOrInsertComputed(space, () => { const one = start(space); one.catch(() => all.delete(space)); return one })
  }

  const looking = setInterval(async () => {
    for (const run of all.values()) {
      const one = await run.catch(() => undefined)
      if (!one || one.open) continue
      if ((await one.browsers.running().catch(() => [])).length) one.used = Date.now()
      else if (!one.open && Date.now() - one.used > idleMs) one.end()
    }
  }, Math.min(idleMs / 2, 10_000))
  looking.unref()

  const doing: Doing = async (space, what, { signal, part }) => {
    const w = object(what, "what")
    home = list(w.home, "home", (n) => text(n, "network"))
    const one = await of(space), b = one.browsers
    const bot = () => text(w.bot, "bot"), chat = () => (isId(w.chat) ? w.chat : text(undefined, "chat"))
    one.open++
    try {
      switch (w.do) {
        // Their shapes are the server's to check. Nothing in them says whose browser it is.
        case "act": {
          let told = Promise.resolve()
          const done = await b.act(bot(), chat(), w.act as never, signal, (queued) => { told = told.then(() => part({ queued })).catch(() => {}) })
          await told
          return done
        }
        case "input": return await b.input(bot(), chat(), w.input as never)
        case "watch": return await b.watch(bot(), chat(), ({ jpeg, ...rest }) => part({ ...rest, ...(jpeg ? { jpeg: jpeg.toString("base64") } : {}) }), signal)
        case "hold": return await b.hold(bot(), chat(), signal)
        case "takeOver": case "handBack": case "turn": case "dropChat": return await b[w.do](bot(), chat())
        case "take": return await b.take(bot(), chat(), text(w.id, "id"), (p) => part(p.toString("base64")), signal)
        case "give": return await b.give(bot(), chat(), w.file as never, integer(w.from, "from"), Buffer.from(text(w.data, "data"), "base64"))
        case "dropBot": return await b.dropBot(bot())
        case "kept": return await b.kept()
        default: throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
      }
    } catch (e) { throw e instanceof NoBrowser ? new CantDo(e.message) : e } finally { one.open--; one.used = Date.now() }
  }
  return {
    doing,
    busy: () => all.size > 0,
    async close(): Promise<void> {
      closed = true
      clearInterval(looking)
      await Promise.all([...all.values()].map(async (run) => { const one = await run.catch(() => undefined); one?.end(); await one?.gone }))
      process.off("exit", clearAll)
    },
  }
}
