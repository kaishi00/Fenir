// A person's browser, for their bots and for themselves. It runs on Fenir's own
// computer or in Fenir's app on theirs, never in the server, and this asks for
// what is done in it. Each bot's is in one place at a time. Whose it is comes
// from the access and the chat, never from who asks.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { type BrowserSize, integer, list, object, oneOf, text } from "@fenir/protocol"
import type { Act, Done, Given, Input, Picture, Shot, Waits } from "@fenir/browser"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import { OutcomeUnknown, type RunnerAsks } from "./runner-asks.ts"
import type { Secrets } from "./secrets.ts"
import { whoseRights } from "./handing.ts"
import type { openReaches } from "./browser-reach.ts"
import { NotFound, type Access } from "./storage.ts"

export type { Act, Done, Input, Picture, Waits }
/** How many bytes a browser gives of one file at most. */
export const largestFile = 25 * 2 ** 20

/** More than a page's text ever has, also with four bytes for each character. */
const mostText = 1 << 16
/** With a picture in it. One is mostly a tenth of this. */
const mostPicture = 1 << 22
const startMs = 30_000
/** How long an app that is suddenly gone may take to be back before its browser goes on elsewhere. */
const backMs = 3000
/** A bot that did something a moment ago may only be thinking about its next step. */
const thinksMs = 60_000
/** How often a computer is asked whether it can run browsers. */
const againMs = 10 * 60_000
/** How much of a file goes to the runner at once. */
const pieceBytes = 1 << 19
/** No copy of a browser takes the last of the disk, which Fenir itself needs to go on. */
const leastFree = 1 << 30
/** How long after the copies of an app's browser ended they begin again. Twice as long each time that one fails, up to five minutes. */
const followAgainMs = 2000

function parseDone(x: unknown): Done {
  const d = object(x, "done"), page = d.page === undefined ? undefined : object(d.page, "page")
  return {
    done: oneOf(d.done, "done", ["yes", "no", "unknown"]), ...(d.why === undefined ? {} : { why: text(d.why, "why") }), ...(d.waits === true ? { waits: true } : {}),
    ...(page ? { page: { number: integer(page.number, "number"), text: text(page.text, "text") } } : {}),
    ...(d.files === undefined ? {} : { files: list(d.files, "files", (x) => { const f = object(x, "file"); return { id: text(f.id, "id"), name: text(f.name, "name"), size: integer(f.size, "size") } }) }),
    ...(d.site === undefined ? {} : { site: text(d.site, "site") }),
    ...(d.picture === undefined ? {} : { picture: parseShot(d.picture) }),
  }
}
function parseShot(x: unknown): Shot {
  const p = object(x, "picture"), jpeg = text(p.jpeg, "jpeg")
  if (!/^\/9j\/[\w+/]+={0,2}$/.test(jpeg)) throw new Error("Not a valid message: jpeg")
  return { jpeg, width: integer(p.width, "width", 1, 10_000), height: integer(p.height, "height", 1, 10_000) }
}
/** How long a live picture can be in base64, so that no computer fills the server's memory. No real one is longer: Chromium draws at most 16,384 dots to a side, and each takes 0.64 bytes even in pure noise. And how long a piece of one is at least. */
const mostOfPicture = 256 << 20, leastPiece = 1 << 20
/** A large picture comes in pieces, and is there with the last one. One that broke off is forgotten once the next begins. */
export function putTogether(): (part: unknown) => Picture | undefined {
  let pieces: string[] = [], length = 0
  return (part) => {
    const p = object(part, "picture"), last = p.piece === undefined, piece = last ? undefined : text(p.piece, "piece"), nr = last && p.nr === undefined ? 0 : integer(p.nr, "nr")
    if (!nr) { pieces = []; length = 0 }
    length += (piece ?? (nr ? text(p.jpeg, "jpeg") : "")).length
    if (nr !== pieces.length || length > mostOfPicture || (piece && piece.length < leastPiece) || piece === "") throw new Error("Not a valid message: picture")
    if (piece !== undefined) { pieces.push(piece); return undefined }
    const all = pieces
    pieces = []
    return parsePicture(nr ? { ...p, jpeg: all.join("") + String(p.jpeg) } : p)
  }
}
function parsePicture(x: unknown): Picture {
  const p = object(x, "picture"), jpeg = p.jpeg === undefined ? undefined : Buffer.from(text(p.jpeg, "jpeg"), "base64")
  if (jpeg && !(jpeg[0] === 0xff && jpeg[1] === 0xd8)) throw new Error("Not a valid message: jpeg")
  return {
    ...(jpeg ? { jpeg } : {}), width: integer(p.width, "width", 1, 10_000), height: integer(p.height, "height", 1, 10_000), address: text(p.address, "address").slice(0, 2000), title: text(p.title, "title").slice(0, 300),
    tab: integer(p.tab, "tab"), tabs: integer(p.tabs, "tabs"), turn: oneOf(p.turn, "turn", ["bot", "person"]), ...(p.asks === undefined ? {} : { asks: text(p.asks, "asks") }), ...(p.words === undefined ? {} : { words: text(p.words, "words") }), ...(p.queued === true ? { queued: true } : {}),
  }
}

type What = { do: string; bot?: string; [more: string]: unknown }

export function openBrowser(chats: Chats, commands: Pick<Commands, "ready" | "runnerOf" | "preparing" | "platform" | "portion">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, secrets: Secrets, home: () => string[], far: ReturnType<typeof openReaches>, appAsks?: Pick<RunnerAsks, "ask" | "connected" | "of">, now: () => number = Date.now, atOnce: () => number | "auto" | null = () => "auto") {
  /** `home`: what else is home, as the owner says. `atOnce`: how many browsers run at once there, as they say. */
  const send = (a: Access, runner: string, what: What, how: Parameters<RunnerAsks["ask"]>[4]) => runnerAsks.ask(a, runner, "browser", { ...what, home: home(), portion: commands.portion(), ...(atOnce() === "auto" ? {} : { atOnce: atOnce() }), ...(what.bot === undefined ? {} : { reach: { ...far(a, what.bot), run, at: ++sent } }) }, how)
  let sent = 0
  const run = randomUUID()
  /** The bots whose browser is in an app, by space and bot: which one. And what is known of how busy each is. */
  const inApp = new Map<string, string>(), doing = new Map<string, { now: number; last: number }>(), keyOf = (a: Access, bot: string) => `${a.space} ${bot}`
  const appOf = (a: Access, bot: string): string | undefined => {
    const key = keyOf(a, bot), app = inApp.get(key)
    if (app !== undefined && appAsks?.connected(app)) return app
    inApp.delete(key)
    // Without one of its own, Fenir takes the one in the person's app.
    const other = isHere(a) ? undefined : appAsks?.of(a.space).at(-1)
    if (other !== undefined) choose(a, bot, other)
    return other
  }
  /** Whether Fenir's own computer has browsers for this person. */
  const isHere = (a: Access) => commands.platform(a) === "linux" && !unable(a)
  /** By runner: why no browser can run there, if none can, and when that was asked. */
  const able = new Map<string, { at: number; why?: string }>()
  /** What isn't known yet counts as able. It is asked again now and then, since an owner can install what is missing. */
  function unable(a: Access): boolean {
    const runner = commands.runnerOf(a), known = runner === undefined ? undefined : able.get(runner)
    if (runner === undefined) return false
    if (runnerAsks.connected(runner) && !(known && now() - known.at < againMs)) {
      able.set(runner, { ...known, at: now() })
      send(a, runner, { do: "cannot" }, {}).then((why) => { able.set(runner, { at: now(), ...(typeof why === "string" ? { why } : {}) }) }, () => {}) // it is asked again later
    }
    return known?.why !== undefined
  }
  /** Who watches a bot's browser, by space and bot. They go on where it is now once it moved. */
  const watched = new Map<string, Set<AbortController>>()
  /** How large people show their bots' pages, by space and chat, while anyone watches there. */
  const shown = new Map<string, { by: number; size?: BrowserSize }>()
  const follow = (key: string) => { for (const moved of watched.get(key) ?? []) moved.abort() }
  function choose(a: Access, bot: string, app: string): void {
    inApp.set(keyOf(a, bot), app)
    follow(keyOf(a, bot))
    void cleanApp(a, app).catch(() => {})
  }
  const toApp = (a: Access, app: string, what: What, how: Parameters<RunnerAsks["ask"]>[4] = {}) => appAsks!.ask(a, app, "browser", { ...what, home: home(), doors: far(a, what.bot ?? "").fenir.doors }, how)
  /** By space: what was kept of bots and chats that are gone is removed. */
  const tidied = new Map<string, Promise<void>>()
  /** The spaces whose browser was used since the server started. */
  const used = new Set<string>()

  async function reach(a: Access, signal?: AbortSignal): Promise<string> {
    const runner = commands.ready(a)
    for (const end = Date.now() + startMs; !runnerAsks.connected(runner); await pause(100)) {
      if (signal?.aborted) throw new Refused("This was stopped")
      const why = commands.preparing(runner)
      if (why) throw new Refused(`${why} The browser works after that.`)
      if (Date.now() > end) throw new Refused("The computer that browsers run on didn't start")
    }
    return runner
  }
  const botOf = (a: Access, chat: string) => chats.get(a, chat).bot
  /** It can have a profile from now on, whoever used it, and that goes when the bot is deleted. */
  function uses(a: Access, chat: string): string {
    const bot = botOf(a, chat)
    known(a, bot)
    return bot
  }
  const known = (a: Access, bot: string) => chats.open(a).prepare("UPDATE bots SET browsed = 1 WHERE browsed = 0 AND id = ?").run(bot)
  const busy = (a: Access, bot: string) => doing.getOrInsertComputed(keyOf(a, bot), () => ({ now: 0, last: 0 }))
  /** Its app may only have lost the connection for a moment, or Fenir was just started again. */
  async function awaited(a: Access, bot: string, signal?: AbortSignal): Promise<void> {
    const key = keyOf(a, bot), holder = inApp.get(key) ?? rowOf(a, bot)?.holder
    if (holder === undefined || holder === here || !appAsks) return
    for (const end = Date.now() + backMs; !appAsks.connected(holder); await pause(100)) if (Date.now() > end || signal?.aborted) return
    if (!inApp.has(key)) choose(a, bot, holder)
  }
  async function ask(a: Access, what: What & { bot: string }, how: Parameters<RunnerAsks["ask"]>[4] = {}): Promise<unknown> {
    await awaited(a, what.bot, how.signal)
    if (how.signal?.aborted) throw new Refused("This was stopped") // so nothing moves for it
    const app = appOf(a, what.bot)
    if (app !== undefined) { await settle(a, what.bot, app); return toApp(a, app, what, how) }
    const runner = await reach(a, how.signal)
    await tidy(a, runner)
    const later = appOf(a, what.bot)
    if (later !== undefined) { await settle(a, what.bot, later); return toApp(a, later, what, how) } // it moved while that computer started
    used.add(a.space)
    await settle(a, what.bot, here)
    return send(a, runner, what, how)
  }

  // One browser for each bot, wherever it is. It is only ever in one place, and brings along what it held in the last.

  const here = "here"
  type Row = { epoch: number; holder: string; copy: string | null }
  /** What the person typed there, which their bot must not read where it goes on. Never written down. */
  const typed = new Map<string, string[]>()
  /** By bot: the app that its browser was in, if that was gone when it went on elsewhere. The person may have given it back there without anyone knowing. */
  const left = new Map<string, string>()
  /** The places that were asked since they connected whether they have the newest. */
  const sure = new Map<string, string>(), moves = new Map<string, Promise<void>>(), follows = new Map<string, { at: string; stop: AbortController }>(), failed = new Map<string, number>()
  const about = (a: Access, bot: string, copy: string, nr: number) => `browser of ${bot} in ${a.space}, ${copy}, ${nr}`
  const rowOf = (a: Access, bot: string) => chats.open(a).prepare("SELECT epoch, holder, copy FROM browsers WHERE bot = ?").get(bot) as Row | undefined
  const opened = (a: Access, bot: string, copy: string, nr: number) => Buffer.from(secrets.unseal(String(chats.open(a).prepare("SELECT piece FROM browser_copies WHERE bot = ? AND copy = ? AND nr = ?").get(bot, copy, nr)!.piece), about(a, bot, copy, nr)), "base64")
  const copyOf = (a: Access, bot: string, r: Row | undefined) => { if (r?.copy) try { opened(a, bot, r.copy, 0); return r.copy } catch { /* sealed with a key that is gone */ } }
  /** False if the bot is gone. Copies that aren't this one go. */
  function save(a: Access, bot: string, epoch: number, holder: string, copy: string | undefined): boolean {
    const db = chats.open(a), is = db.prepare("INSERT INTO browsers (bot, epoch, holder, copy) SELECT id, ?, ?, ? FROM bots WHERE id = ? ON CONFLICT (bot) DO UPDATE SET epoch = excluded.epoch, holder = excluded.holder, copy = excluded.copy").run(epoch, holder, copy ?? null, bot).changes > 0
    db.prepare("DELETE FROM browser_copies WHERE bot = ? AND copy IS NOT ?").run(bot, copy ?? null)
    return is
  }
  /** Takes one piece by piece, each written down at once, so that its size is only a question of the disk. It counts once it is saved. */
  function taking(a: Access, bot: string) {
    const db = chats.open(a), copy = randomUUID(), file = db.location()
    let nr = 0
    return {
      copy,
      add(piece: string): void {
        const size = Buffer.byteLength(piece, "base64"), { bavail, bsize } = fs.statfsSync(path.dirname(file!))
        if (bavail * bsize < leastFree) throw new Error("The disk is almost full")
        db.prepare("INSERT INTO browser_copies (bot, copy, nr, size, piece) VALUES (?, ?, ?, ?, ?)").run(bot, copy, nr, size, secrets.seal(piece, about(a, bot, copy, nr++)))
      },
      drop(): void { db.prepare("DELETE FROM browser_copies WHERE bot = ? AND copy = ?").run(bot, copy) },
    }
  }
  const toPlace = async (a: Access, place: string, what: What, how: Parameters<RunnerAsks["ask"]>[4] = {}) => (place === here ? send(a, await reach(a), what, how) : toApp(a, place, what, how))

  /** Its browser is at this place from then on, with all that it held. One after the other. */
  function settle(a: Access, bot: string, place: string): Promise<void> {
    const key = keyOf(a, bot), mine = (moves.get(key) ?? Promise.resolve()).catch(() => {}).then(() => move(a, bot, place))
    moves.set(key, mine)
    void mine.catch(() => {}).then(() => { if (moves.get(key) === mine) moves.delete(key) })
    return mine
  }
  async function move(a: Access, bot: string, place: string): Promise<void> {
    const key = keyOf(a, bot), row = rowOf(a, bot), holder = row?.holder ?? here
    if (holder === place) {
      const now = `${place} ${row?.epoch ?? 0}`
      if (!row || (sure.get(key) === now && (place === here || follows.get(key)?.at === now))) return
      // It can have lost it, or a move ended in the middle.
      const copy = copyOf(a, bot, row)
      if (copy && await toPlace(a, place, { do: "epoch", bot }) !== row.epoch) await bring(a, bot, place, row.epoch, copy)
      return settled(a, bot, place, row.epoch)
    }
    for (const waits of held.get(key) ?? []) waits.abort()
    let copy = copyOf(a, bot, row)
    follows.get(key)?.stop.abort()
    follows.delete(key)
    const there = holder === here ? isHere(a) : appAsks?.connected(holder)
    if (there || holder === here) left.delete(key)
    else left.set(key, holder)
    if (there) {
      const now = taking(a, bot)
      try {
        // Where the last move never arrived there is something older, or nothing. What was on its way counts.
        const has = !copy || await toPlace(a, holder, { do: "epoch", bot }) === row!.epoch
        const words = list(await toPlace(a, holder, { do: "leave", bot }, { most: 1 << 22, part: (p) => now.add(text(object(p, "part").piece, "piece")) }), "secrets", (s) => text(s, "secret"))
        if (has) { copy = now.copy; typed.set(key, words) }
      } catch (e) {
        now.drop()
        // An app that is gone by now goes on with what it last sent. One that isn't still has the newest, as Fenir's own computer does, so nothing older takes its place.
        if (holder === here || appAsks?.connected(holder)) throw new Refused("The browser couldn't be moved just now. It is still where it was.", { cause: e })
      }
    }
    const epoch = (row?.epoch ?? 0) + 1
    // Written down first: if this ends in the middle, the new place doesn't know this number and gets it again.
    if (!save(a, bot, epoch, place, copy)) throw new NotFound()
    await bring(a, bot, place, epoch, copy)
    settled(a, bot, place, epoch)
    if (place === here) tidied.delete(a.space) // chats can have been deleted since that copy
  }
  async function bring(a: Access, bot: string, place: string, epoch: number, copy: string | undefined): Promise<void> {
    const key = keyOf(a, bot), db = chats.open(a), size = copy === undefined ? 0 : Number(db.prepare("SELECT ifnull(sum(size), 0) AS n FROM browser_copies WHERE bot = ? AND copy = ?").get(bot, copy)!.n)
    const give = (from: number, data: string) => toPlace(a, place, { do: "bring", bot, epoch, size, from, data, secrets: typed.get(key) ?? [], gone: left.get(key) })
    if (copy === undefined) { await give(0, ""); return }
    for (let nr = 0, from = 0; from < size; nr++) {
      const piece = opened(a, bot, copy, nr)
      for (let at = 0; at < piece.length; at += pieceBytes) await give(from + at, piece.toString("base64", at, at + pieceBytes))
      from += piece.length
    }
  }
  /** A computer with the app can be gone at any time. So the newest of what its browser holds is always here too. */
  function settled(a: Access, bot: string, place: string, epoch: number): void {
    const key = keyOf(a, bot), at = `${place} ${epoch}`
    sure.set(key, at)
    if (place === here) return
    follows.get(key)?.stop.abort()
    const stop = new AbortController(), f = { at, stop }
    follows.set(key, f)
    let now = taking(a, bot)
    void toApp(a, place, { do: "follow", bot }, { signal: stop.signal, part: (x) => {
      const p = object(x, "part")
      if (follows.get(key) !== f) throw new Error("It moved") // an older one never counts
      if (p.first) { now.drop(); now = taking(a, bot) } // the one before broke off
      if (p.piece !== undefined) return now.add(text(p.piece, "piece"))
      typed.set(key, list(p.secrets, "secrets", (s) => text(s, "secret")))
      save(a, bot, epoch, place, now.copy)
      failed.delete(key)
      now = taking(a, bot)
    } }).catch(() => {}).finally(async () => {
      now.drop()
      if (follows.get(key) !== f) return
      follows.delete(key)
      // It can have been one copy that failed. An app that comes back later asks for its browser by itself.
      const times = failed.get(key) ?? 0
      failed.set(key, times + 1)
      await pause(Math.min(followAgainMs * 2 ** times, 300_000), undefined, { ref: false })
      if (!follows.has(key) && inApp.get(key) === place && appAsks?.connected(place) && rowOf(a, bot)?.epoch === epoch) await settle(a, bot, place)
    }).catch(() => {})
  }

  /** Removes what was kept of bots and chats that were deleted while that computer couldn't be told. */
  function tidy(a: Access, runner: string): Promise<void> {
    const doing = tidied.getOrInsertComputed(a.space, () => clean(a, (what) => send(a, runner, what, { most: 1 << 22 })))
    doing.catch(() => tidied.delete(a.space))
    return doing
  }
  async function clean(a: Access, to: (what: What) => Promise<unknown>): Promise<void> {
    const db = chats.open(a)
    const kept = list(await to({ do: "kept" }), "kept", (x) => { const k = object(x, "bot"); return { bot: text(k.bot, "bot"), chats: list(k.chats, "chats", (c) => text(c, "chat")) } })
    for (const { bot, chats: its } of kept) {
      if (!db.prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) { await to({ do: "dropBot", bot }); continue }
      for (const chat of its) if (!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) await to({ do: "dropChat", bot, chat })
    }
  }
  const cleanApp = (a: Access, app: string) => clean(a, (what) => toApp(a, app, what, { most: 1 << 22 }))
  /** A bot or a chat of theirs was deleted. `start`: also if the computer that browsers run on has to be started for it. Otherwise, or if it can't be, it is done before the browser is next used. */
  function gone(a: Access, start = false): void {
    tidied.delete(a.space)
    for (const [key, f] of follows) {
      const [space, bot] = key.split(" ") as [string, string]
      if (space === a.space && !chats.open(a).prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) { f.stop.abort(); follows.delete(key); typed.delete(key); sure.delete(key); left.delete(key) }
    }
    for (const app of appAsks?.of(a.space) ?? []) cleanApp(a, app).catch(() => {}) // one that isn't is cleaned when it is next used
    void (async () => {
      if (start || used.has(a.space)) await tidy(a, await reach(a))
    })().catch(() => {})
  }

  /** The chats whose bot waits for the person to give its browser back, and what ends that without it. */
  const waiting = new Map<string, AbortController>()
  /** By bot: what waits for the person like that. When the browser moves it waits on where that goes on, since whose turn it is moves too. */
  const held = new Map<string, Set<AbortController>>()
  /** Everything that is asked for now, and the space and chat it is for. The runner says only after a moment that something waits for its turn, and until then nobody here knows whether it began. */
  const asked = new Map<AbortController, string>()
  const without = new Error("The person lets the bot go on without its browser")
  /** One act, for as long as it takes. What only waited for the person when the connection broke goes on waiting, and looks again once it can. */
  async function acts(a: Access, bot: string, chat: string, act: Act, signal: AbortSignal | undefined, waits: ((on: Waits | null) => void) | undefined, news: AbortSignal | undefined): Promise<Done & { skipped?: true }> {
    const key = `${a.space} ${chat}`, its = held.getOrInsertComputed(keyOf(a, bot), () => new Set()), go = new AbortController(), end = AbortSignal.any([go.signal, ...(signal ? [signal] : [])]), came = () => go.abort()
    /** What became of the act, once it is only looked at again. */
    let person = false, lost: Pick<Done, "done" | "why"> | undefined, moved = new AbortController()
    const hear = (on: Waits | null) => {
      if (on === "person") its.add(moved)
      if (on === "person" && !person) { person = true; waiting.set(key, go); if (news?.aborted) came(); else news?.addEventListener("abort", came, { once: true }) }
      if (on !== "person" && person) done()
      waits?.(on)
    }
    const done = () => { person = false; its.delete(moved); news?.removeEventListener("abort", came); if (waiting.get(key) === go) waiting.delete(key) }
    const broke = "The browser moved, or the connection to it broke, while the person had it, so it isn't known whether this took effect before that."
    asked.set(go, key)
    try {
      for (let what = act; ; what = { do: "read" }) {
        try {
          const d = parseDone(await ask(a, { do: "act", bot, chat, act: what }, { signal: AbortSignal.any([end, moved.signal]), part: (p) => { const on = object(p, "part").waits; hear(on === null ? null : oneOf(on, "waits", ["turn", "person"])) }, most: what.do === "look" ? mostPicture : mostText }))
          // It says that they still have it, and they have it where the browser went.
          if (moved.signal.aborted && d.waits && !end.aborted) { lost ??= { done: d.done, why: `${(d.why ?? "").replace(/ They still have it\.$/, "")} The browser moved meanwhile.`.trim() }; moved = new AbortController(); continue }
          const said = lost ? { ...d, done: lost.done, why: `${lost.why} Decide again from what the page shows now.` } : d
          return go.signal.reason === without ? { ...said, skipped: true } : said
        } catch (e) {
          if ((!person && !moved.signal.aborted) || (!moved.signal.aborted && !(e instanceof OutcomeUnknown) && !(lost && e instanceof Refused)) || signal?.aborted) throw e
          lost ??= { done: "unknown", why: broke }
        }
        its.delete(moved)
        // Nobody needs it meanwhile, so it stays in an app that is gone until that is back, or until somebody looks at it elsewhere.
        if (!moved.signal.aborted) its.add(moved)
        for (let app = inApp.get(keyOf(a, bot)), first = true; !end.aborted && !moved.signal.aborted && (first || (app !== undefined && inApp.get(keyOf(a, bot)) === app && !appAsks?.connected(app))); first = false) await pause(500, undefined, { signal: AbortSignal.any([end, moved.signal]) }).catch(() => {})
        its.delete(moved)
        if (moved.signal.aborted) moved = new AbortController()
        if (end.aborted) return { done: "unknown", waits: true, why: `${lost.why} They still have it.`, ...(go.signal.reason === without ? { skipped: true } : {}) }
      }
    } finally { asked.delete(go); if (person) { done(); waits?.(null) } }
  }

  return {
    /** Throws Refused if there is no browser for this person, and OutcomeUnknown if nobody knows what happened. `waits`: told when it waits for its turn or for the person, and when it doesn't anymore. `news`: something came to the chat, so it waits for the person no longer. */
    act: async (a: Access, chat: string, act: Act, signal?: AbortSignal, waits?: (on: Waits | null) => void, news?: AbortSignal): Promise<Done & { skipped?: true }> => {
      const bot = uses(a, chat), d = busy(a, bot)
      d.now++
      try { return await acts(a, bot, chat, act, signal, waits, news) } finally { d.now--; d.last = now() }
    },
    /** Whether something waits until the person gives this chat's browser back. */
    waited: (a: Access, chat: string): boolean => waiting.has(`${a.space} ${chat}`),
    /** A bot may not use one any more, so nothing of it, or of its work that another one does, goes on in one or waits for it. What hadn't begun is never done. */
    off(a: Access, bot: string): void {
      for (const [go, key] of asked) { const [space, chat] = key.split(" "); if (space === a.space && whoseRights(chats.open(a), chat!, "browser").includes(bot)) go.abort(without) }
    },
    /** Lets what waits for that go on without it. False if nothing does. */
    without(a: Access, chat: string): boolean {
      const go = waiting.get(`${a.space} ${chat}`)
      go?.abort(without)
      return go !== undefined
    },
    /** Brings a bot's browser into the app that this person has open at `app`. False if the bot is in the middle of something, which a move would break: then it stays where it is, and the app can ask again. */
    async into(a: Access, bot: string, app: string): Promise<boolean> {
      if (!chats.open(a).prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) throw new NotFound()
      if (!appAsks?.connected(app)) throw new Refused("This app isn't connected")
      const from = inApp.get(keyOf(a, bot)) ?? rowOf(a, bot)?.holder
      if (from !== undefined && from !== here && from !== app && !appAsks.connected(from)) await awaited(a, bot) // what it holds may be newer than the copy
      const key = keyOf(a, bot), was = appOf(a, bot), d = doing.get(key), waits = held.get(key)?.size ?? 0
      if (was === app) { await settle(a, bot, app); return true }
      if (d && (d.now > waits || (!waits && now() - d.last < thinksMs))) return false
      choose(a, bot, app)
      known(a, bot) // the person can sign in there without Fenir hearing of it
      try { await settle(a, bot, app) } catch (e) {
        if (inApp.get(key) === app) { if (was === undefined) inApp.delete(key); else inApp.set(key, was); follow(key) }
        throw e
      }
      return true
    },
    /** One that a page offered, whole. It is gone from there afterwards. `secrets`: what the bot must not read, which can be in it too. */
    async take(a: Access, chat: string, file: string, signal?: AbortSignal): Promise<{ data: Buffer; secrets: string[] }> {
      const pieces: Buffer[] = []
      let size = 0
      const secrets = await ask(a, { do: "take", bot: botOf(a, chat), chat, id: file }, { signal, most: mostPicture, part: (p) => {
        const piece = Buffer.from(text(p, "piece"), "base64")
        if ((size += piece.length) > largestFile) throw new Error("Not a valid message: piece")
        pieces.push(piece)
      } })
      return { data: Buffer.concat(pieces), secrets: list(secrets, "secrets", (s) => text(s, "secret")) }
    },
    /** Brings a file to where the browser is, for the `attach` that comes next. */
    async give(a: Access, chat: string, { data, ...file }: Omit<Given, "size"> & { data: Buffer }, signal?: AbortSignal): Promise<void> {
      for (let from = 0; from === 0 || from < data.length; from += pieceBytes) await ask(a, { do: "give", bot: botOf(a, chat), chat, file: { ...file, size: data.length }, from, data: data.toString("base64", from, from + pieceBytes) }, { signal })
    },
    /** Keeps it from being stopped until `signal`, while the person is asked something. If that can't be, it can stop as at any other time. */
    hold: (a: Access, chat: string, signal: AbortSignal): void => {
      const bot = botOf(a, chat), d = busy(a, bot)
      d.now++ // nor does it move
      ask(a, { do: "hold", bot, chat }, { signal }).catch(() => {}).finally(() => { d.now--; d.last = now() })
    },
    /** The person has it from now on, and nothing of the bot's goes on. */
    takeOver: async (a: Access, chat: string): Promise<void> => { await ask(a, { do: "takeOver", bot: uses(a, chat), chat }) },
    handBack: async (a: Access, chat: string): Promise<void> => { await ask(a, { do: "handBack", bot: botOf(a, chat), chat }) },
    /** Who has it. */
    turn: async (a: Access, chat: string): Promise<"bot" | "person"> => oneOf(await ask(a, { do: "turn", bot: botOf(a, chat), chat }), "turn", ["bot", "person"]),
    /** They gave it back in the app `from`, which only tells it here, maybe late. If it moved on from there since, they only still have it where it is now, and give it back there too, unless they did something there. Who has it now. */
    async given(a: Access, chat: string, from: string): Promise<"bot" | "person"> {
      const bot = botOf(a, chat), who = async () => oneOf(await ask(a, { do: "turn", bot, chat }), "turn", ["bot", "person"]), now = await who() // it moves with that, if it has to
      if (now === "bot") return now
      await ask(a, { do: "handBack", bot, chat, from })
      return who()
    },
    /** False if it didn't count, because the person doesn't have the browser. */
    input: async (a: Access, chat: string, input: Input): Promise<boolean> => await ask(a, { do: "input", bot: botOf(a, chat), chat, input }) === true,
    /** As large as whoever watches shows the page. It is only for how it looks, so an older Fenir on that computer may not know it. */
    size: async (a: Access, chat: string, size: BrowserSize): Promise<void> => { const bot = botOf(a, chat); const s = shown.get(`${a.space} ${chat}`); if (s) s.size = size; await ask(a, { do: "size", bot, chat, size }) },
    /** Until `signal`. The next picture comes when `send` is done with one. */
    watch: async (a: Access, chat: string, send: (p: Picture) => Promise<void> | void, signal: AbortSignal): Promise<void> => {
      const bot = botOf(a, chat), all = watched.getOrInsertComputed(keyOf(a, bot), () => new Set()), key = `${a.space} ${chat}`, here = shown.getOrInsertComputed(key, () => ({ by: 0 }))
      here.by++
      try { for (let goes = true, again = false; goes; again = true) {
        const moved = new AbortController()
        all.add(moved)
        // Where it is now doesn't know it yet.
        const size = again && here.size, whole = putTogether()
        if (size) ask(a, { do: "size", bot, chat, size }).catch(() => {})
        try { await ask(a, { do: "watch", bot, chat }, { signal: AbortSignal.any([signal, moved.signal]), part: (p) => { if (!moved.signal.aborted) { const picture = whole(p); if (picture) return send(picture) } } }) } catch (e) { if (signal.aborted || !moved.signal.aborted) throw e } finally { all.delete(moved) }
        goes = moved.signal.aborted && !signal.aborted
      } } finally { if (!--here.by) shown.delete(key) } // someone else may still watch
    },
    /** Whether this person's bots can have a browser now, here or in the app that they have open. */
    there: (a: Access): boolean => isHere(a) || !!appAsks?.of(a.space).length,
    gone,
    /** How far this bot may go was changed. What is open and may not be any more ends, if its browser runs, also one from before the server started. Otherwise it counts from the next start. Throws if that computer doesn't answer, since then nobody knows. */
    async goes(a: Access, bot: string): Promise<void> {
      try { commands.ready(a) } catch (e) { if (e instanceof Refused) return; throw e } // no such computer, so nothing is open there
      await send(a, await reach(a), { do: "reach", bot }, {})
    },
  }
}
export type BrowserOf = ReturnType<typeof openBrowser>
