// A person's browser, for their bots and for themselves. It runs on Fenir's own
// computer, never in the server, and this asks for what is done in it. Whose
// it is comes from the access and the chat, never from who asks.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { integer, largestFile, list, object, oneOf, text } from "@fenir/protocol"
import type { Act, Done, Given, Input, Picture, Shot } from "@fenir/browser"
import type { Chats } from "./chats.ts"
import { Refused, type Commands } from "./commands.ts"
import type { RunnerAsks } from "./runner-asks.ts"
import type { openReaches } from "./browser-reach.ts"
import type { Access, Server } from "./storage.ts"

export type { Act, Done, Input, Picture }
/** More than a page's text ever has, also with four bytes for each character. */
const mostText = 1 << 16
/** With a picture in it. One is mostly a tenth of this. */
const mostPicture = 1 << 22
const startMs = 30_000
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
function parsePicture(x: unknown): Picture {
  const p = object(x, "picture"), jpeg = p.jpeg === undefined ? undefined : Buffer.from(text(p.jpeg, "jpeg"), "base64")
  if (jpeg && !(jpeg[0] === 0xff && jpeg[1] === 0xd8)) throw new Error("Not a valid message: jpeg")
  return {
    ...(jpeg ? { jpeg } : {}), width: integer(p.width, "width", 1, 10_000), height: integer(p.height, "height", 1, 10_000), address: text(p.address, "address").slice(0, 2000), title: text(p.title, "title").slice(0, 300),
    tab: integer(p.tab, "tab"), tabs: integer(p.tabs, "tabs"), turn: oneOf(p.turn, "turn", ["bot", "person"]), ...(p.asks === undefined ? {} : { asks: text(p.asks, "asks") }), ...(p.words === undefined ? {} : { words: text(p.words, "words") }), ...(p.queued === true ? { queued: true } : {}),
  }
}

type What = { do: string; bot?: string; [more: string]: unknown }

export function openBrowser(server: Pick<Server, "db" | "access" | "personalSpace" | "space">, chats: Chats, commands: Pick<Commands, "ready" | "preparing">, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, home: () => string[], far: ReturnType<typeof openReaches>) {
  /** `home`: what else is home, as the owner says. */
  const send = (a: Access, runner: string, what: What, how: Parameters<RunnerAsks["ask"]>[4]) => runnerAsks.ask(a, runner, "browser", { ...what, home: home(), ...(what.bot === undefined ? {} : { reach: { ...far(a, what.bot), run, at: ++sent } }) }, how)
  let sent = 0
  const run = randomUUID()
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
    chats.open(a).prepare("UPDATE bots SET browsed = 1 WHERE browsed = 0 AND id = ?").run(bot)
    return bot
  }
  async function ask(a: Access, what: What, how: Parameters<RunnerAsks["ask"]>[4] = {}): Promise<unknown> {
    const runner = await reach(a, how.signal)
    used.add(a.space)
    await tidy(a, runner)
    return send(a, runner, what, how)
  }

  /** Removes what was kept of bots and chats that were deleted while that computer couldn't be told. */
  function tidy(a: Access, runner: string): Promise<void> {
    const doing = tidied.getOrInsertComputed(a.space, async () => {
      const to = (what: What) => send(a, runner, what, { most: 1 << 22 }), db = chats.open(a)
      const kept = list(await to({ do: "kept" }), "kept", (x) => { const k = object(x, "bot"); return { bot: text(k.bot, "bot"), chats: list(k.chats, "chats", (c) => text(c, "chat")) } })
      for (const { bot, chats: its } of kept) {
        if (!db.prepare("SELECT 1 FROM bots WHERE id = ?").get(bot)) { await to({ do: "dropBot", bot }); continue }
        for (const chat of its) if (!db.prepare("SELECT 1 FROM chats WHERE id = ?").get(chat)) await to({ do: "dropChat", bot, chat })
      }
    })
    doing.catch(() => tidied.delete(a.space))
    return doing
  }
  /** A bot or a chat of theirs was deleted. `start`: also if the computer that browsers run on has to be started for it. Otherwise, or if it can't be, it is done before the browser is next used. */
  function gone(a: Access, start = false): void {
    tidied.delete(a.space)
    void (async () => {
      if (start || used.has(a.space)) await tidy(a, await reach(a))
    })().catch(() => {})
  }

  return {
    /** Throws Refused if there is no browser for this person, and OutcomeUnknown if nobody knows what happened. `queued`: told when it waits because as many browsers run already as may, and when it doesn't anymore. */
    act: async (a: Access, chat: string, act: Act, signal?: AbortSignal, queued?: (is: boolean) => void): Promise<Done> => parseDone(await ask(a, { do: "act", bot: uses(a, chat), chat, act }, { signal, part: (p) => queued?.(object(p, "part").queued === true), most: act.do === "look" ? mostPicture : mostText })),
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
    hold: (a: Access, chat: string, signal: AbortSignal): void => { ask(a, { do: "hold", bot: botOf(a, chat), chat }, { signal }).catch(() => {}) },
    /** The person has it from now on, and nothing of the bot's goes on. */
    takeOver: async (a: Access, chat: string): Promise<void> => { await ask(a, { do: "takeOver", bot: uses(a, chat), chat }) },
    handBack: async (a: Access, chat: string): Promise<void> => { await ask(a, { do: "handBack", bot: botOf(a, chat), chat }) },
    /** False if it didn't count, because the person doesn't have the browser. */
    input: async (a: Access, chat: string, input: Input): Promise<boolean> => await ask(a, { do: "input", bot: botOf(a, chat), chat, input }) === true,
    /** Until `signal`. The next picture comes when `send` is done with one. */
    watch: async (a: Access, chat: string, send: (p: Picture) => Promise<void> | void, signal: AbortSignal): Promise<void> => { await ask(a, { do: "watch", bot: botOf(a, chat), chat }, { signal, part: (p) => send(parsePicture(p)) }) },
    gone,
    /** How far this bot may go was changed. What is open and may not be any more ends, if its browser runs, also one from before the server started. Otherwise it counts from the next start. Throws if that computer doesn't answer, since then nobody knows. */
    async goes(a: Access, bot: string): Promise<void> {
      try { commands.ready(a) } catch (e) { if (e instanceof Refused) return; throw e } // no such computer, so nothing is open there
      await send(a, await reach(a), { do: "reach", bot }, {})
    },
    /** A computer is there again. How far a bot may go can have changed while it wasn't, and a page that is open there doesn't wait for the bot's next step. */
    back(runner: string): void {
      const person = server.db.prepare("SELECT person FROM runners WHERE id = ? AND kind = 'local'").get(runner)?.person as string | undefined, space = person && server.personalSpace(person)
      if (!person || !space) return // nobody else's browser gets anywhere
      const a = server.access(person, space)
      for (const { id } of server.space(a).prepare("SELECT id FROM bots WHERE browsed = 1").all() as { id: string }[]) void send(a, runner, { do: "reach", bot: id }, {}).catch(() => {}) // if it is gone again, this comes again
    },
  }
}
export type BrowserOf = ReturnType<typeof openBrowser>
