// A person's browser, for their bots and for themselves. It runs on Fenir's own
// computer or in Fenir's app on theirs, never in the server, and this asks for
// what is done in it. Each bot's is in one place at a time. Whose it is comes
// from the access and the chat, never from who asks.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { type BrowserSize, integer, list, object, oneOf, text } from "@fenir/protocol"
import type { Act, Done, Given, Input, Picture, Shot, Waits } from "@fenir/browser"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import { OutcomeUnknown, type RunnerAsks } from "./runner-asks.ts"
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
/** A bot that did something a moment ago may only be thinking about its next step. */
const thinksMs = 60_000
/** How often a computer is asked whether it can run browsers. */
const againMs = 10 * 60_000
/** How much of a file goes to the runner at once. */
const pieceBytes = 1 << 19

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

export function openBrowser(chats: Chats, commands: Pick<Commands, "ready" | "runnerOf" | "preparing" | "platform" | "portion">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, home: () => string[], far: ReturnType<typeof openReaches>, appAsks?: Pick<RunnerAsks, "ask" | "connected" | "of">, now: () => number = Date.now, atOnce: () => number | "auto" | null = () => "auto") {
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
    if (other !== undefined) bring(a, bot, other)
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
  const moves = (key: string) => { for (const moved of watched.get(key) ?? []) moved.abort() }
  function bring(a: Access, bot: string, app: string): void {
    inApp.set(keyOf(a, bot), app)
    moves(keyOf(a, bot))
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
  /** Where the person has the browser of a chat whose bot stopped for them, by space and chat: an app, or Fenir's own computer. */
  const theirs = new Map<string, string>(), here = "here"
  /** How it last moved while they had it. The browser it came to knows it by `id`, and whether they did something there since, which Fenir doesn't always hear. */
  const lastMoves = new Map<string, { id: string; from: string; to: string; done: boolean }>()
  /** They still have it after it moved. Otherwise the bot would go on although nobody gave it back. */
  async function keeps(a: Access, what: What & { bot: string }, place: string, to: (what: What) => Promise<unknown>): Promise<void> {
    if (typeof what.chat !== "string") return
    const key = `${a.space} ${what.chat}`, was = theirs.get(key)
    if (was === undefined || was === place) return
    if (!chats.open(a).prepare("SELECT 1 FROM chats WHERE id = ? AND waits = 1").get(what.chat)) { theirs.delete(key); return }
    // The same again if nobody knows whether it was heard.
    let move = lastMoves.get(key)
    if (!move || move.done || move.from !== was || move.to !== place) lastMoves.set(key, move = { id: randomUUID(), from: was, to: place, done: false })
    await to({ do: "takeOver", bot: what.bot, chat: what.chat, move: move.id })
    move.done = true
    theirs.set(key, place)
  }
  async function ask(a: Access, what: What & { bot: string }, how: Parameters<RunnerAsks["ask"]>[4] = {}): Promise<unknown> {
    const inIt = async (app: string) => { await keeps(a, what, app, (x) => toApp(a, app, x)); return toApp(a, app, what, how) }
    const app = appOf(a, what.bot)
    if (app !== undefined) return inIt(app)
    const runner = await reach(a, how.signal)
    await tidy(a, runner)
    const later = appOf(a, what.bot)
    if (later !== undefined) return inIt(later) // it moved while that computer started
    used.add(a.space)
    await keeps(a, what, here, (x) => send(a, runner, x, {}))
    return send(a, runner, what, how)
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
    for (const app of appAsks?.of(a.space) ?? []) cleanApp(a, app).catch(() => {}) // one that isn't is cleaned when it is next used
    void (async () => {
      if (start || used.has(a.space)) await tidy(a, await reach(a))
    })().catch(() => {})
  }

  /** The chats whose bot waits for the person to give its browser back, and what ends that without it. */
  const waiting = new Map<string, AbortController>()
  /** Everything that is asked for now, and the space and chat it is for. The runner says only after a moment that something waits for its turn, and until then nobody here knows whether it began. */
  const asked = new Map<AbortController, string>()
  const without = new Error("The person lets the bot go on without its browser")
  /** One act, for as long as it takes. What only waited for the person when the connection broke goes on waiting, and looks again once it can. */
  async function acts(a: Access, bot: string, chat: string, act: Act, signal: AbortSignal | undefined, waits: ((on: Waits | null) => void) | undefined, news: AbortSignal | undefined): Promise<Done & { skipped?: true }> {
    const key = `${a.space} ${chat}`, go = new AbortController(), end = AbortSignal.any([go.signal, ...(signal ? [signal] : [])]), came = () => go.abort()
    let person = false, lost = false
    const hear = (on: Waits | null) => {
      if (on === "person" && !person) { person = true; waiting.set(key, go); if (news?.aborted) came(); else news?.addEventListener("abort", came, { once: true }) }
      if (on !== "person" && person) done()
      waits?.(on)
    }
    const done = () => { person = false; news?.removeEventListener("abort", came); if (waiting.get(key) === go) waiting.delete(key) }
    const broke = "The connection to the browser broke while the person had it, so it isn't known whether this took effect before that."
    const app = appOf(a, bot)
    asked.set(go, key)
    try {
      for (let what = act; ; what = { do: "read" }) {
        try {
          const d = parseDone(await ask(a, { do: "act", bot, chat, act: what }, { signal: end, part: (p) => { const on = object(p, "part").waits; hear(on === null ? null : oneOf(on, "waits", ["turn", "person"])) }, most: what.do === "look" ? mostPicture : mostText }))
          const said = lost ? { ...d, done: "unknown" as const, why: `${broke} Decide again from what the page shows now.` } : d
          return go.signal.reason === without ? { ...said, skipped: true } : said
        } catch (e) {
          if (!person || (!(e instanceof OutcomeUnknown) && !(lost && e instanceof Refused)) || signal?.aborted) throw e
          lost = true
        }
        // Another place has other pages, and nobody gave this one back.
        do await pause(500, undefined, { signal: end }).catch(() => {}); while (!end.aborted && app !== undefined && !appAsks?.connected(app))
        if (end.aborted) return { done: "unknown", waits: true, why: `${broke} They still have it.`, ...(go.signal.reason === without ? { skipped: true } : {}) }
      }
    } finally { asked.delete(go); if (person) { done(); waits?.(null) } }
  }

  return {
    /** Throws Refused if there is no browser for this person, and OutcomeUnknown if nobody knows what happened. `waits`: told when it waits for its turn or for the person, and when it doesn't anymore. `news`: something came to the chat, so it waits for the person no longer. */
    act: async (a: Access, chat: string, act: Act, signal?: AbortSignal, waits?: (on: Waits | null) => void, news?: AbortSignal): Promise<Done & { skipped?: true }> => {
      const bot = uses(a, chat), d = busy(a, bot)
      d.now++
      try {
        const done = await acts(a, bot, chat, act, signal, waits, news)
        if (done.waits) theirs.set(`${a.space} ${chat}`, appOf(a, bot) ?? here)
        return done
      } finally { d.now--; d.last = now() }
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
      const key = keyOf(a, bot), was = appOf(a, bot), d = doing.get(key)
      const waits = chats.open(a).prepare("SELECT id FROM chats WHERE bot = ? AND waits = 1").all(bot).map((c) => c.id as string)
      // The app shows who has it without asking here.
      const told = async () => { for (const chat of waits) await ask(a, { do: "turn", bot, chat }); return true }
      if (was === app) return told() // the last try can have ended before that
      if (d && (d.now > 0 || now() - d.last < thinksMs)) return false
      for (const chat of waits) theirs.getOrInsertComputed(`${a.space} ${chat}`, () => was ?? here)
      bring(a, bot, app)
      known(a, bot) // the person can sign in there without Fenir hearing of it
      // Where it was it ends, so that there is never more than one.
      try {
        if (was !== undefined) await toApp(a, was, { do: "rest", bot })
        else if (used.has(a.space)) await reach(a).then((runner) => send(a, runner, { do: "rest", bot }, {}))
      } catch (e) {
        // It may still run there, so it stays there, and the app asks again. Any other reason says that nothing runs there.
        if (e instanceof OutcomeUnknown) {
          if (inApp.get(key) === app) { if (was === undefined) inApp.delete(key); else inApp.set(key, was); moves(key) }
          return false
        }
      }
      return told()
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
      const key = `${a.space} ${chat}`, bot = botOf(a, chat), who = async () => oneOf(await ask(a, { do: "turn", bot, chat }), "turn", ["bot", "person"])
      let now = await who()
      const move = lastMoves.get(key)
      if (now === "person" && move?.from === from) {
        await ask(a, { do: "handBack", bot, chat, move: move.id })
        now = await who()
      }
      if (now === "bot") { theirs.delete(key); lastMoves.delete(key) }
      return now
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
