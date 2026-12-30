// A person's browsers: one for each bot, with its own profile, and in it tabs
// for each chat. Everything a bot does goes through `act`, and everything the
// person does through `input`. Only one of the two has the page at a time.
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { NoBrowser, startChromium, type BrowserContext, type CDPSession, type Dialog, type Page, type Place } from "./box.ts"
import { openKept, type Kept } from "./kept.ts"
import { openSecrets, valuesIn, type Secrets } from "./secrets.ts"
import { changed, found, linesOf, piece, type Part } from "./text.ts"

/** `page`: the number that the bot read last. It has to come with everything that changes something, once there is a page. */
export type Act = { page?: number } & (
  | { do: "open"; address: string; tab?: "new" }
  | { do: "read"; from?: number }
  | { do: "find"; words: string }
  | { do: "click"; ref: string }
  | { do: "type"; ref: string; text: string; enter?: boolean }
  | { do: "choose"; ref: string; option: string }
  | { do: "key"; key: string }
  | { do: "scroll"; to: "up" | "down" }
  | { do: "back" }
  | { do: "tab"; tab: number }
  | { do: "close"; tab: number }
)
/** What the bot is given of a page. `number` is its page number. */
export type Seen = { number: number; text: string }
/** `unknown`: it may have happened or not, and nothing repeats it. `why` is for the bot. `waits`: the person still has the browser. */
export type Done = { done: "yes" | "no" | "unknown"; why?: string; waits?: true; page?: Seen }
/** What a person does to the page in front. Places are in the page's own pixels. */
export type Input =
  | { do: "move" | "down" | "up"; x: number; y: number; clicks?: number }
  | { do: "wheel"; x: number; y: number; by: number }
  | { do: "text"; text: string }
  | { do: "key"; key: string }
  | { do: "go"; address: string }
  | { do: "back" }
  | { do: "tab"; tab: number }
  | { do: "answer"; yes: boolean; text?: string }
/** `jpeg` is missing when only the rest changed. `asks`: the page waits for an answer to this. */
export type Picture = { jpeg?: Buffer; width: number; height: number; address: string; title: string; tab: number; tabs: number; turn: "bot" | "person"; asks?: string }

type Watcher = { send(p: Picture): Promise<void> | void; busy: boolean; late: boolean }
type Tab = { page: Page; cdp: CDPSession | undefined; dialog: Dialog | undefined }
type Chat = {
  id: string; tabs: Tab[]; at: number; page: number; turn: "bot" | "person"
  /** Goes up at every takeover, so that whatever waited knows of it, also if the browser was given back since. */
  taken: number; back: PromiseWithResolvers<void>
  /** What the bot is doing now, and what gives up on it. */
  acting: Promise<unknown> | undefined; stop: AbortController | undefined; queue: Promise<unknown>
  /** What the person typed without a break, for a page that keeps it somewhere else than in a field. */
  typed: string
  watchers: Set<Watcher>; last: { jpeg: Buffer; width: number; height: number } | undefined; casting: { page: Page; ready: Promise<unknown> } | undefined
  notes: string[]
  /** Something was typed into the field that has the cursor. */
  touched: boolean
  /** Its tabs are those of the browser that runs now. */
  open: Promise<void> | undefined
  /** The page as the bot last read it, to tell it later only what changed. */
  read: { number: number; lines: string[] } | undefined
}
type Browser = { bot: string; own: string; context: Promise<BrowserContext> | undefined; kept: Kept; chats: Map<string, Chat>; used: number; ending: Promise<unknown>; gone: boolean }

const mostTabs = 8
const actMs = 5000
const loadMs = 15_000
const refs = /^(f\d+)?e\d+$/
const keys = /^((Control|Shift|Alt)\+)*(Enter|Tab|Backspace|Delete|Escape|Space|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|[a-zA-Z0-9])$/
const taken = "The person took over the browser."

/** An address that a page may be opened at. Chromium's own pages and files are none. */
function webAddress(address: string): string | undefined {
  const url = URL.parse(/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[\w.-]+:\d+(\/|$)/.test(address) ? address : `https://${address}`)
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : undefined
}

/** Never what Playwright says, since that quotes the page. `done`: whether it could have happened. */
function wentWrong(e: unknown, acted: boolean): { done: "no" | "unknown"; why: string } {
  const said = (e as Error).message ?? ""
  if (/net::ERR_/.test(said)) return { done: "unknown", why: "The page didn't load." }
  if (acted || /performing \w+ action|Target (page|closed)|has been closed|crashed/.test(said)) return { done: "unknown", why: "It isn't known whether this took effect. Look at the page before you go on, and don't just repeat it." }
  return { done: "no", why: /intercepts pointer events/.test(said) ? "Something on the page covers this." : /not enabled/.test(said) ? "This can't be used now: it is switched off." : /not (visible|stable)/.test(said) ? "This can't be used now: it isn't in view." : "This isn't on the page anymore, or can't be used that way." }
}

/** `most`: how many run at once. `idleMs`: how long one runs that nobody uses. `waitMs`: how long a bot waits for the person to hand the browser back. */
export function openBrowsers(place: Place, o: { most?: number; idleMs?: number; waitMs?: number; program?: string } = {}) {
  const { most = 2, idleMs = 10 * 60_000, waitMs = 30 * 60_000 } = o
  const browsers = new Map<string, Browser>(), secrets = new Map<string, Secrets>()
  let closed = false, starting: Promise<unknown> = Promise.resolve()

  const secretsOf = (bot: string) => secrets.getOrInsertComputed(bot, openSecrets)
  function browserOf(bot: string): Browser {
    if (!/^[\w-]{1,64}$/.test(bot)) throw new NoBrowser("There is no such bot.")
    return browsers.getOrInsertComputed(bot, () => {
      const own = path.join(place.folder, "browser", bot)
      return { bot, own, context: undefined, kept: openKept(own), chats: new Map(), used: Date.now(), ending: Promise.resolve(), gone: false }
    })
  }
  function chatOf(b: Browser, id: string): Chat {
    return b.chats.getOrInsertComputed(id, () => {
      const k = b.kept.get(id)
      return { id, tabs: [], at: 0, page: k?.page ?? 0, turn: k?.turn ?? "bot", taken: 0, back: Promise.withResolvers(), acting: undefined, stop: undefined, queue: Promise.resolve(), typed: "", watchers: new Set(), last: undefined, casting: undefined, notes: [], touched: false, open: undefined, read: undefined }
    })
  }
  const inUse = (b: Browser) => [...b.chats.values()].some((c) => c.acting || c.watchers.size)
  const front = (c: Chat): Tab | undefined => c.tabs[c.at]

  function keep(b: Browser, c: Chat): void {
    if (b.gone || b.chats.get(c.id) !== c) return
    const now = c.open && b.context, old = b.kept.get(c.id)
    b.kept.set(c.id, { page: c.page, turn: c.turn, ...(now ? { at: c.at, open: c.tabs.map((t) => t.page.url()) } : { at: old?.at ?? 0, open: old?.open ?? [] }) })
  }
  /** Nothing that the bot read before counts now. Saved before anyone hears the new number. */
  function next(b: Browser, c: Chat): void { c.page++; keep(b, c) }

  // Tabs

  async function adopt(b: Browser, c: Chat, page: Page, inFront = true): Promise<void> {
    if (c.tabs.some((t) => t.page === page)) return
    if (c.tabs.length >= mostTabs) { c.notes.push(`A page wanted to open another tab, but ${mostTabs} are open already.`); await page.close().catch(() => {}); return }
    const tab: Tab = { page, cdp: undefined, dialog: undefined }
    c.tabs.push(tab)
    page.on("popup", (p) => void adopt(b, c, p))
    // When the whole browser ends, its tabs close first. Those are opened again, so this waits to see which it is.
    page.on("close", () => { setTimeout(() => lose(b, c, tab), 50) })
    page.on("framenavigated", (f) => { if (f === page.mainFrame() && b.context) { keep(b, c); show(c) } })
    page.on("filechooser", () => { c.notes.push("The page asked for a file. Files can't be given to a page yet.") })
    page.on("download", () => { c.notes.push("The page offered a download. It wasn't saved.") })
    page.on("dialog", (d) => {
      if (d.type() === "beforeunload") return void d.accept().catch(() => {})
      if (c.turn === "person") { tab.dialog = d; return show(c) }
      c.notes.push(`The page asked: ${JSON.stringify(secretsOf(b.bot).hide(d.message()).slice(0, 500))}. ${d.type() === "alert" ? "It was closed." : "It was answered with no."}`)
      void (d.type() === "alert" ? d.accept() : d.dismiss()).catch(() => {})
    })
    if (inFront) { c.at = c.tabs.length - 1; next(b, c) }
    // What was read of the old document says nothing about the new one.
    const cdp = await page.context().newCDPSession(page).catch(() => undefined)
    if (!cdp) return
    tab.cdp = cdp
    cdp.on("Page.frameNavigated", ({ frame }) => { if (!frame.parentId && front(c) === tab && b.context) next(b, c) })
    await cdp.send("Page.enable").catch(() => {})
    if (inFront) await cast(c)
  }

  /** A tab was closed. */
  function lose(b: Browser, c: Chat, tab: Tab): void {
    const i = c.tabs.indexOf(tab)
    if (i < 0) return
    c.tabs.splice(i, 1)
    if (i <= c.at) c.at = Math.max(0, c.at - 1)
    c.last = undefined
    next(b, c)
    void cast(c)
    show(c)
  }

  async function stop(b: Browser): Promise<void> {
    const { context } = b
    if (!context) return b.ending as Promise<void>
    for (const c of b.chats.values()) keep(b, c)
    ended(b)
    await (b.ending = context.then((x) => x.close()).catch(() => {}))
  }
  function ended(b: Browser): void {
    b.context = undefined
    for (const c of b.chats.values()) { c.tabs = []; c.at = 0; c.open = c.casting = c.last = undefined }
  }

  /** Two at once would each see room for one. So one after the other. */
  async function room(b: Browser): Promise<void> {
    for (;;) {
      const run = [...browsers.values()].filter((x) => x !== b && x.context)
      if (run.length < most) return
      const idle = run.filter((x) => !inUse(x)).sort((x, y) => x.used - y.used)[0]
      if (idle) await stop(idle)
      else await pause(200)
      if (closed) throw new NoBrowser("Fenir is closing.")
    }
  }
  function contextOf(b: Browser): Promise<BrowserContext> {
    b.used = Date.now()
    if (closed || b.gone) return Promise.reject(new NoBrowser(b.gone ? "There is no such bot." : "Fenir is closing."))
    if (b.context) return b.context
    const start = starting.then(async () => {
      await b.ending
      await room(b)
      const context = await startChromium(place, b.own, o.program), [first] = context.pages()
      context.on("close", () => { if (b.context === start) ended(b) })
      // The first one stays, so that Chromium does too. One that no tab is known to have opened belongs to nobody.
      context.on("page", (p) => { setTimeout(() => { if (p !== first && ![...b.chats.values()].some((c) => c.tabs.some((t) => t.page === p))) void p.close().catch(() => {}) }, 2000).unref() })
      return context
    })
    starting = start.catch(() => {})
    b.context = start
    start.catch(() => { if (b.context === start) b.context = undefined })
    return start
  }

  /** The chat's tabs, open again if the browser was stopped since. */
  async function ready(b: Browser, c: Chat): Promise<BrowserContext> {
    const context = await contextOf(b)
    c.open ??= (async () => {
      const k = b.kept.get(c.id), open = k?.open.slice(0, mostTabs) ?? []
      if (!open.length) return
      for (const address of open) {
        const page = await context.newPage()
        await adopt(b, c, page, false)
        if (webAddress(address)) void page.goto(address, { timeout: loadMs, waitUntil: "commit" }).catch(() => {})
      }
      c.at = Math.min(k!.at, c.tabs.length - 1)
      next(b, c)
      await front(c)?.page.waitForLoadState("domcontentloaded", { timeout: loadMs }).catch(() => {})
      c.notes.push("The browser was closed since, and its pages were opened again. What was typed but not sent is gone.")
    })().catch(() => {})
    await c.open
    return context
  }

  // What the bot reads

  /** What the page's fields hold that nobody may read. False if a part of the page didn't answer. */
  async function gather(b: Browser, page: Page, focused = false): Promise<boolean> {
    const all = await Promise.all(page.frames().map((f) => Promise.race([f.evaluate(valuesIn, focused).catch(() => f.isDetached() ? [] : undefined), pause(1500)])))
    for (const values of all) if (values) secretsOf(b.bot).add(...values)
    return all.every((v) => v !== undefined)
  }
  async function see(b: Browser, c: Chat, how: { from?: number | undefined; words?: string; after?: true } = {}): Promise<Seen | undefined> {
    const s = secretsOf(b.bot)
    for (let tries = 0; ; tries++) {
      const tab = front(c)
      if (!tab) return
      const number = c.page, { page } = tab
      let lines: string[], title = ""
      try {
        // Before and after, since a field can be filled in between.
        const before = await gather(b, page), parts = await page.ariaSnapshotJSON({ mode: "ai", timeout: actMs }) as Part[]
        title = await Promise.race([page.title(), pause(1500, "")])
        const after = await gather(b, page)
        lines = linesOf(parts, s, !before || !after)
      } catch (e) {
        if (tries < 3 && c.turn === "bot") { await pause(200); continue }
        lines = ["(This page can't be read now.)"]
      }
      if (c.turn !== "bot") return
      if (c.page !== number && tries < 3) continue // it became another page meanwhile
      const last = c.read, same = how.after && last?.number === c.page ? changed(last.lines, lines) : undefined
      c.read = { number: c.page, lines }
      const notes = c.notes.splice(0), several = c.tabs.length > 1 ? [`Tabs: ${c.tabs.map((t, i) => `${i + 1} ${s.hideIn(t.page.url()).slice(0, 80)}${i === c.at ? " (in front)" : ""}`).join(", ")}`] : []
      return { number: c.page, text: [
        `Page ${c.page}: ${s.hide(title).slice(0, 200)}`, s.hideIn(page.url()).slice(0, 500), ...several, ...notes, "",
        same ?? (how.words === undefined ? piece(lines, how.from) : found(lines, how.words)),
      ].join("\n") }
    }
  }

  // What the bot does

  /** Waits for what an action set off: another page, or what the page fetches for it. */
  async function settle(page: Page, run: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
    const open = new Set<object>()
    let last = Date.now()
    const begin = (r: { resourceType(): string }) => { if (/document|xhr|fetch|script/.test(r.resourceType())) { open.add(r); last = Date.now() } }
    const end = (r: object) => { if (open.delete(r)) last = Date.now() }
    page.on("request", begin); page.on("requestfinished", end); page.on("requestfailed", end)
    try {
      await run()
      for (const until = Date.now() + 4000; Date.now() < until && !signal.aborted && !page.isClosed() && (open.size > 0 || Date.now() - last < 250);) await pause(50)
      await page.waitForLoadState("domcontentloaded", { timeout: loadMs, signal }).catch(() => {})
    } finally { page.off("request", begin); page.off("requestfinished", end); page.off("requestfailed", end) }
  }

  async function perform(b: Browser, c: Chat, context: BrowserContext, a: Act, signal: AbortSignal): Promise<Pick<Done, "done" | "why">> {
    const no = (why: string) => ({ done: "no" as const, why }), yes = { done: "yes" as const }
    if (a.do === "open") {
      const address = webAddress(a.address)
      if (!address) return no("Only web addresses can be opened.")
      if (a.tab === "new" && c.tabs.length >= mostTabs) return no(`${mostTabs} tabs are open already. Close one first.`)
      if (a.tab === "new" || !front(c)) await adopt(b, c, await context.newPage())
      const { page } = front(c)!
      try { await page.goto(address, { waitUntil: "domcontentloaded", timeout: loadMs, signal }) } catch (e) {
        // So that it doesn't come later, into whatever the person does then.
        if (signal.aborted) await front(c)?.cdp?.send("Page.stopLoading").catch(() => {})
        return wentWrong(e, true)
      }
      await settle(page, async () => {}, signal)
      return yes
    }
    const tab = front(c)
    if (!tab) return no("No page is open.")
    const { page } = tab
    if (a.do === "tab" || a.do === "close") {
      const other = c.tabs[a.tab - 1]
      if (!other) return no("There is no such tab.")
      if (a.do === "close") { await other.page.close(); lose(b, c, other) }
      else { c.at = a.tab - 1; next(b, c); await cast(c) }
      return yes
    }
    if ("ref" in a && !refs.test(a.ref)) return no("There is nothing with this name on the page.")
    if (a.do === "key" && !keys.test(a.key)) return no("There is no such key.")
    const options = { timeout: actMs, signal }
    let acted = false
    try {
      await settle(page, async () => {
        switch (a.do) {
          case "click": return page.locator(`aria-ref=${a.ref}`).click(options)
          case "type": {
            const field = page.locator(`aria-ref=${a.ref}`)
            await field.fill(a.text, options)
            if (a.enter) { acted = true; await field.press("Enter", options) }
            return
          }
          case "choose": return page.locator(`aria-ref=${a.ref}`).selectOption({ label: a.option }, options)
          case "key": acted = true; return page.keyboard.press(a.key)
          case "scroll": return page.mouse.wheel(0, a.to === "down" ? 640 : -640)
          case "back": acted = true; return page.goBack({ waitUntil: "domcontentloaded", ...options })
        }
      }, signal)
      return yes
    } catch (e) { return wentWrong(e, acted) }
  }

  /** Whether the person handed it back in time. */
  async function handedBack(c: Chat, signal: AbortSignal | undefined): Promise<boolean> {
    const over = new AbortController(), end = signal ? AbortSignal.any([signal, over.signal]) : over.signal
    try {
      const late = pause(waitMs, undefined, { signal: end, ref: false }).then(() => {}, () => {})
      while (c.turn === "person" && !end.aborted) if (await Promise.race([c.back.promise.then(() => true), late.then(() => false)]) === false) break
      return c.turn === "bot"
    } finally { over.abort() }
  }

  async function act(bot: string, chat: string, a: Act, signal?: AbortSignal): Promise<Done> {
    const b = browserOf(bot), c = chatOf(b, chat), before = c.taken, had = c.turn
    /** What was asked before the person had the browser is never done after it. */
    const afterPerson = async (first: Pick<Done, "done" | "why">): Promise<Done> => {
      if (!await handedBack(c, signal)) return { ...first, waits: true, why: `${first.why} They still have it.` }
      return { ...first, why: `${first.why} They have given it back, and the page may be another one now. Decide again from what it shows.`, ...await look() }
    }
    const look = async (how?: Parameters<typeof see>[2]): Promise<{ page?: Seen }> => {
      await ready(b, c)
      const page = await see(b, c, how)
      if (page) return { page }
      return c.turn === "person" && await handedBack(c, signal) ? look() : {}
    }
    const notDone = { done: "no" as const, why: `This was not done. ${taken}` }

    const mine = c.queue.then(async (): Promise<Done> => {
      if (signal?.aborted) return { done: "no", why: "This was stopped." }
      if (had === "person" || c.turn === "person" || c.taken !== before) return afterPerson(notDone)
      const stop = c.stop = new AbortController(), settled = Promise.withResolvers<void>()
      const stopped = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal
      c.acting = settled.promise
      let result: Pick<Done, "done" | "why">
      try {
        const context = await ready(b, c)
        // Starting takes a while, and the person can take over in it.
        if (c.taken !== before) result = notDone
        else if (a.do === "read" || a.do === "find") {
          if (!front(c)) return { done: "no", why: "No page is open." }
          const page = await see(b, c, a.do === "read" ? { from: a.from } : { words: a.words })
          if (page && c.taken === before) return { done: "yes", page }
          result = notDone
        } else if (front(c) && a.page !== c.page) {
          return { done: "no", why: a.page === undefined ? "This was not done. Say which page it is for, by its number." : "This was not done, because the page has changed since you read it. Decide again from what it shows now.", ...await look() }
        } else {
          result = await perform(b, c, context, a, stopped)
          if (c.taken !== before) result = { done: result.done, why: result.done === "yes" ? `This was done. Then the person took over the browser.` : result.done === "no" ? notDone.why : `It isn't known whether this took effect. ${taken}` }
        }
      } finally {
        b.used = Date.now()
        settled.resolve()
        c.acting = c.stop = undefined
      }
      // Outside of what a takeover waits for.
      if (c.taken !== before) return afterPerson(result as { done: Done["done"]; why: string })
      if (signal?.aborted) return result
      return { ...result, ...await look({ after: true }) }
    })
    c.queue = mine.catch(() => {})
    try { return await mine } catch (e) {
      if (e instanceof NoBrowser) throw e
      return wentWrong(e, true)
    }
  }

  // The person

  /** Takes it at once: nothing new starts and nothing is read. Gives back when what the bot was doing has ended too. */
  async function takeOver(bot: string, chat: string): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat)
    if (c.turn === "bot") {
      c.turn = "person"
      c.taken++
      c.typed = ""
      c.back = Promise.withResolvers()
      next(b, c)
      show(c)
    }
    const { acting, stop } = c
    if (!acting) return
    // It mostly ends by itself in a moment, and then it is known how.
    if (!await Promise.race([acting.then(() => true), pause(700).then(() => false)])) { stop?.abort(); await acting }
  }

  /** Remembers what the person typed, so that nothing of it is read later. */
  async function remember(b: Browser, c: Chat): Promise<void> {
    const tab = front(c), { typed, touched } = c
    c.typed = ""
    c.touched = false
    secretsOf(b.bot).add(typed)
    secretsOf(b.bot).now(c.id, "")
    if (tab && !tab.dialog && touched) await gather(b, tab.page, true)
  }

  async function handBack(bot: string, chat: string): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat)
    if (c.turn === "bot") return
    await inputs(c, async () => {
      for (const t of c.tabs) { const d = t.dialog; t.dialog = undefined; await d?.dismiss().catch(() => {}) }
      await remember(b, c)
      c.turn = "bot"
      next(b, c)
      c.back.resolve()
      show(c)
    })
  }

  const lines = new WeakMap<Chat, Promise<unknown>>()
  /** In the order they came. */
  function inputs<T>(c: Chat, run: () => Promise<T>): Promise<T> {
    const mine = (lines.get(c) ?? Promise.resolve()).then(run)
    lines.set(c, mine.catch(() => {}))
    return mine
  }

  /** False: it didn't count, because the bot has the browser or there is no page for it. */
  async function input(bot: string, chat: string, i: Input): Promise<boolean> {
    const b = browserOf(bot), c = chatOf(b, chat)
    if (c.turn !== "person") return false
    // An answer goes ahead of what waits for the page, which waits for it.
    const asked = front(c)
    if (i.do === "answer") {
      const d = asked?.dialog
      if (!d) return false
      if (i.text) secretsOf(bot).add(i.text)
      asked.dialog = undefined
      await (i.yes ? d.accept(i.text) : d.dismiss()).catch(() => {})
      show(c)
      return true
    }
    return inputs(c, async () => {
      if (c.acting) await c.acting
      const context = await ready(b, c)
      if (c.turn !== "person") return false
      b.used = Date.now()
      if (i.do === "go" && !front(c)) await adopt(b, c, await context.newPage())
      const tab = front(c)
      if (!tab) return false
      const { page } = tab
      if (i.do === "text" || (i.do === "key" && /^[a-zA-Z0-9]$/.test(i.key))) {
        const text = i.do === "text" ? i.text : i.key
        c.typed += text
        c.touched = true
        secretsOf(bot).now(chat, c.typed) // before the page has it
        await Promise.race([(text.length <= 100 ? page.keyboard.type(text) : page.keyboard.insertText(text)).catch(() => {}), pause(actMs)])
        return true
      }
      if (i.do === "key") {
        if (!keys.test(i.key)) return false
        if (i.key === "Backspace") c.typed = [...c.typed].slice(0, -1).join("")
        else await remember(b, c)
        await Promise.race([page.keyboard.press(i.key).catch(() => {}), pause(actMs)])
        return true
      }
      if (i.do !== "move" && i.do !== "wheel" && i.do !== "up") await remember(b, c)
      if (i.do === "tab") {
        if (!c.tabs[i.tab - 1]) return false
        c.at = i.tab - 1
        next(b, c)
        await cast(c)
      } else if (i.do === "go") {
        const address = webAddress(i.address)
        if (!address) return false
        void page.goto(address, { waitUntil: "commit", timeout: loadMs }).catch(() => {})
      } else if (i.do === "back") void page.goBack({ waitUntil: "commit", timeout: loadMs }).catch(() => {})
      else {
        // A page that asks something stops here until it is answered.
        const run = async () => {
          await page.mouse.move(i.x, i.y)
          if (i.do === "wheel") await page.mouse.wheel(0, i.by)
          else if (i.do === "down") await page.mouse.down({ clickCount: i.clicks ?? 1 })
          else if (i.do === "up") await page.mouse.up({ clickCount: i.clicks ?? 1 })
        }
        await Promise.race([run().catch(() => {}), pause(actMs)])
      }
      return true
    })
  }

  // Live pictures

  /** To everyone who watches. One that is slow gets the newest when it is ready for it, not all that came between. */
  function show(c: Chat, pictured = false): void {
    const tab = front(c)
    for (const w of c.watchers) {
      if (w.busy) { w.late = true; continue }
      w.busy = true
      void (async () => {
        let jpeg = pictured
        do {
          w.late = false
          const title = tab && !tab.dialog ? await Promise.race([tab.page.title().catch(() => ""), pause(500, "")]) : ""
          await Promise.resolve(w.send({ ...(c.last ? { width: c.last.width, height: c.last.height, ...(jpeg ? { jpeg: c.last.jpeg } : {}) } : { width: 1280, height: 800 }), address: front(c)?.page.url() ?? "", title, tab: c.at + 1, tabs: c.tabs.length, turn: c.turn, ...(front(c)?.dialog ? { asks: front(c)!.dialog!.message().slice(0, 1000) } : {}) })).catch(() => { c.watchers.delete(w) })
          jpeg = true
        } while (w.late && c.watchers.has(w))
        w.busy = false
      })()
    }
  }
  /** Sends pictures of the tab in front, while anyone watches. */
  async function cast(c: Chat): Promise<void> {
    const page = c.watchers.size ? front(c)?.page : undefined
    if (c.casting?.page === page) { await c.casting?.ready; return }
    const old = c.casting
    c.casting = undefined
    if (old) { await old.ready; if (!old.page.isClosed()) await old.page.screencast.stop().catch(() => {}) }
    if (!page || c.casting) return
    const ready = page.bringToFront().then(() => page.screencast.start({ quality: 60, onFrame: ({ data, viewportWidth: width, viewportHeight: height }) => {
      if (front(c)?.page !== page) return
      c.last = { jpeg: data, width, height }
      show(c, true)
    } })).catch(() => {})
    c.casting = { page, ready }
    await ready
  }
  /** Until `signal` says it's over. Pictures are only sent, never saved. */
  async function watch(bot: string, chat: string, send: Watcher["send"], signal: AbortSignal): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat), w: Watcher = { send, busy: false, late: false }
    signal.throwIfAborted()
    c.watchers.add(w)
    signal.addEventListener("abort", () => { c.watchers.delete(w); b.used = Date.now(); if (!c.watchers.size) void cast(c) }, { once: true })
    // Looking at a chat that has no page starts nothing.
    try { if (b.context || b.kept.get(chat)?.open.length) await ready(b, c) } catch (e) { c.watchers.delete(w); throw e }
    await cast(c)
    show(c, !!c.last)
  }

  const idle = setInterval(() => {
    for (const b of browsers.values()) if (b.context && !inUse(b) && Date.now() - b.used >= idleMs) void stop(b)
  }, Math.min(idleMs / 4, 30_000))
  idle.unref()

  return {
    act, takeOver, handBack, input, watch,
    /** Who has the browser in a chat, also when it isn't running. */
    turn: (bot: string, chat: string) => chatOf(browserOf(bot), chat).turn,
    running: () => [...browsers.values()].filter((b) => b.context).map((b) => b.bot),
    /** Closes the tabs of a chat that is gone. */
    async dropChat(bot: string, chat: string): Promise<void> {
      const b = browserOf(bot), c = b.chats.get(chat)
      if (c) {
        b.chats.delete(chat) // so nothing of it is kept anymore
        c.taken++
        c.turn = "bot"
        c.stop?.abort()
        c.back.resolve()
        await c.acting
        for (const t of [...c.tabs]) await t.page.close().catch(() => {})
      }
      b.kept.drop(chat)
    },
    /** Deletes a bot's profile with all its sign-ins. */
    async dropBot(bot: string): Promise<void> {
      const b = browserOf(bot)
      b.gone = true
      for (const c of b.chats.values()) { c.stop?.abort(); c.turn = "bot"; c.back.resolve() }
      await stop(b)
      browsers.delete(bot)
      secrets.delete(bot)
      fs.rmSync(b.own, { recursive: true, force: true })
    },
    async close(): Promise<void> {
      closed = true
      clearInterval(idle)
      await Promise.all([...browsers.values()].map(stop))
    },
  }
}
export type Browsers = ReturnType<typeof openBrowsers>
