// The bots' browser in the app, between Fenir's server, which says what a bot does in it, and Fenir's page, which
// says where in the window it is and draws what is around it.
import { once } from "node:events"
import fs from "node:fs"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { clipboard, type BrowserWindow, type IpcMainInvokeEvent, type Rectangle, type Session, type WebContents } from "electron"
import type { Input, Stand } from "@fenir/browser/pages"
import { openWayOut } from "@fenir/home"
import { id, isId, list, object, text } from "@fenir/protocol"
import { openAsks, type Doing } from "../../runner/src/asks.ts"
import { doInBrowser } from "../../runner/src/browser-asks.ts"
import { openKept } from "./kept.ts"
import { openPages, type Pages } from "./pages.ts"
import { openWay } from "./way.ts"

/** What Fenir's page can ask for. `show`: the browser of this chat's bot is to be seen at this place, if it is free to come here. */
export type Ask =
  | { do: "show"; bot: string; chat: string }
  | { do: "at"; at: Rectangle | null }
  | { do: "hide" }
  | { do: "turn"; turn: "bot" | "person" }
  | { do: "input"; input: Input }
/** What it hears. `away`: the browser isn't here, since the bot is in the middle of something where it is. */
export type Told = { chat: string } & ({ stand: Stand } | { away: true } | { problem: string })

type Shown = { bot: string; chat: string; space: string; pages: Pages; at: Rectangle | null; stand: Stand | undefined; on: { target: string; contents: WebContents } | undefined; /** The page in which the person chooses files themselves. */ chooses: string | undefined; over: AbortController }

/** For how long the connection can be gone before Fenir lets a browser go on elsewhere. */
const goneMs = 3000
/** A browser that was given back, which its Fenir hasn't heard yet. `space`: whose it is, since someone else can sign in here. */
type Back = { at: string; space: string; chat: string }

/** `fenir`: the address of the person's Fenir, and `own`: where they are signed in to it. */
export function openBotBrowser(o: { folder: string; own: Session; fenir: () => string | undefined; window: () => BrowserWindow | undefined }) {
  const spaces = new Map<string, Promise<{ pages: Pages; close(): Promise<void> }>>()
  let home: string[] = [], doors: string[] = [], shown: Shown | undefined, asks: { at: string; close(): Promise<void> } | undefined, turn = 0, gone: NodeJS.Timeout | undefined, unsure: NodeJS.Timeout | undefined
  const call = (method: string, at: string, body?: object) => o.own.fetch(`${o.fenir()}${at}`, { method, headers: { origin: o.fenir()! }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15_000) })

  /** One person's pages. Another who signs in here has others, and never gets at these. */
  const of = (space: string) => spaces.getOrInsertComputed(space, () => {
    const opening = (async () => {
      const folder = path.join(o.folder, "browsers", space), filter = openWayOut(openWay({ networks: () => home, doors: () => doors, at: o.fenir }))
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
      filter.listen(0, "127.0.0.1")
      await once(filter, "listening")
      const pages = openPages({ folder, wayOut: `127.0.0.1:${(filter.address() as AddressInfo).port}` }, {
        theirs: (c) => shown?.on?.contents === c && shown.pages.browsers.turn(shown.bot, shown.chat) === "person",
        touched: (c, how) => {
          const s = shown
          if (s?.on?.contents !== c) return
          void s.pages.browsers.touch(s.bot, s.chat, how).catch(() => {})
          forget((x) => x.chat === s.chat) // they have it again
          choose(s) // before the page opens anything for this very click
        },
      })
      return { pages, close: async () => { await pages.close(); filter.close(); filter.closeAllConnections() } }
    })()
    opening.catch(() => spaces.delete(space))
    return opening
  })
  const doing: Doing = async (space, what, how) => {
    const w = object(what, "what")
    home = list(w.home, "home", (n) => text(n, "network"))
    doors = list(w.doors ?? [] /* an older Fenir names none */, "doors", (d) => text(d, "door"))
    const { pages } = await of(space), s = shown
    // It goes on elsewhere, so what is shown here would only be the old one. The person can bring it back.
    if (w.do === "leave" && s?.pages === pages && s.bot === w.bot) { hide(); tell({ chat: s.chat, problem: "This browser was opened somewhere else." }) }
    return doInBrowser(pages.browsers, w, how)
  }
  /** Fenir can ask from now on, for as long as the person is signed in. */
  function connect(anew = false): void {
    const at = o.fenir()
    if (!at) return
    for (const b of backs()) void given(b)
    if (asks?.at === at && !anew) return
    void asks?.close()
    const fetch = ((to: URL, how: RequestInit) => o.own.fetch(String(to), { ...how, headers: { ...how.headers as Record<string, string>, origin: at } })) as typeof globalThis.fetch
    const mine = asks = { at, close: async () => {} }
    mine.close = openAsks({ address: at, at: "/v1/app", fetch, can: { browser: doing }, up: (is) => {
      if (asks !== mine) return
      clearTimeout(gone)
      clearTimeout(unsure)
      if (is) void back()
      else gone = setTimeout(() => void rest(), goneMs)
    } }).close
  }

  /** Without Fenir no bot uses a browser here, and Fenir may let it go on elsewhere. A sign-in that is used in two places at once can end in both. The person goes on in the one that they see. */
  async function rest(): Promise<void> {
    for (const opening of spaces.values()) {
      const open = await opening.catch(() => undefined)
      for (const bot of open?.pages.browsers.running() ?? []) if (shown?.pages !== open!.pages || shown.bot !== bot) await open!.pages.browsers.rest(bot).catch(() => {})
    }
  }
  /** Fenir is there again. What the person sees is only the newest if the browser didn't go on elsewhere meanwhile. */
  async function back(): Promise<void> {
    const s = shown
    if (!s) return
    const { browsers } = s.pages, was = browsers.epoch(s.bot), here = await call("PUT", `/v1/bots/${s.bot}/browser/here`).then(async (r) => (r.ok ? (await r.json() as { here?: boolean }).here : r.status < 500 ? false : undefined)).catch(() => undefined)
    if (shown === s && here === undefined && !closing.signal.aborted) unsure = setTimeout(() => void back(), 3000)
    if (shown === s && here !== undefined && (!here || browsers.epoch(s.bot) !== was)) void show(s.bot, s.chat)
  }

  const keptBacks = openKept<{ backs?: Back[] }>(o.folder, "given-back.json"), backs = () => keptBacks.get().backs ?? [], going = new Set<Back>(), closing = new AbortController()
  const forget = (which: (b: Back) => boolean) => { if (backs().some(which)) keptBacks.set({ backs: backs().filter((b) => !which(b)) }) }
  /** Fenir hears that the bot has its browser back. It is said until Fenir answers, later each time, also after the app was closed: a task can be waiting for it. It takes the browser from nobody who has it again by then. When the bot goes on by itself this isn't needed: that is only while its own call waits here, which goes on then. */
  async function given(b: Back): Promise<void> {
    if (going.has(b)) return
    going.add(b)
    try {
      // For another Fenir it stays until that is open here again, and for another person until they are signed in.
      for (let tries = 0; backs().includes(b) && b.at === o.fenir() && !closing.signal.aborted; tries++) {
        const me = await call("GET", "/v1/me").catch(() => undefined)
        if (me?.ok) {
          const its = (await me.json().catch(() => ({})) as { space?: unknown }).space === b.space, r = its ? await call("PUT", `/v1/chats/${b.chat}/browser/turn`, { turn: "bot", given: true }).catch(() => undefined) : undefined
          if (r?.ok || r?.status === 404 /* the chat is gone */) return forget((x) => x === b)
        }
        await pause(Math.min(500 * 2 ** tries, 30_000), undefined, { signal: closing.signal }).catch(() => {})
      }
    } finally { going.delete(b) }
  }

  const tell = (t: Told) => { const w = o.window(); if (w && !w.isDestroyed()) w.webContents.send("browser", t) }
  /** Who chooses when the page in front asks for a file: whoever has the browser. In a page that nobody sees it is the bot. */
  function choose(s: Shown, who = s.pages.browsers.turn(s.bot, s.chat), target = s.on?.target): void {
    const theirs = who === "person" ? target : undefined
    if (s.chooses === theirs) return
    if (s.chooses) void s.pages.choosing(s.bot, s.chooses, "bot")
    s.chooses = theirs
    if (s.chooses) void s.pages.choosing(s.bot, s.chooses, "person")
  }
  /** Puts the page in front where it belongs: into the window, or to where it rests. */
  function lay(): void {
    const s = shown, w = o.window(), target = s?.stand?.target
    if (!s) return
    if (s.on && s.on.target !== target) { s.pages.show(s.bot, s.on.target); s.on = undefined }
    if (!target) return
    const there = w && !w.isDestroyed() && w.isVisible() && !w.isMinimized() && s.at && s.at.width > 0 && s.at.height > 0 && s.stand!.asks === undefined
    const zoom = there ? w.webContents.getZoomFactor() : 1, by = (n: number) => Math.round(n * zoom)
    const contents = s.pages.show(s.bot, target, there ? { window: w, at: { x: by(s.at!.x), y: by(s.at!.y), width: by(s.at!.width), height: by(s.at!.height) } } : undefined)
    s.on = contents && { target, contents }
  }
  function hide(): void {
    turn++
    const s = shown
    if (!s) return
    shown = undefined
    s.over.abort()
    choose(s, "bot")
    if (s.on) s.pages.show(s.bot, s.on.target)
  }

  async function show(bot: string, chat: string): Promise<void> {
    hide()
    const mine = turn, still = () => mine === turn
    connect()
    try {
      const me = await call("GET", "/v1/me")
      if (!me.ok) throw new Error("You aren’t signed in.")
      const space = id((await me.json() as { space?: unknown }).space, "space") // a folder is named after it
      for (let tries = 0; still(); tries++) {
        const r = await call("PUT", `/v1/bots/${bot}/browser/here`), said = await r.json().catch(() => ({})) as { here?: boolean; error?: string }
        if (!still()) return
        if (r.ok && said.here) break
        // The connection takes a moment, and the bot may be busy for a while.
        if (r.ok) { tell({ chat, away: true }); void spaces.get(space)?.then((x) => x.pages.browsers.rest(bot)).catch(() => {}) } // what was here is old
        else if (r.status !== 409) throw new Error(said.error ?? "Fenir didn’t answer.")
        // What is in the way can take long. They hear of it, and it goes on trying, later each time, for as long as they have it open.
        else if (tries > 20) { if (said.error) tell({ chat, problem: said.error }); await pause(Math.min(500 * 2 ** (tries - 20), 30_000)); continue }
        // Whoever just signed in doesn't wait for its next try.
        else if (tries === 1) connect(true)
        await pause(r.ok ? 3000 : 300)
      }
      if (!still()) return
      const { pages } = await of(space)
      if (!still()) return
      const s: Shown = shown = { bot, chat, space, pages, at: waiting, stand: undefined, on: undefined, chooses: undefined, over: new AbortController() }
      await pages.browsers.stand(bot, chat, (stand) => {
        if (shown !== s) return
        s.stand = stand
        lay()
        choose(s)
        tell({ chat, stand })
      }, s.over.signal)
    } catch (e) { if (still()) tell({ chat, problem: (e as Error).message }) }
  }
  /** Where the page said it goes, which can come before the browser is here. */
  let waiting: Rectangle | null = null

  const number = (x: unknown) => { if (typeof x !== "number" || !Number.isFinite(x)) throw new Error("Not a number"); return Math.max(0, Math.min(20_000, x)) }
  return {
    /** Only ever from Fenir's own page, which main.ts checks. */
    async asked(_: IpcMainInvokeEvent, x: unknown): Promise<unknown> {
      const a = object(x, "ask")
      switch (a.do) {
        case "show": if (!isId(a.bot) || !isId(a.chat)) return; return void show(a.bot, a.chat)
        case "hide": waiting = null; return hide()
        case "at": {
          const at = a.at === null ? null : object(a.at, "at")
          waiting = at && { x: number(at.x), y: number(at.y), width: number(at.width), height: number(at.height) }
          if (shown) { shown.at = waiting; lay() }
          return
        }
        case "turn": {
          if (!shown) return false
          const { pages: { browsers: b }, bot, chat, space } = shown, at = o.fenir()
          await (a.turn === "person" ? b.takeOver(bot, chat) : b.handBack(bot, chat))
          // Work that stopped to wait for this goes on there.
          forget((x) => x.chat === chat)
          if (a.turn === "bot" && at) {
            const back = { at, space, chat }
            keptBacks.set({ backs: [...backs(), back] })
            void given(back)
          }
          return true
        }
        case "input": {
          if (!shown) return false
          const { pages: { browsers: b }, bot, chat } = shown, input = a.input as Input
          if (input.do !== "answer") await b.touch(bot, chat, { press: true })
          return b.input(bot, chat, input)
        }
      }
    },
    /** Fenir's page is open, so a bot can use the browser here from now on if it has no other. */
    connect: () => connect(),
    /** From the app's menu, which no page hears of. */
    paste(): boolean {
      const s = shown, c = s?.on?.contents
      if (!s || !c?.isFocused()) return false
      // Only once what comes is known as the person's. If it can't be read here, what the fields have afterwards counts as that.
      void clipboard.readText().then((text) => ({ text }), () => ({ key: "Unidentified" })).then((how) => s.pages.browsers.touch(s.bot, s.chat, how)).then(() => { if (!c.isDestroyed()) c.paste() }).catch(() => {})
      return true
    },
    /** The window came, went or changed its page. */
    lay, hide,
    async close(): Promise<void> {
      hide()
      clearTimeout(gone)
      clearTimeout(unsure)
      closing.abort()
      // Fenir still gets the last copy of each.
      for (const s of spaces.values()) await s.then((x) => x.close(), () => {})
      await asks?.close()
    },
  }
}
export type BotBrowser = ReturnType<typeof openBotBrowser>
