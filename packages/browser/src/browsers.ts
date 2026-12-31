// A person's browsers: one for each bot, with its own profile, and in it tabs
// for each chat. Everything a bot does goes through `act`, and everything the
// person does through `input`. Only one of the two has the page at a time.
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { startChromium, type BrowserContext, type CDPSession, type Dialog, type Frame, type Page } from "./box.ts"
import { openKept, type Kept as KeptTabs } from "./kept.ts"
import { NoBrowser, type Place } from "./place.ts"
import { openSecrets, valuesIn, type Secrets } from "./secrets.ts"
import { openSites, type Sites } from "./sites.ts"
import { changed, found, linesOf, piece, type Part } from "./text.ts"

/** `page`: the number that the bot read last. It has to come with everything that changes something, once there is a page. `may`: the hosts where the person said yes. It never comes from the bot. */
export type Act = { page?: number; may?: string[] } & (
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
/** `unknown`: it may have happened or not, and nothing repeats it. `why` is for the bot. `waits`: the person still has the browser. `site`: nothing was done, because it is signed in to this one and may not act there without a yes. */
export type Done = { done: "yes" | "no" | "unknown"; why?: string; waits?: true; site?: string; page?: Seen }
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
/** `jpeg` is missing when only the rest changed. `asks`: the page waits for an answer to this. `words`: in words, and it suggests these. */
export type Picture = { jpeg?: Buffer; width: number; height: number; address: string; title: string; tab: number; tabs: number; turn: "bot" | "person"; asks?: string; words?: string }

type Watcher = { send(p: Picture): Promise<void> | void; busy: boolean; late: boolean }
/**
 * `wants`: what it is about to open again. `at`: the screen it is on, which a page can change without another document.
 * `signs`: the person did something in it, or the bot filled in a password, so where that leads counts as signed in. That can still be
 * on its way when the browser is given back, so it holds until the bot goes on there. `password`: the page number at which the bot
 * filled one in. What it does on that page may be what sends it.
 */
type Tab = { page: Page; cdp: CDPSession | undefined; dialog: Dialog | undefined; wants: string | undefined; at: string; signs: boolean; password: number | undefined }
type Chat = {
  id: string; tabs: Tab[]; at: number; page: number; turn: "bot" | "person"
  /** Goes up at every takeover, so that whatever waited knows of it, also if the browser was given back since. */
  taken: number; back: PromiseWithResolvers<void>
  /** What the bot is doing to the page now, and what gives up on it. */
  acting: Promise<unknown> | undefined; stop: AbortController | undefined; queue: Promise<unknown>
  /** What the person typed without a break, for a page that keeps it somewhere else than in a field. */
  typed: string
  watchers: Set<Watcher>; last: { page: Page; jpeg: Buffer; width: number; height: number } | undefined; casting: { page: Page; ready: Promise<unknown> } | undefined
  notes: string[]
  /** Something was typed into the field that has the cursor. */
  touched: boolean
  /** Its tabs are those of the browser that runs now. */
  open: Promise<void> | undefined; opening: boolean
  /** The page as the bot last read it, to tell it later only what changed. */
  read: { number: number; lines: string[] } | undefined
  /** How many calls use it now. Waiting for the person isn't one. */
  using: number
  /** What the person did that hasn't ended yet, and in which page. */
  under: Map<Promise<unknown>, Page>
  gone: boolean
}
type Browser = { bot: string; own: string; context: Promise<BrowserContext> | undefined; kept: KeptTabs; sites: Sites; chats: Map<string, Chat>; used: number; ending: Promise<unknown>; gone: boolean; /** Chromium is there, not only asked for. */ live: boolean }

export type Kept = { bot: string; chats: string[] }

const botId = /^[\w-]{1,64}$/
const mostTabs = 8
const actMs = 5000
const loadMs = 15_000
const refs = /^(f\d+)?e\d+$/
const keys = /^((Control|Shift|Alt)\+)*(Enter|Tab|Backspace|Delete|Escape|Space|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|[a-zA-Z0-9])$/
/** How long a person can do nothing and still count as there. */
const awayMs = 2 * 60_000
const taken = "The person took over the browser."

/** An address that a page may be opened at. Chromium's own pages and files are none. */
function webAddress(address: string): string | undefined {
  const url = URL.parse(/^[a-z][a-z\d+.-]*:/i.test(address) && !/^[\w.-]+:\d+(\/|$)/.test(address) ? address : `https://${address}`)
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url.href : undefined
}

/** What tells one screen of a page from another. Other marks after a # are only places on it. */
function screen(address: string): string {
  const url = URL.parse(address)
  return url ? url.origin + url.pathname + url.search + (/^#[!/]/.test(url.hash) ? url.hash : "") : address
}
/** Why this could never be done, whatever is open. */
function refused(a: Act): string | undefined {
  if (a.do === "open" && !webAddress(a.address)) return "Only web addresses can be opened."
  if ("ref" in a && !refs.test(a.ref)) return "There is nothing with this name on the page."
  if (a.do === "key" && !keys.test(a.key)) return "There is no such key."
}
/** Until it is given up on. What was asked for goes on, and nobody waits for it. */
function unless<T>(signal: AbortSignal | undefined, run: Promise<T>): Promise<T> {
  if (!signal) return run
  const stopped = Promise.withResolvers<never>(), stop = () => stopped.reject(new Stopped())
  if (signal.aborted) stop()
  signal.addEventListener("abort", stop, { once: true })
  return Promise.race([run, stopped.promise]).finally(() => signal.removeEventListener("abort", stop))
}
class Stopped extends Error {}
class Silent extends Error {}
/** What is only looked up in a page, before anything is done there. */
function soon<T>(run: Promise<T>, signal: AbortSignal): Promise<T> {
  const done = new AbortController()
  return Promise.race([unless(signal, run), pause(actMs, undefined, { signal: done.signal }).then(() => { throw new Silent() })]).finally(() => done.abort())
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
  const over = new AbortController()
  let starting: Promise<unknown> = Promise.resolve()

  const secretsOf = (bot: string) => secrets.getOrInsertComputed(bot, openSecrets)
  function browserOf(bot: string): Browser {
    if (!botId.test(bot)) throw new NoBrowser("There is no such bot.")
    return browsers.getOrInsertComputed(bot, () => {
      const own = path.join(place.folder, "browser", bot)
      return { bot, own, context: undefined, kept: openKept(own), sites: openSites(own), chats: new Map(), used: Date.now(), ending: Promise.resolve(), gone: false, live: false }
    })
  }
  function chatOf(b: Browser, id: string): Chat {
    return b.chats.getOrInsertComputed(id, () => {
      const k = b.kept.get(id)
      return { id, tabs: [], at: 0, page: k?.page ?? 0, turn: k?.turn ?? "bot", taken: 0, back: Promise.withResolvers(), acting: undefined, stop: undefined, queue: Promise.resolve(), typed: "", watchers: new Set(), last: undefined, casting: undefined, notes: [], touched: false, open: undefined, opening: false, read: undefined, using: 0, under: new Map(), gone: false }
    })
  }
  const inUse = (b: Browser) => [...b.chats.values()].some((c) => c.using || c.watchers.size || (c.turn === "person" && Date.now() - b.used < awayMs))
  /** Counts as used until it ends. */
  async function using<T>(b: Browser, c: Chat, run: () => Promise<T>): Promise<T> {
    c.using++
    try { return await run() } finally { c.using--; b.used = Date.now() }
  }
  /** It has a page, or had one before the browser was stopped. */
  const has = (b: Browser, c: Chat) => c.tabs.length > 0 || (!c.open && !!b.kept.get(c.id)?.open.length)
  const front = (c: Chat): Tab | undefined => c.tabs[c.at]

  function keep(b: Browser, c: Chat): void {
    if (b.gone || b.chats.get(c.id) !== c) return
    const now = c.open && !c.opening && b.context, old = b.kept.get(c.id), s = secretsOf(b.bot)
    // One that carries a secret isn't written down, only its site.
    const address = (t: Tab) => { const at = t.wants ?? t.page.url(); return s.hideIn(at) === at ? at : URL.parse(at)?.origin ?? "about:blank" }
    b.kept.set(c.id, { page: c.page, turn: c.turn, ...(now ? { at: c.at, open: c.tabs.map(address) } : { at: old?.at ?? 0, open: old?.open ?? [] }) })
  }
  /** Nothing that the bot read before counts now. Saved before anyone hears the new number. */
  function next(b: Browser, c: Chat): void { c.page++; keep(b, c) }

  // Tabs

  async function adopt(b: Browser, c: Chat, page: Page, inFront = true, wants?: string, from?: Tab): Promise<void> {
    if (c.gone) { await page.close().catch(() => {}); return }
    if (c.tabs.some((t) => t.page === page)) return
    if (c.tabs.length >= mostTabs) { c.notes.push(`A page wanted to open another tab, but ${mostTabs} are open already.`); await page.close().catch(() => {}); return }
    const tab: Tab = { page, cdp: undefined, dialog: undefined, wants, at: screen(page.url()), signs: from?.signs ?? false, password: undefined }
    c.tabs.push(tab)
    page.on("popup", (p) => void adopt(b, c, p, true, undefined, tab))
    // When the whole browser ends, its tabs close first. Those are opened again, so this waits to see which it is.
    page.on("close", () => { setTimeout(() => lose(b, c, tab), 50) })
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame() || !b.context) return
      tab.wants = undefined
      if (tab.signs) b.sites.add(page.url())
      const at = screen(page.url())
      if (at !== tab.at && front(c) === tab) next(b, c)
      else keep(b, c)
      tab.at = at
      show(c)
    })
    page.on("filechooser", () => { c.notes.push("The page asked for a file. Files can't be given to a page yet.") })
    page.on("download", () => { c.notes.push("The page offered a download. It wasn't saved.") })
    page.on("dialog", (d) => {
      if (d.type() === "beforeunload") return void d.accept().catch(() => {})
      if (c.turn === "person") { tab.dialog = d; return show(c) }
      c.notes.push(`The page asked: ${JSON.stringify(d.message())}. ${d.type() === "alert" ? "It was closed." : "It was answered with no."}`)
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
    b.live = false
    for (const c of b.chats.values()) { c.tabs = []; c.at = 0; c.open = c.casting = c.last = undefined }
  }

  /** Waits for what still goes on in these pages. A page that doesn't answer is closed and opened again, so that nothing of it comes later. */
  async function quiet(b: Browser, c: Chat, going: Promise<unknown>, pages: () => Iterable<Page>): Promise<void> {
    const ended = () => Promise.race([going.then(() => true), pause(actMs, false)])
    if (await ended()) return
    for (const page of new Set(pages())) {
      const tab = c.tabs.find((x) => x.page === page), { context } = b, inFront = front(c) === tab
      if (!tab || !context) continue
      const address = webAddress(tab.wants ?? page.url()), again = await context.then((x) => x.newPage()).catch(() => undefined)
      if (!again) continue
      // It can have answered meanwhile.
      if (![...pages()].includes(page)) { await again.close().catch(() => {}); continue }
      lose(b, c, tab)
      c.notes.push("A page didn't answer anymore and was opened again. What was typed but not sent is gone.")
      await adopt(b, c, again, inFront, address)
      await Promise.race([page.close().catch(() => {}), pause(actMs)])
      if (address) void again.goto(address, { waitUntil: "commit", timeout: loadMs }).catch(() => {})
    }
    if (await ended()) return
    await stop(b) // which ends everything in it
    await going
  }

  /** Two at once would each see room for one. So one after the other. */
  async function room(b: Browser): Promise<void> {
    for (;;) {
      const run = [...browsers.values()].filter((x) => x !== b && x.live)
      if (run.length < most) return
      const idle = run.filter((x) => !inUse(x)).sort((x, y) => x.used - y.used)[0]
      if (idle) await stop(idle)
      else await pause(200)
      if (over.signal.aborted || b.gone) throw new NoBrowser("Fenir is closing.")
    }
  }
  function contextOf(b: Browser): Promise<BrowserContext> {
    b.used = Date.now()
    if (over.signal.aborted || b.gone) return Promise.reject(new NoBrowser(b.gone ? "There is no such bot." : "Fenir is closing."))
    if (b.context) return b.context
    const start = starting.then(async () => {
      await b.ending
      await room(b)
      if (over.signal.aborted || b.gone) throw new NoBrowser("Fenir is closing.")
      const context = await startChromium(place, b.own, o.program), [first] = context.pages()
      // It was stopped before it was there. Whoever did that waits for it, and closes it.
      if (b.context === start) b.live = true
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
    if (c.gone) throw new NoBrowser("This chat is gone.")
    c.open ??= (async () => {
      const k = b.kept.get(c.id), open = k?.open.slice(0, mostTabs) ?? []
      if (!open.length) return
      c.opening = true
      try {
        const loads: Promise<unknown>[] = []
        for (const address of open) {
          const page = await context.newPage(), web = webAddress(address)
          await adopt(b, c, page, false, web)
          loads.push(web ? page.goto(web, { timeout: loadMs, waitUntil: "domcontentloaded" }).catch(() => {}) : Promise.resolve())
        }
        c.at = Math.min(k!.at, c.tabs.length - 1)
        await loads[c.at]
        c.notes.push("The browser was closed since, and its pages were opened again. What was typed but not sent is gone.")
      } finally { c.opening = false }
      next(b, c)
      await cast(c)
    })().catch(async () => {
      // What is kept stays as it was, so the next one can try again.
      const tabs = c.tabs.splice(0)
      c.open = undefined
      for (const t of tabs) await t.page.close().catch(() => {})
      throw new NoBrowser("The browser's pages couldn't be opened again.")
    })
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
      const last = c.read && { ...c.read, lines: c.read.lines.map((l) => s.hide(l)) }, same = how.after && last?.number === number ? changed(last.lines, lines) : undefined
      c.read = { number, lines }
      const notes = c.notes.splice(0).map((n) => s.hide(n).slice(0, 600)), several = c.tabs.length > 1 ? [`Tabs: ${c.tabs.map((t, i) => `${i + 1} ${s.hideIn(t.page.url()).slice(0, 80)}${i === c.at ? " (in front)" : ""}`).join(", ")}`] : []
      // If it still changes, this has the number of what was read. Acting on it is refused then.
      return { number, text: [
        `Page ${number}: ${s.hide(title).slice(0, 200)}`, s.hideIn(page.url()).slice(0, 500), ...several, ...notes, "",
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

  async function perform(b: Browser, c: Chat, context: BrowserContext, a: Act, signal: AbortSignal): Promise<Pick<Done, "done" | "why" | "site">> {
    const no = (why: string) => ({ done: "no" as const, why }), yes = { done: "yes" as const }
    if (signal.aborted) return no("This was stopped.")
    if (a.do === "open") {
      if (a.tab === "new" && c.tabs.length >= mostTabs) return no(`${mostTabs} tabs are open already. Close one first.`)
      if (a.tab === "new" || !front(c)) await adopt(b, c, await context.newPage())
      const tab = front(c)
      if (!tab) return no("No page is open.")
      const { page } = tab
      if (signal.aborted) return no("This was stopped.")
      tab.signs = false
      tab.password = undefined
      try { await settle(page, () => page.goto(webAddress(a.address)!, { waitUntil: "domcontentloaded", timeout: loadMs, signal }), signal) } catch (e) {
        // So that it doesn't come later, into whatever the person does then.
        if (signal.aborted) await front(c)?.cdp?.send("Page.stopLoading").catch(() => {})
        return wentWrong(e, true)
      }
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
    const options = { timeout: actMs, signal }
    let acted = false
    try {
      if (a.do === "click" || a.do === "type" || a.do === "choose" || a.do === "key") {
        // The model made it up. Waiting for it to turn up helps nobody.
        if ("ref" in a && !await page.locator(`aria-ref=${a.ref}`).count()) return no("There is nothing called that on this page.")
        const field = "ref" in a ? await soon(page.locator(`aria-ref=${a.ref}`).elementHandle(options), signal) : undefined, frame = await soon(field ? field.ownerFrame() : focused(page), signal)
        const password = a.do === "type" && !!field && await soon(field.evaluate((e) => (e as HTMLInputElement).type === "password"), signal)
        void field?.dispose().catch(() => {})
        const site = b.sites.asks(page.url(), a.may) ?? (frame ? b.sites.asks(frame.url(), a.may) : undefined)
        if (site) return { ...no(`This was not done. The browser is signed in to ${site}, and acting there needs the person's yes.`), site }
        if (password) { b.sites.add(page.url()); if (frame) b.sites.add(frame.url()); tab.password = c.page }
        tab.signs = tab.password === c.page
      }
      if (signal.aborted) return no("This was stopped.")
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
    } catch (e) {
      if (e instanceof Silent) return no("The page doesn't answer.")
      if (e instanceof Stopped) return no("This was stopped.")
      return wentWrong(e, acted)
    }
  }

  /** The frame that gets what is typed. */
  async function focused(page: Page): Promise<Frame> {
    for (let frame: Frame = page.mainFrame(); ;) {
      const at = await frame.evaluateHandle(() => document.activeElement), inner = await at.asElement()?.contentFrame()
      void at.dispose().catch(() => {})
      if (!inner) return frame
      frame = inner
    }
  }

  /** Whether the person handed it back in time. */
  async function handedBack(c: Chat, signal: AbortSignal | undefined): Promise<boolean> {
    const done = new AbortController(), end = AbortSignal.any([done.signal, over.signal, ...(signal ? [signal] : [])])
    try {
      const late = pause(waitMs, undefined, { signal: end, ref: false }).then(() => {}, () => {})
      while (c.turn === "person" && !end.aborted) if (await Promise.race([c.back.promise.then(() => true), late.then(() => false)]) === false) break
      return c.turn === "bot"
    } finally { done.abort() }
  }

  async function act(bot: string, chat: string, a: Act, signal?: AbortSignal): Promise<Done> {
    const b = browserOf(bot), c = chatOf(b, chat), before = c.taken, had = c.turn
    /** What was asked before the person had the browser is never done after it. */
    const afterPerson = async (first: Pick<Done, "done" | "why">): Promise<Done> => {
      const back = await handedBack(c, signal)
      if (c.gone) return { ...first, why: "This chat is gone." }
      if (!back) return { ...first, waits: true, why: `${first.why} They still have it.` }
      return { ...first, why: `${first.why} They have given it back, and the page may be another one now. Decide again from what it shows.`, ...await looked() }
    }
    const look = async (how?: Parameters<typeof see>[2]): Promise<{ page?: Seen }> => {
      if (!has(b, c)) return {}
      const page = await using(b, c, async () => { await unless(signal, ready(b, c)); return see(b, c, how) })
      if (page) return { page }
      return c.turn === "person" && await handedBack(c, signal) ? look() : {}
    }
    /** How it went is said also when there is nothing to look at anymore. */
    const looked = (how?: Parameters<typeof see>[2]) => look(how).catch((e) => { if (e instanceof NoBrowser) return {}; throw e })
    const notDone = { done: "no" as const, why: `This was not done. ${taken}` }

    const mine = c.queue.then(async (): Promise<Done> => {
      if (signal?.aborted) return { done: "no", why: "This was stopped." }
      if (had === "person" || c.turn === "person" || c.taken !== before) return afterPerson(notDone)
      const why = refused(a) ?? (a.do !== "open" && !has(b, c) ? "No page is open." : undefined)
      if (why) return { done: "no", why }
      const result = await using(b, c, async (): Promise<Pick<Done, "done" | "why" | "site"> & { page?: Seen }> => {
        const context = await unless(signal, ready(b, c))
        // Starting takes a while, and the person can take over in it.
        if (c.taken !== before) return notDone
        if (a.do === "read" || a.do === "find") {
          if (!front(c)) return { done: "no", why: "No page is open." }
          const page = await see(b, c, a.do === "read" ? { from: a.from } : { words: a.words })
          return page && c.taken === before ? { done: "yes", page } : notDone
        }
        if (a.page === undefined ? front(c) : a.page !== c.page) {
          if (!front(c)) return { done: "no", why: "This was not done, because no page is open anymore. Open one without a page number." }
          return { done: "no", why: a.page === undefined ? "This was not done. Say which page it is for, by its number." : "This was not done, because the page has changed since you read it. Decide again from what it shows now." }
        }
        const stop = c.stop = new AbortController(), settled = Promise.withResolvers<void>()
        c.acting = settled.promise
        try {
          const how = await perform(b, c, context, a, AbortSignal.any([stop.signal, over.signal, ...(signal ? [signal] : [])]))
          if (c.taken === before) return how
          return { done: how.done, why: how.done === "yes" ? "This was done. Then the person took over the browser." : how.done === "no" ? notDone.why : `It isn't known whether this took effect. ${taken}` }
        } finally {
          settled.resolve()
          c.acting = c.stop = undefined
        }
      })
      if (result.page || (result.site && c.taken === before)) return result // the same can be asked again after a yes, as long as the page is the same
      // Outside of what a takeover waits for.
      if (c.taken !== before) return afterPerson(result as { done: Done["done"]; why: string })
      if (signal?.aborted) return result
      return { ...result, ...await looked({ after: true }) }
    })
    c.queue = mine.catch(() => {})
    try { return await mine } catch (e) {
      if (e instanceof NoBrowser) throw e
      if (e instanceof Stopped) return { done: "no", why: "This was stopped." }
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
    if (await Promise.race([acting.then(() => true), pause(700, false)])) return
    stop?.abort()
    await quiet(b, c, acting, () => { const page = front(c)?.page; return page ? [page] : [] })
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
      await quiet(b, c, Promise.all(c.under.keys()), () => c.under.values())
      await remember(b, c)
      for (const t of c.tabs) if (t.signs) b.sites.add(t.page.url())
      c.turn = "bot"
      next(b, c)
      c.back.resolve()
      show(c)
    })
  }

  /** False if the page refused it. One that takes too long goes on, and handing back waits for it. */
  function under(c: Chat, page: Page, run: Promise<unknown>): Promise<boolean> {
    const mine = run.then(() => true, () => false)
    c.under.set(mine, page)
    void mine.then(() => c.under.delete(mine))
    return Promise.race([mine, pause(actMs, true)])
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
    const address = i.do === "go" ? webAddress(i.address) : undefined
    if (i.do === "go" ? !address : i.do === "key" ? !keys.test(i.key) : !has(b, c)) return false
    return inputs(c, () => using(b, c, async () => {
      await c.acting // which the takeover ends
      const context = await ready(b, c)
      if (c.turn !== "person") return false
      if (i.do === "go" && !front(c)) await adopt(b, c, await context.newPage())
      const tab = front(c)
      if (!tab) return false
      const { page } = tab
      if (i.do === "text" || i.do === "key" || i.do === "down") { tab.signs = true; b.sites.add(page.url()) }
      /** A sign-in can be in a frame, which has a site of its own. */
      const typing = async (type: () => Promise<unknown>) => { b.sites.add((await focused(page)).url()); await type() }
      if (i.do === "text" || (i.do === "key" && /^[a-zA-Z0-9]$/.test(i.key))) {
        const text = i.do === "text" ? i.text : i.key
        c.typed += text
        c.touched = true
        secretsOf(bot).now(chat, c.typed) // before the page has it
        // Typed, a line's end would be Enter, which sends some forms.
        return under(c, page, typing(() => text.length <= 100 && !/[\r\n]/.test(text) ? page.keyboard.type(text) : page.keyboard.insertText(text)))
      }
      if (i.do === "key") {
        const { touched } = c
        if (i.key === "Backspace") c.typed = [...c.typed].slice(0, -1).join("")
        else await remember(b, c)
        // Any other can change what is in the field, and it is looked at again then.
        c.touched = touched && !/Enter|Tab|Escape/.test(i.key)
        return under(c, page, typing(() => page.keyboard.press(i.key)))
      }
      if (i.do !== "move" && i.do !== "wheel" && i.do !== "up") await remember(b, c)
      if (i.do === "tab") {
        if (!c.tabs[i.tab - 1]) return false
        c.at = i.tab - 1
        next(b, c)
        await cast(c)
      } else if (i.do === "go") {
        void page.goto(address!, { waitUntil: "commit", timeout: loadMs }).catch(() => {})
      } else if (i.do === "back") void page.goBack({ waitUntil: "commit", timeout: loadMs }).catch(() => {})
      else {
        // A page that asks something stops here until it is answered.
        const run = async () => {
          await page.mouse.move(i.x, i.y)
          if (i.do === "wheel") await page.mouse.wheel(0, i.by)
          else if (i.do === "down") await page.mouse.down({ clickCount: i.clicks ?? 1 })
          else if (i.do === "up") await page.mouse.up({ clickCount: i.clicks ?? 1 })
        }
        return under(c, page, run())
      }
      return true
    }))
  }

  // Live pictures

  /** To everyone who watches. One that is slow gets the newest when it is ready for it, not all that came between. */
  function show(c: Chat, pictured = false): void {
    for (const w of c.watchers) {
      if (w.busy) { w.late = true; continue }
      w.busy = true
      void (async () => {
        let jpeg = pictured
        do {
          w.late = false
          const tab = front(c), title = tab && !tab.dialog ? await Promise.race([tab.page.title().catch(() => ""), pause(500, "")]) : ""
          if (!c.watchers.has(w)) break
          if (front(c) !== tab) { w.late = true; continue }
          // Never one of another tab: a tap would land somewhere else.
          const last = c.last?.page === tab?.page ? c.last : undefined
          const p: Picture = { width: last?.width ?? 1280, height: last?.height ?? 800, ...(jpeg && last ? { jpeg: last.jpeg } : {}), address: tab?.page.url() ?? "", title, tab: c.at + 1, tabs: c.tabs.length, turn: c.turn, ...(tab?.dialog ? { asks: tab.dialog.message().slice(0, 1000), ...(tab.dialog.type() === "prompt" ? { words: tab.dialog.defaultValue().slice(0, 1000) } : {}) } : {}) }
          try { await w.send(p) } catch { c.watchers.delete(w) }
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
      c.last = { page, jpeg: data, width, height }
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
    /** The bots that have a profile here, each with the chats that had pages open. */
    kept(): Kept[] {
      const at = path.join(place.folder, "browser")
      return fs.existsSync(at) ? fs.readdirSync(at).filter((b) => botId.test(b)).map((bot) => ({ bot, chats: browserOf(bot).kept.chats() })) : []
    },
    running: () => [...browsers.values()].filter((b) => b.context).map((b) => b.bot),
    /** Closes the tabs of a chat that is gone. */
    async dropChat(bot: string, chat: string): Promise<void> {
      const b = browserOf(bot), c = b.chats.get(chat)
      if (c) {
        b.chats.delete(chat) // so nothing of it is kept anymore
        c.gone = true
        c.taken++
        c.turn = "bot"
        c.watchers.clear()
        await cast(c)
        c.stop?.abort()
        c.back.resolve()
        await Promise.race([c.acting, pause(actMs)])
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
      over.abort()
      clearInterval(idle)
      await Promise.all([...browsers.values()].map(stop))
    },
  }
}
export type Browsers = ReturnType<typeof openBrowsers>
