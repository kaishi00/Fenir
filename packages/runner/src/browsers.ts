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
import { isDeepStrictEqual } from "node:util"
import { joinBrowsers, type JoinedBrowsers } from "@fenir/browser/join"
import { NoBrowser } from "@fenir/browser/place"
import { homeLevels, openHome, openReach, openWayOut, type Fenir, type Reach, type WayOut as Filter } from "@fenir/home"
import { integer, isId, list, object, oneOf, parsePortion, text, usualPortion, type Portion } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { takeShare } from "./share.ts"

const main = fileURLToPath(import.meta.resolve("@fenir/browser/main"))
/** How many browsers run at once for everyone who shares this computer. One with a small page takes about 350 MB. */
const most = 2
type WayOut = net.Server & { closeAllConnections(): void } & Partial<Pick<Filter, "again">>
/** How far a bot's browser may go, as the server said last. */
type Far = Reach & { fenir: Fenir; /** Of two from one run of the server, the later one counts, whichever arrives first. */ run: string; at: number }
const nowhere: Far = { run: "", at: 0, home: "closed", administer: false, fenir: { port: 0, doors: [], addresses: [] } }
function parseFar(x: unknown): Far {
  const r = object(x, "reach"), f = object(r.fenir, "fenir"), words = (y: unknown, what: string) => list(y, what, (w) => text(w, what))
  return { run: text(r.run, "run"), at: integer(r.at, "at"), home: oneOf(r.home, "home", [...homeLevels]), administer: r.administer === true, fenir: { port: integer(f.port, "port", 0, 65535), doors: words(f.doors, "doors"), addresses: words(f.addresses, "addresses") } }
}
type One = { ways: Map<string, { far: Far; filter: WayOut }>; outside: string;  browsers: JoinedBrowsers; child: ChildProcess; portion: Portion; open: number; used: number; end(): void; gone: Promise<unknown> }

/** `answerMs`: how long one has to say whether it can end, so that one that hangs holds nobody up. `restMs`: how long nobody may have used a browser before it is stopped for someone else's: longer than a bot thinks between two steps. `dir`: the runner's folder. `shared`: people who aren't its owner use this computer too. `wayOut`: what stands between them and the internet, for tests. */
export function openBrowsing(o: { dir: string; shared?: boolean; idleMs?: number; waitMs?: number; restMs?: number; answerMs?: number; wayOut?: (networks: () => string[], far: () => Far) => WayOut }) {
  const all = new Map<string, Promise<One>>(), wayOut = o.wayOut ?? ((networks, far): WayOut => openWayOut(openReach(openHome({ networks }), { reach: far, fenir: () => far().fenir, here: true })))
  /** What else is home, as Fenir's owner says. It comes with whatever the server asks. */
  let home: string[] = []
  /** What one person may take here, which comes with it too. */
  let portion = usualPortion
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
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-way-")), ways: One["ways"] = new Map()
    outsides.add(outside)
    const child = spawn(process.execPath, [main, folder, outside, ...(o.waitMs ? [String(o.waitMs)] : [])], { stdio: ["pipe", "pipe", "inherit"], cwd: folder })
    child.on("error", () => {})
    if (o.shared && child.pid) takeShare(space, portion, child.pid)
    // What keeps people apart is the box, which is tried before every start. This only shares out the memory, as for commands.
    const browsers = joinBrowsers(child.stdin!, child.stdout!, async () => undefined, turn)
    const gone = browsers.ended.then(() => {
      all.delete(space)
      // It closes its browsers first. One that hangs doesn't keep them.
      setTimeout(() => child.kill("SIGKILL"), 10_000).unref()
      for (const { filter } of ways.values()) { filter.close(); filter.closeAllConnections() }
      clear(outside)
    })
    return { ways, outside, browsers, child, portion, open: 0, used: Date.now(), end: () => browsers.close(), gone }
  }
  /** Each bot's browser has a filter of its own, and it is there before the browser asks for it. What may not be open any more ends at once. */
  async function goes(one: One, bot: string, far: Far): Promise<void> {
    if (!/^[\w-]{1,64}$/.test(bot)) throw new CantDo("There is no such bot")
    const has = one.ways.get(bot)
    if (has) {
      const same = isDeepStrictEqual({ ...has.far, run: "", at: 0 }, { ...far, run: "", at: 0 })
      if (far.run === has.far.run && far.at < has.far.at) return
      has.far = far
      return same ? undefined : has.filter.again?.()
    }
    const way: { far: Far; filter: WayOut } = { far, filter: wayOut(() => home, () => way.far) }
    one.ways.set(bot, way)
    try {
      way.filter.listen(path.join(one.outside, bot))
      await once(way.filter, "listening")
    } catch (e) { one.ways.delete(bot); throw e } // the next ask tries again
  }
  function of(space: string): Promise<One> {
    if (closed) return Promise.reject(new CantDo("This computer is shutting down"))
    const given = portion, had = all.get(space)
    // What the owner changed since counts for what this person has now.
    if (had) return had.then((one) => { if (o.shared && one.child.pid && !isDeepStrictEqual(one.portion, given)) { one.portion = given; takeShare(space, given, one.child.pid) } return one })
    const one = start(space)
    all.set(space, one)
    one.catch(() => all.delete(space))
    return one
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
    portion = w.portion === undefined ? usualPortion : parsePortion(w.portion)
    // Whoever shares this computer stays out of the home, whatever the server says.
    const said = w.reach === undefined ? nowhere : parseFar(w.reach), far: Far = o.shared ? { ...said, home: "closed", administer: false } : said
    if (w.do === "reach") { const one = await all.get(space)?.catch(() => undefined), its = text(w.bot, "bot"); if (one?.ways.has(its)) await goes(one, its, far); return null }
    const one = await of(space), b = one.browsers
    const bot = () => text(w.bot, "bot"), chat = () => (isId(w.chat) ? w.chat : text(undefined, "chat"))
    one.open++
    try {
      if (w.bot !== undefined) await goes(one, bot(), far)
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
        case "dropBot": {
          await b.dropBot(bot())
          one.ways.get(bot())?.filter.close()
          one.ways.delete(bot())
          return null
        }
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
