// A person's browsers: one for each bot, with its own profile, and in it tabs
// for each chat. Everything a bot does goes through `act`, and everything the
// person does through `input`. Only one of the two has the page at a time.
import { createHash, randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { cannot, dense, placesOf, startChromium, type BrowserContext, type CDPSession, type Dialog, type Download, type Frame, type Locator, type Page, type Request, type Response } from "./box.ts"
import { cookiesOf, indexOf, join, likeOf, open as partIn, openLedger, openSites, pieces, putCookies, putSession, putSites, readSite, restIn, sessionOf, sitesIn, waitsFor, type Copy, type Ledger, type SitePart, type Sites } from "./state.ts"
import { openKept, type Kept as KeptTabs, type Moved, type KeptChat } from "./kept.ts"
import { NoBrowser, type Place } from "./place.ts"
import { openSecrets, valuesIn, wordsIn, type Secrets } from "./secrets.ts"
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
  /** `file`: the ID of one that `give` brought. Without it nothing happens, and the answer says which `site` would get it. With it, only that `site` does. */
  | { do: "attach"; ref: string; file?: string; site?: string }
  /** A picture of what is on the screen. */
  | { do: "look" }
)
/** What the bot is given of a page. `number` is its page number. */
export type Seen = { number: number; text: string }
/** `unknown`: it may have happened or not, and nothing repeats it. `why` is for the bot. `waits`: the person still has the browser. `files`: what the page offered and nobody took yet. */
export type Done = { done: "yes" | "no" | "unknown"; why?: string; waits?: true; page?: Seen; files?: Got[]; site?: string; picture?: Shot }
/** `jpeg` in base64. What the bot must not read is painted over in it. */
export type Shot = { jpeg: string; width: number; height: number }
export type Got = { id: string; name: string; size: number }
/** One that is there for the bot to give to a page. */
export type Given = { id: string; name: string; type: string; size: number }
/** What a person does to the page in front. Places are in the page's own pixels. */
export type Input =
  | { do: "move" | "down" | "up"; x: number; y: number; clicks?: number }
  | { do: "wheel"; x: number; y: number; by: number }
  | { do: "text"; text: string }
  | { do: "key"; key: string }
  | { do: "go"; address: string }
  | { do: "back" }
  | { do: "forward" }
  | { do: "reload" }
  | { do: "tab"; tab: number }
  /** Only from Fenir's app, which has buttons for them. */
  | { do: "new" }
  | { do: "close"; tab: number }
  | { do: "answer"; yes: boolean; text?: string }
/** `queued`: no page yet, because as many browsers run already as may. `jpeg` is missing when only the rest changed. `asks`: the page waits for an answer to this. `words`: in words, and it suggests these. */
export type Picture = { jpeg?: Buffer; width: number; height: number; address: string; title: string; tab: number; tabs: number; turn: "bot" | "person"; asks?: string; words?: string; queued?: true }

/** How large whoever watches shows the page, in its own pixels, and how many dots their screen has for each of those. */
export type Size = { width: number; height: number; sharp: number }

/** What the app draws around a real page. `target`: the page in front, as Chromium names it. `goesOn`: the bot waits, and goes on in so many ms unless the person does something. `paused`: it waits until they say so. */
export type Stand = Omit<Picture, "jpeg" | "width" | "height"> & { target?: string; all: { title: string; address: string }[]; waits: boolean; goesOn?: number; paused: boolean }
/** What the person did in a real page: words that went into it, a key, or anything else. */
export type Touch = { text: string } | { key: string } | { press: true }

type Stander = { send(s: Stand): void; busy: boolean; late: boolean }
type Watcher = { send(p: Picture): Promise<void> | void; busy: boolean; late: boolean }
/** `wants`: what it is about to open again, and `session` what its site kept for this tab alone where the browser was before. `at`: the screen it is on, which a page can change without another document. */
type Tab = {
  /** Addresses that the person went to in it, with what can still bring a file from there, and whether the bot went there after that. A file from there is theirs, also if it comes after they gave the browser back. */
  theirs: Map<string, { coming: Set<Request>; bot: boolean }>
  /** Someone closed it, whatever Chromium makes of that. */ shut?: true; page: Page; target: string | undefined; cdp: CDPSession | undefined; dialog: Dialog | undefined; wants: string | undefined; session?: [origin: string, items: Record<string, string>] | undefined; at: string; /** A page opened it by itself. */ byPage: boolean }
type Chat = {
  id: string; tabs: Tab[]; at: number; page: number; turn: "bot" | "person"
  /** Goes up at every takeover, so that whatever waited knows of it, also if the browser was given back since. */
  taken: number; back: PromiseWithResolvers<void>; moved: Moved | undefined
  /** What the bot is doing to the page now, and what gives up on it. */
  acting: Promise<unknown> | undefined; stop: AbortController | undefined; queue: Promise<unknown>
  /** What the person typed without a break, for a page that keeps it somewhere else than in a field. */
  typed: string
  /** They only touched the page, so the bot goes on by itself once they have done nothing for a while. Otherwise they said that it should wait. */
  light: boolean; touchedAt: number; waiting: number
  standers: Set<Stander>
  watchers: Set<Watcher>; last: { page: Page; jpeg: Buffer; width: number; height: number } | undefined; casting: { page: Page; how: string; ready: Promise<unknown> } | undefined; casts: Promise<unknown>; /** Until the page in front is as large as its place. */ fitting: Promise<unknown>;
  /** What was last asked for, while anyone watches. */
  size: Size | undefined
  /** Someone's connection can't keep up while the page moves, so it is pictured more roughly until it rests. */
  rough: boolean; rests: NodeJS.Timeout | undefined; restsMs: number
  notes: string[]
  /** Something was typed into the field that has the cursor. */
  touched: boolean
  /** Settled when whether or when the bot goes on may have changed. */
  felt: PromiseWithResolvers<true>
  /** Its tabs are those of the browser that runs now. */
  open: Promise<void> | undefined; opening: boolean
  /** The page as the bot last read it, to tell it later only what changed. */
  read: { number: number; lines: string[] } | undefined
  /** How many calls use it now. Waiting for the person isn't one. */
  using: number
  /** What the person did that hasn't ended yet, and in which page. */
  under: Map<Promise<unknown>, { page: Page; since: number }>
  /** What the page offered, by ID: here, and on its way. */
  files: Map<string, Omit<Got, "id"> & { download: Download }>; coming: Map<Download, { name: string; done: Promise<void> }>
  /** What was brought to give to a page, the last one only. */
  given: (Given & { parts: Buffer[]; has: number }) | undefined; choosing: boolean
  gone: boolean
}
/** `read`: what was last read of each site, and `fresh` the sites whose pages were open since. `hidden`: pages that only read or write what sites keep. `moving`: how many read all of it just now. `changed`: something happened that a copy doesn't have yet. */
type Browser = { ledger: Ledger; read: Sites; fresh: Set<string>; hidden: Set<Page>; moving: number; /** What is written down of its tabs stays as it is until it has ended. */ leaves: boolean; changed: boolean; followers: Set<(s: Copy) => Promise<void>>; bot: string; own: string; context: Promise<BrowserContext> | undefined; kept: KeptTabs; chats: Map<string, Chat>; used: number; ending: Promise<unknown>; gone: boolean; /** Chromium is there, not only asked for. */ live: boolean }

/** What an act waits for: until fewer browsers run, or until the person gives this one back. */
export type Waits = "turn" | "person"
export type Kept = { bot: string; chats: string[] }

/** Whose page a frame shows, with http:// before it if others on the way can read along. One that the page around it wrote itself belongs to that. For any other without a site in its address, such as one that holds all it shows, nobody knows who wrote it. */
async function siteOf(frame: Frame | null): Promise<string | undefined> {
  let f = frame
  for (; f && /^(about:(blank|srcdoc)([?#].*)?)?$/.test(f.url()); f = f.parentFrame()) {
    // One from elsewhere can go to an empty page by itself. The page around it can't see into that.
    if (f.parentFrame() && !f.url().startsWith("about:srcdoc") && !await (await f.frameElement()).evaluate((e) => !!(e as unknown as { contentDocument: unknown }).contentDocument)) return undefined
  }
  const url = URL.parse((f?.url() ?? "").replace(/^blob:/, ""))
  return url?.protocol === "https:" ? url.host : url?.protocol === "http:" ? url.origin : undefined
}

const botId = /^[\w-]{1,64}$/
/** How many tabs that pages opened by themselves a chat has at most. A page can open any number. The bot and the person open as many as they want. */
const mostByPages = 8
/** How much of a text is typed in one go. */
const inPieces = /[^]{1,2000}/gu
/** How many tabs load at once when a browser starts again. */
const loadsAtOnce = 4
/** How many files wait at most until the bot's step ends and they are fetched, and what stays free on the disk. A page can offer any number. */
const mostWaiting = 100, leastFree = 1 << 30
const whose = "A file came that you and the person both asked for from the same address. It isn't known whose it is, so you didn't get it. Open that address in a new tab to get your own."
const tooMany = `The page offered too many files at once. Only ${mostWaiting} are kept at a time, and the others weren't saved.`, noRoom = "The computer that the browser runs on has almost no room left on its disk, so what the page offered wasn't saved."
/** As large as a page is while nobody watches, and for whoever doesn't say how large they show it. */
const usual: Size = { width: 1280, height: 800, sharp: 1 }
/** A page isn't narrower or lower than a browser's window on a computer can be: then it is scaled, in the shape of its place. Chromium itself draws at most 16,384 dots to a side. */
const least = { width: 500, height: 300 }, mostSide = 16_384 / dense
/** Someone who needs longer than this for a picture gets rougher ones while the page moves, until nothing moved for a while. */
const slowMs = 200, calmMs = 400
/** How many dots a model's picture has at most, however large the page is shown: it costs as much as it is large. */
const mostForModel = usual.width * usual.height
/** How many notes the bot gets with a page. A page can cause any number of them. */
const mostNotes = 20
/** How long the bot waits for a download before it goes on without it. */
const arrivesMs = 10_000
const pieceBytes = 1 << 20
const actMs = 5000
const loadMs = 15_000
const refs = /^(f\d+)?e\d+$/
const keys = /^((Control|Shift|Alt)\+)*(Enter|Tab|Backspace|Delete|Escape|Space|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|[a-zA-Z0-9])$/
/** How long a text over several elements is that is looked through for what the bot must not read, in characters. */
const longestSplit = 200
/** How long a person can do nothing and still count as there. */
const awayMs = 2 * 60_000
/** How often it is looked at whether a copy of a browser has become old. */
const copyMs = 3000
/** How often what open pages keep is read again for that copy, since a page can change it without a sign. Less often where reading takes long. */
const keepsMs = 20_000
/** How long after the person last did something in a page that they only touched a waiting bot goes on. They see it coming, and can stop it. */
const quietMs = 30_000
/** How long nobody may have used one before it is stopped for another: longer than a bot thinks between two steps. */
export const restMs = 60_000
const taken = "The person took over the browser."
/** What only the person has, or what they begin with to sign in. */
const signInFields = ["input[type=password]", ...["username", "current-password", "new-password", "one-time-code", "webauthn", "cc-number", "cc-csc"].map((of) => `input[autocomplete~="${of}"]`)].join()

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

/** Never what Playwright says, since that quotes the page. `done`: whether it could have happened. */
function wentWrong(e: unknown, acted: boolean): { done: "no" | "unknown"; why: string } {
  const said = (e as Error).message ?? ""
  if (/net::ERR_/.test(said)) return { done: "unknown", why: "The page didn't load." }
  if (acted || /performing \w+ action|Target (page|closed)|has been closed|crashed/.test(said)) return { done: "unknown", why: "It isn't known whether this took effect. Look at the page before you go on, and don't just repeat it." }
  return { done: "no", why: /intercepts pointer events/.test(said) ? "Something on the page covers this." : /not enabled/.test(said) ? "This can't be used now: it is switched off." : /not (visible|stable)/.test(said) ? "This can't be used now: it isn't in view." : "This isn't on the page anymore, or can't be used that way." }
}

/** `mostFile`: how many bytes a download can have. `most`: how many run at once. `idleMs`: how long one runs that nobody uses. `start`: what starts a bot's browser, if not Chromium in a box. */
export function openBrowsers(place: Place, o: { most?: number; idleMs?: number; mostFile?: number; restMs?: number; holdMs?: number; quietMs?: number; againMs?: number; program?: string; start?: (bot: string, own: string, anew: boolean) => Promise<BrowserContext> } = {}) {
  const { mostFile = 25 << 20, most = Infinity, idleMs = 10 * 60_000, restMs: rest = restMs, holdMs = 10 * 60_000, quietMs: calm = quietMs, againMs = 60_000 } = o
  const isFull = () => { const { bavail, bsize } = fs.statfsSync(place.folder); return bavail * bsize < leastFree }
  const browsers = new Map<string, Browser>(), secrets = new Map<string, Secrets>()
  const over = new AbortController()
  let starting: Promise<unknown> = Promise.resolve()
  /** The next one to start waits until fewer run, and so does every one after it. */
  let full = false
  const isQueued = (b: Browser) => full && !!b.context && !b.live
  /** The bots' calls that wait for a browser. */
  const asking = new Set<{ b: Browser; said: boolean; say: (is: boolean) => void }>()
  function tell(): void {
    for (const a of asking) if (a.said !== isQueued(a.b)) a.say(a.said = !a.said)
    for (const b of browsers.values()) if (!b.live) for (const c of b.chats.values()) show(c)
  }

  const secretsOf = (bot: string) => secrets.getOrInsertComputed(bot, openSecrets)
  function browserOf(bot: string): Browser {
    if (!botId.test(bot)) throw new NoBrowser("There is no such bot.")
    return browsers.getOrInsertComputed(bot, () => {
      const own = path.join(place.folder, "browser", bot)
      const read = openSites(path.join(own, "read"), isFull)
      read.clear() // what another process read says nothing anymore
      return { ledger: openLedger(own, isFull), read, fresh: new Set(), hidden: new Set(), moving: 0, leaves: false, changed: false, followers: new Set(), bot, own, context: undefined, kept: openKept(own), chats: new Map(), used: Date.now(), ending: Promise.resolve(), gone: false, live: false }
    })
  }
  function chatOf(b: Browser, id: string): Chat {
    return b.chats.getOrInsertComputed(id, () => {
      const k = b.kept.get(id)
      return { id, tabs: [], at: 0, page: k?.page ?? 0, turn: k?.turn ?? "bot", taken: 0, back: Promise.withResolvers(), moved: k?.moved, acting: undefined, stop: undefined, queue: Promise.resolve(), typed: "", light: false, touchedAt: 0, waiting: 0, standers: new Set(), watchers: new Set(), files: new Map(), coming: new Map(), given: undefined, choosing: false, last: undefined, casting: undefined, casts: Promise.resolve(), fitting: Promise.resolve(), size: undefined, rough: false, rests: undefined, restsMs: calmMs, notes: [], touched: false, felt: Promise.withResolvers(), open: undefined, opening: false, read: undefined, using: 0, under: new Map(), gone: false }
    })
  }
  /** What a page offered counts for a while too, since it is lost when the browser stops. */
  const inUse = (b: Browser) => b.moving > 0 || [...b.chats.values()].some((c) => c.using || c.watchers.size || c.standers.size || ((c.turn === "person" || c.files.size > 0 || c.coming.size > 0) && Date.now() - b.used < awayMs))
  /** Counts as used until it ends. */
  async function using<T>(b: Browser, c: Chat, run: () => Promise<T>): Promise<T> {
    c.using++
    try { return await run() } finally { c.using--; b.used = Date.now() }
  }
  /** It has a page, or had one before the browser was stopped. */
  const has = (b: Browser, c: Chat) => c.tabs.length > 0 || (!c.open && !!b.kept.get(c.id)?.open.length)
  const front = (c: Chat): Tab | undefined => c.tabs[c.at]

  function keep(b: Browser, c: Chat): void {
    if (b.gone || b.leaves || b.chats.get(c.id) !== c) return
    const now = c.open && !c.opening && b.context, old = b.kept.get(c.id), s = secretsOf(b.bot)
    // One that carries a secret isn't written down, only its site.
    const address = (t: Tab) => { const at = t.wants ?? t.page.url(); return s.hideIn(at) === at ? at : URL.parse(at)?.origin ?? "about:blank" }
    b.kept.set(c.id, { page: c.page, turn: c.turn, ...(c.moved ? { moved: c.moved } : {}), ...(now ? { at: c.at, open: c.tabs.map(address) } : { at: old?.at ?? 0, open: old?.open ?? [], ...(old?.sessions ? { sessions: old.sessions } : {}) }) })
    b.changed = true
  }
  /** Nothing that the bot read before counts now. Saved before anyone hears the new number. */
  function next(b: Browser, c: Chat): void { c.page++; keep(b, c); wake(c) /* what is in front decides whether the bot goes on by itself */ }

  // Tabs

  /** What the person's pages asked for while they had the browser, and where that led. */
  const byThem = new WeakSet<Request>()
  const answered = new WeakSet<Request>()
  async function adopt(b: Browser, c: Chat, page: Page, inFront = true, wants?: string, byPage = false): Promise<void> {
    if (c.gone || b.leaves) { await page.close().catch(() => {}); return }
    if (c.tabs.some((t) => t.page === page)) return
    if (byPage && c.tabs.filter((t) => t.byPage).length >= mostByPages) { const why = `Pages opened ${mostByPages} tabs by themselves, and want to open more. Close some of those, or open the address yourself.`; if (!c.notes.includes(why)) c.notes.push(why); await page.close().catch(() => {}); return }
    const tab: Tab = { page, target: undefined, cdp: undefined, dialog: undefined, wants, at: screen(page.url()), byPage, theirs: new Map() }
    c.tabs.push(tab)
    page.on("popup", (p) => void (tab.shut ? p.close().catch(() => {}) : adopt(b, c, p, true, undefined, true)))
    // When the whole browser ends, its tabs close first. Those are opened again, so this waits to see which it is.
    page.on("close", () => { setTimeout(() => lose(b, c, tab), 50) })
    page.on("framenavigated", (f) => {
      if (f !== page.mainFrame() || !b.context) return
      tab.wants = undefined
      const at = screen(page.url())
      if (at !== tab.at && front(c) === tab) next(b, c)
      else keep(b, c)
      tab.at = at
      show(c)
    })
    page.on("domcontentloaded", () => show(c))
    page.on("framenavigated", (f) => { if (f === page.mainFrame() && /^https?:/.test(f.url())) { const { origin } = new URL(f.url()); b.ledger.at(origin); b.fresh.add(origin); b.changed = true } })
    page.on("filechooser", () => { if (!tab.shut && c.turn === "bot" && !c.choosing) c.notes.push("The page asks for a file. `attach` gives it one, with the reference of what you pressed.") })
    page.on("request", (r) => {
      const from = r.redirectedFrom(), person = from ? byThem.has(from) : c.turn === "person"
      if (person) byThem.add(r)
      if (!r.isNavigationRequest()) return
      const at = tab.theirs.get(r.url())
      if (!person) { if (at) at.bot = true }
      else tab.theirs.set(r.url(), { coming: (at?.coming ?? new Set()).add(r), bot: false })
    })
    page.on("response", (r) => answered.add(r.request()))
    const over = (r: Request) => tab.theirs.get(r.url())?.coming.delete(r)
    page.on("requestfinished", over)
    // With an answer, that is also how a file begins, which is announced after that, nobody knows when.
    page.on("requestfailed", (r) => { if (!answered.has(r)) over(r) })
    page.on("download", (d) => {
      const at = tab.theirs.get(d.url())
      if (tab.shut || at && !at.bot) { for (const r of at?.coming ?? []) { at!.coming.delete(r); break } return void discard(d) }
      if (!at?.coming.size) return load(b, c, d)
      // Both asked for one from the same address. Nothing says whose this is, so the bot hears how it gets its own. Another tab knows nothing of the person's.
      if (!c.notes.includes(whose)) c.notes.push(whose)
      void discard(d)
    })
    page.on("dialog", (d) => {
      if (d.type() === "beforeunload") return void d.accept().catch(() => {})
      if (tab.shut) return void d.dismiss().catch(() => {})
      if (c.turn === "person") { tab.dialog = d; return show(c) }
      c.notes.push(`The page asked: ${JSON.stringify(d.message())}. ${d.type() === "alert" ? "It was closed." : "It was answered with no."}`)
      void (d.type() === "alert" ? d.accept() : d.dismiss()).catch(() => {})
    })
    if (inFront) { c.at = c.tabs.length - 1; next(b, c) }
    // What was read of the old document says nothing about the new one.
    const cdp = await page.context().newCDPSession(page).catch(() => undefined)
    if (!cdp) return
    tab.cdp = cdp
    if (c.standers.size || o.start) tab.target = await cdp.send("Target.getTargetInfo").then(({ targetInfo }) => targetInfo.targetId, () => undefined)
    show(c)
    const like = o.start ? undefined : b.ledger.like() // in the app it is that computer
    if (like) await cdp.send("Emulation.setUserAgentOverride", { userAgent: like.agent, acceptLanguage: like.language, platform: like.platform, ...(like.about ? { userAgentMetadata: like.about as never } : {}) }).catch(() => {})
    cdp.on("Page.frameNavigated", ({ frame }) => { if (!frame.parentId && front(c) === tab && b.context) next(b, c) })
    await cdp.send("Page.enable").catch(() => {})
    if (inFront) await cast(c)
  }

  // Files

  const downloads = (b: Browser) => path.join(b.own, "downloads"), offered = (b: Browser) => path.join(b.own, "offered")
  /** Not wanted, or not anymore. It can be here already, which cancel doesn't change. On Windows, a program that looks through new files can hold it for a moment. */
  async function discard(d: Download): Promise<void> {
    await d.cancel().catch(() => {})
    const at = await d.path().catch(() => undefined)
    await d.delete().catch(() => {})
    if (at) await fs.promises.rm(at, { force: true, recursive: true /* without it, it tries only once */, maxRetries: 10 }).catch(() => {})
  }
  /** Something that a page offers. Taken in as it comes, and only what was offered to the bot. */
  function load(b: Browser, c: Chat, download: Download): void {
    const name = secretsOf(b.bot).hide(download.suggestedFilename()).slice(0, 300), say = (why: string) => { c.notes.push(`${JSON.stringify(name)} ${why}`) }, no = () => void download.cancel().catch(() => {})
    if (c.gone || c.turn === "person") return void discard(download)
    if (c.files.size + c.coming.size >= mostWaiting) { if (!c.notes.includes(tooMany)) c.notes.push(tooMany); return void discard(download) }
    const full = () => { if (!c.notes.includes(noRoom)) c.notes.push(noRoom) }
    if (isFull()) { full(); return void discard(download) }
    let large = false, several = false, filled = false
    // Chromium doesn't say how much there is of which. More than one at a time is rare, and then all of them end.
    const watching = setInterval(() => {
      try { if (filled ||= isFull()) return no(); large ||= fs.readdirSync(downloads(b)).some((f) => (fs.lstatSync(path.join(downloads(b), f), { throwIfNoEntry: false })?.size ?? 0) > mostFile) } catch { return }
      if (large) { several ||= [...b.chats.values()].reduce((n, x) => n + x.coming.size, 0) > 1; no() }
    }, 100)
    const done = (async () => {
      const failed = await download.failure().catch(() => "gone").finally(() => clearInterval(watching)), at = failed ? undefined : await download.path().catch(() => undefined), is = at === undefined ? undefined : fs.lstatSync(at, { throwIfNoEntry: false })
      if (!filled && is?.isFile() && is.size <= mostFile && !c.gone) c.files.set(randomUUID(), { name, size: is.size, download })
      else {
        await discard(download)
        if (filled) return full()
        const size = `larger than ${Math.floor(mostFile / 2 ** 20)} MB`
        say((large && !several) || (is && is.size > mostFile) ? `is ${size}, so it wasn't saved.` : large ? `wasn't saved, because it or another file that came at the same time is ${size}. Get them one after the other.` : "couldn't be downloaded.")
      }
    })().finally(() => c.coming.delete(download))
    c.coming.set(download, { name, done })
  }
  /** Waits a little for what is on its way. */
  async function arrived(c: Chat, signal: AbortSignal | undefined): Promise<void> {
    const taken = c.taken, late = Date.now() + arrivesMs
    while (c.coming.size && Date.now() < late && !signal?.aborted && c.taken === taken) await Promise.race([Promise.all([...c.coming.values()].map((x) => x.done)), pause(200)])
    for (const { name } of c.coming.values()) c.notes.push(`${JSON.stringify(name)} is still on its way. Read the page again later to get it.`)
  }
  async function dropFiles(c: Chat): Promise<void> {
    const all = [...c.coming.keys(), ...[...c.files.values()].map((f) => f.download)]
    c.files.clear()
    c.given = undefined
    for (const d of all) await Promise.race([discard(d), pause(2000)])
  }
  /** Gives what the bot must not read, which can be in there too. */
  async function take(bot: string, chat: string, id: string, piece: (p: Buffer) => Promise<void>): Promise<string[]> {
    const b = browserOf(bot), c = b.chats.get(chat), f = c?.files.get(id)
    if (!c || !f) throw new NoBrowser("This file isn't here anymore.")
    return using(b, c, async () => {
      // What wrote it is in the box. It can't have this read something else.
      const from = await fs.promises.open(await f.download.path(), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
      try {
        for (let at = 0; at < f.size;) {
          const { bytesRead, buffer } = await from.read(Buffer.alloc(Math.min(pieceBytes, f.size - at)), 0, undefined, at)
          if (!bytesRead) throw new NoBrowser("This file isn't here anymore.")
          await piece(buffer.subarray(0, bytesRead))
          at += bytesRead
        }
      } finally { await from.close() }
      c.files.delete(id)
      await discard(f.download)
      return secretsOf(bot).all()
    })
  }

  /** Brings one for the bot to give to a page, in order. Only the last one is kept, and only in memory. */
  function give(bot: string, chat: string, file: Given, from: number, data: Buffer): void {
    const c = chatOf(browserOf(bot), chat)
    if (from === 0) c.given = { ...file, parts: [], has: 0 }
    const g = c.given
    if (g?.id !== file.id || g.has !== from || from + data.length > g.size || g.size > mostFile) throw new NoBrowser("This file didn't arrive whole.")
    g.parts.push(data)
    g.has += data.length
  }

  /** A tab was closed. */
  function lose(b: Browser, c: Chat, tab: Tab): void {
    const i = c.tabs.indexOf(tab)
    if (i < 0) return
    c.tabs.splice(i, 1)
    const { origin } = URL.parse(tab.page.url()) ?? {}
    if (origin) b.fresh.add(origin) // what it kept until now
    if (i <= c.at) c.at = Math.max(0, c.at - 1)
    c.last = undefined
    next(b, c)
    void cast(c)
    show(c)
  }

  /** Closes one. Nobody waits for it, since Chromium can take long over a page that is just loading, and whatever comes next would wait too. What its page does until then is nobody's (`adopt`), and if it stays, it is emptied. */
  function shut(b: Browser, c: Chat, tab: Tab): void {
    const { page } = tab
    tab.shut = true
    lose(b, c, tab)
    void Promise.race([page.close().then(() => true), pause(actMs, false)]).then(async (ended) => { if (!ended) { await page.goto("about:blank", { timeout: loadMs }); await page.close() } }).catch(() => {})
  }

  async function stop(b: Browser): Promise<void> {
    const { context } = b
    if (!context) return b.ending as Promise<void>
    for (const c of b.chats.values()) keep(b, c)
    // Whoever keeps a copy gets the last of it, as long as it can be read.
    if (b.followers.size && b.live && !b.leaves) await share(b).catch(() => {})
    if (b.context !== context) return b.ending as Promise<void>
    ended(b)
    await (b.ending = context.then((x) => x.close()).catch(() => {}))
  }
  function ended(b: Browser): void {
    b.context = undefined
    b.live = false
    for (const c of b.chats.values()) { without(c); c.files.clear() }
    if (!b.leaves) void fs.promises.rm(offered(b), { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
  /** Its tabs are gone, and are opened again once someone needs them. */
  function without(c: Chat): void { c.tabs = []; c.at = 0; c.open = c.casting = c.last = c.given = undefined }

  /** Waits for what still goes on in these pages. A page that doesn't answer is closed and opened again, so that nothing of it comes later. */
  async function quiet(b: Browser, c: Chat, going: Promise<unknown>, pages: () => Iterable<Page>, ms = actMs): Promise<void> {
    const ended = (ms = actMs) => Promise.race([going.then(() => true), pause(ms, false)])
    if (await ended(ms)) return
    for (const page of new Set(pages())) {
      const tab = c.tabs.find((x) => x.page === page), { context } = b, inFront = front(c) === tab
      if (!tab || !context) continue
      const address = webAddress(tab.wants ?? page.url()), coming = context.then((x) => x.newPage()).catch(() => undefined)
      // On a Mac one that hangs can hold up those that are new, until it is closed.
      if (!await Promise.race([coming, pause(1000, "late" as const)])) continue
      const held = [...pages()].includes(page)
      if (held) tab.shut = true // what it still does is nobody's
      const closing = held ? page.close().catch(() => {}) : undefined, again = await coming
      if (!again) { if (held) lose(b, c, tab); continue }
      // It can have answered meanwhile.
      if (!held) { await again.close().catch(() => {}); continue }
      lose(b, c, tab)
      c.notes.push("A page didn't answer anymore and was opened again. What was typed but not sent is gone.")
      await adopt(b, c, again, inFront, address)
      await Promise.race([closing, pause(actMs)])
      if (address) void again.goto(address, { waitUntil: "commit", timeout: loadMs }).catch(() => {})
    }
    if (await ended()) return
    await stop(b) // which ends everything in it
    await going
  }

  /** The one that nobody has used for longest, of those that aren't in use. */
  const idleOf = (all: Browser[], ms: number) => all.filter((x) => x.live && !inUse(x) && Date.now() - x.used >= ms).sort((x, y) => x.used - y.used)[0]
  /** First among this person's, then on the whole computer. Two at once would each see room for one, so one after the other. What it gives back is called when this one has ended.  It waits for as long as that takes. */
  async function room(b: Browser): Promise<() => void> {
    const done = new AbortController()
    const queued = () => { if (!full && !done.signal.aborted) { full = true; tell() } }
    const still = () => {
      if (over.signal.aborted || b.gone) throw new NoBrowser("Fenir is closing.")
      if (!inUse(b)) throw new NoBrowser("Nobody waits for this browser anymore.")
    }
    try {
      for (;;) {
        const run = [...browsers.values()].filter((x) => x !== b && x.live)
        if (run.length < most) break
        const idle = idleOf(run, rest)
        if (idle) await stop(idle)
        else { queued(); await pause(200) }
        still()
      }
      still()
      const turn = place.turn?.(queued, done.signal).then(() => true)
      while (turn && !await Promise.race([turn, pause(200, false)])) still()
      still() // the turn can have come just after they gave up
      return () => done.abort()
    } catch (e) { done.abort(); throw e } finally {
      // Whoever is next in line still waits.
      if (full && ![...browsers.values()].some((x) => x !== b && x.context && !x.live)) { full = false; tell() }
    }
  }
  function contextOf(b: Browser): Promise<BrowserContext> {
    b.used = Date.now()
    if (over.signal.aborted || b.gone) return Promise.reject(new NoBrowser(b.gone ? "There is no such bot." : "Fenir is closing."))
    if (b.context) return b.context
    const start = starting.then(async () => {
      await b.ending
      const left = await room(b)
      const context = await (async () => {
        if (over.signal.aborted || b.gone) throw new NoBrowser("Fenir is closing.")
        const arrived = b.ledger.arrived()
        const context = await (o.start ? o.start(b.bot, b.own, !!arrived) : startChromium({ ...place, wayOut: typeof place.wayOut === "string" ? place.wayOut : place.wayOut(b.bot) }, b.own, { ...(o.program ? { program: o.program } : {}), anew: !!arrived, like: b.ledger.like() }))
        try {
          const on = <T>(run: (page: Page) => Promise<T>) => hiddenly(b, context, run)
          if (arrived) {
            await putCookies(context, on, restIn(arrived).cookies)
            b.ledger.waits.clear() // from a try that broke off
            const its = new Map(indexOf(arrived))
            await putSites(on, its, (origin, left) => { if (left) waitsFor(b.ledger.waits, origin, its.get(origin)!(), left) })
            const failed = b.ledger.waits.origins()
            if (failed.length) for (const c of b.chats.values()) c.notes.push(`What these sites kept in the browser couldn't all be put back yet, so they may ask to sign in again. It is kept, and tried again later: ${failed.join(", ")}`)
            b.ledger.isIn()
          } else {
            const stayed = b.ledger.stayed()
            if (stayed.length) await putCookies(context, on, stayed)
            await putSites(on, waiting(b), (origin, left) => { if (left) waitsFor(b.ledger.waits, origin, b.ledger.waits.parts(origin), left); else b.ledger.waits.delete(origin) })
          }
          b.ledger.isBack()
        } catch (e) { await context.close().catch(() => {}); throw e } // it ended, and the next one begins with the same
        void putLater(b, context)
        return context
      })().catch((e) => { left(); throw e }), [first] = context.pages()
      // It was stopped before it was there. Whoever did that waits for it, and closes it.
      if (b.context === start) b.live = true
      context.on("close", () => { left(); if (b.context === start) ended(b) })
      // The first one stays, so that Chromium does too. One that no tab is known to have opened belongs to nobody.
      context.on("page", (p) => { setTimeout(() => { if (p !== first && !b.hidden.has(p) && ![...b.chats.values()].some((c) => c.tabs.some((t) => t.page === p))) void p.close().catch(() => {}) }, 2000).unref() })
      return context
    })
    starting = start.catch(() => {})
    b.context = start
    start.catch(() => { if (b.context === start) b.context = undefined })
    return start
  }

  const waiting = (b: Browser) => b.ledger.waits.origins().map((origin): [string, () => Iterable<Buffer>] => [origin, () => b.ledger.waits.parts(origin)])
  /** What sites kept and couldn't be put back is tried again while the browser runs, less and less often. */
  async function putLater(b: Browser, context: BrowserContext): Promise<void> {
    let open = true
    context.on("close", () => { open = false })
    for (let ms = againMs; b.ledger.waits.origins().length; ms = Math.min(ms * 2, 60 * 60_000)) {
      await pause(ms, undefined, { ref: false })
      if (!open) return
      await putSites((run) => hiddenly(b, context, run), waiting(b), (origin, left) => {
        if (!open) return // it can hold something else by now
        if (left) waitsFor(b.ledger.waits, origin, b.ledger.waits.parts(origin), left)
        else b.ledger.waits.delete(origin)
        b.fresh.add(origin)
        b.changed = true
      }).catch(() => {})
      if (!open) return
    }
  }
  /** Opens what a tab is to show again, unless it does already. */
  const wanted = async (t: Tab): Promise<void> => {
    const { wants, session } = t
    if (!wants || t.page.isClosed()) return
    if (session) { await putSession(t.page, session); t.session = undefined; t.wants = wants }
    await t.page.goto(wants, { timeout: loadMs, waitUntil: "domcontentloaded" }).catch(() => {})
  }
  /** The chat's tabs, open again if the browser was stopped since. */
  async function ready(b: Browser, c: Chat): Promise<BrowserContext> {
    const context = await contextOf(b)
    if (c.gone) throw new NoBrowser("This chat is gone.")
    c.open ??= (async () => {
      const k = b.kept.get(c.id), open = k?.open ?? []
      if (!open.length) return
      c.opening = true
      try {
        for (const [i, address] of open.entries()) {
          await adopt(b, c, await context.newPage(), false, webAddress(address))
          c.tabs.at(-1)!.session = k!.sessions?.[i] ?? undefined
        }
        c.at = Math.min(k!.at, c.tabs.length - 1)
        const first = c.tabs[c.at]!, rest = c.tabs.filter((t) => t !== first)
        await wanted(first)
        for (let i = 0; i < loadsAtOnce; i++) void (async () => { for (let t; (t = rest.shift());) await wanted(t) })()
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

  // Moving, so that it goes on somewhere else

  async function hiddenly<T>(b: Browser, context: BrowserContext, run: (page: Page) => Promise<T>): Promise<T> {
    const page = await context.newPage()
    b.hidden.add(page)
    try { return await run(page) } finally { void page.close().catch(() => {}).then(() => b.hidden.delete(page)) }
  }
  /** Its chats with their tabs, and what each tab keeps for itself. */
  async function chatsOf(b: Browser): Promise<Record<string, KeptChat>> {
    const chats = b.kept.all()
    for (const c of b.chats.values()) if (chats[c.id] && c.open && !c.opening) chats[c.id] = { ...chats[c.id]!, sessions: await Promise.all(c.tabs.map(async (t) => (t.session ? t.session : t.dialog ? null : await sessionOf(t.page) ?? null))) }
    // Whoever only touched a page has it no more where it goes on.
    for (const c of b.chats.values()) if (c.light && chats[c.id]) chats[c.id] = { ...chats[c.id]!, turn: "bot" }
    return chats
  }
  /** Closes all that sites have open, so that none of them writes anything more, or says that it can't. What the tabs were is written down first, and if the browser stays after all, they are opened again from that. */
  async function quit(b: Browser, context: BrowserContext): Promise<void> {
    const chats = await chatsOf(b), [first] = context.pages()
    // By any page that answers, and asked before it is clear whether they are needed: one that hangs can hold up every new one.
    const cookies = Promise.any(context.pages().map(cookiesOf)).catch(() => hiddenly(b, context, cookiesOf))
    cookies.catch(() => {})
    b.kept.replace(chats)
    b.leaves = true
    // The first one is nobody's on the server, and keeps Chromium there. In the app it can be a tab.
    const tabs = new Set([...b.chats.values()].flatMap((c) => c.tabs.map((t) => t.page)))
    const pages = () => context.pages().filter((p) => tabs.has(p) || p !== first && !b.hidden.has(p))
    for (const c of b.chats.values()) without(c)
    const emptied = async () => {
      // A page can open another one until it is gone itself.
      for (let now = pages(); now.length; now = pages()) {
        // What they write until they are closed is read too.
        for (const p of now) for (const f of p.frames()) writes(b, f.url())
        if (!await Promise.race([Promise.all(now.map((p) => p.close())).then(() => true, () => false), pause(actMs, false)]) || now.some((p) => !p.isClosed())) return false
      }
      // These go on for a while without a page.
      for (const w of context.serviceWorkers()) writes(b, w.url())
      await hiddenly(b, context, async (page) => {
        const cdp = await context.newCDPSession(page)
        await cdp.send("ServiceWorker.enable")
        await cdp.send("ServiceWorker.stopAllWorkers")
        await cdp.detach()
      })
      return !pages().length
    }
    if (await Promise.race([emptied().catch(() => false), pause(3 * actMs, false)])) return
    // One doesn't answer. All of it ends, and what it kept is read once it runs again, without any page.
    b.ledger.stays((await Promise.race([cookies, pause(actMs).then(() => { throw new NoBrowser("This browser doesn't answer just now.") })])).filter((c) => c.session))
    await stopped(b)
  }
  /** Stops it, but what pages offered stays, since it is still wanted if the browser doesn't move after all. */
  async function stopped(b: Browser): Promise<void> {
    const files = await Promise.all([...b.chats.values()].map(async (c) => [c, await Promise.all([...c.files].map(async ([id, f]) => [id, { ...f, download: await aside(b, f.download) }] as const))] as const))
    await stop(b)
    for (const [c, its] of files) for (const [id, f] of its) c.files.set(id, f)
  }
  /** One that is there, kept apart from the browser. If that fails, it is as before. */
  async function aside(b: Browser, d: Download): Promise<Download> {
    const at = path.join(offered(b), randomUUID())
    try {
      const from = await d.path()
      fs.mkdirSync(offered(b), { recursive: true, mode: 0o700 })
      await fs.promises.rename(from, at).catch((e) => { if (process.platform !== "win32") throw e; return fs.promises.copyFile(from, at) }) // there a program that looks through new files can hold it, and no box writes it
    } catch { return d }
    return { cancel: async () => {}, path: async () => at, delete: () => fs.promises.rm(at, { force: true }) } as Download
  }
  function writes(b: Browser, at: string): void {
    if (!/^https?:/.test(at)) return
    const { origin } = new URL(at)
    b.ledger.at(origin)
    b.fresh.add(origin)
  }
  /** All that it holds now. Sites that weren't open since the last time are as they were then. */
  async function copyOf(b: Browser): Promise<Copy> {
    b.moving++
    try {
      const arrived = b.context ? undefined : b.ledger.arrived()
      if (arrived) return { rest: { ...restIn(arrived), chats: b.kept.all() }, sites: () => sitesIn(arrived), sum: "as it came", size: 0 }
      if (!b.context && !fs.existsSync(path.join(b.own, "data"))) return { rest: { cookies: [], chats: b.kept.all() }, sites: () => [], sum: "", size: 0 }
      const context = await (b.context ?? contextOf(b)) // reading isn't using it, so one that runs can still end
      b.changed = false
      const open = new Set([...b.chats.values()].flatMap((c) => c.tabs.map((t) => URL.parse(t.page.url())?.origin)))
      // Also those of pages that were there before anyone noted them, as in a window that a page opened.
      for (const at of [...open, ...Object.values(b.kept.all()).flatMap((c) => c.open.map((x) => URL.parse(x)?.origin))]) if (at && /^https?:/.test(at)) b.ledger.at(at)
      return await hiddenly(b, context, async (page) => {
        for (const origin of b.ledger.sites) {
          if (b.read.has(origin) && !b.fresh.has(origin) && !open.has(origin)) continue
          const waits = b.ledger.waits.hold(origin) // from before, since it can be put back while this is read
          try {
            const now = b.read.begin(origin)
            let is = false
            try { if (is = await readSite(page, origin, now)) { now.end(); b.fresh.delete(origin) } } finally { now.drop() }
            if (is && !waits) continue
            // One that can't be read now is as it was the last time.
            const to = b.read.begin(origin)
            try { join(to, origin, () => b.read.parts(origin), () => waits?.parts() ?? [], !is); to.end() } finally { to.drop() }
          } finally { waits?.drop() }
        }
        const like = o.start ? await likeOf(page) : b.ledger.like(), chats = await chatsOf(b)
        const rest = { cookies: await cookiesOf(page), chats, ...(like ? { like } : {}) }
        return { rest, sites: () => b.read.packed(), sum: createHash("sha256").update(JSON.stringify([rest, b.read.sums()])).digest("hex"), size: b.read.size() }
      })
    } finally { b.moving-- }
  }
  async function share(b: Browser): Promise<void> {
    const s = await copyOf(b)
    await Promise.all([...b.followers].map((send) => send(s).catch(() => {})))
  }
  /** Sends a copy of all that a bot's browser holds whenever that has changed, until `signal`. So it can go on elsewhere if this computer is suddenly gone. */
  async function follow(bot: string, send: (pieces: Iterable<Buffer>, secrets: string[]) => Promise<void>, signal: AbortSignal): Promise<void> {
    const b = browserOf(bot), end = AbortSignal.any([signal, over.signal])
    let last = "", cookies = "", size = 0, read = 0, took = 0
    let turn = Promise.resolve()
    /** One after the other, so that the newest is always the last. */
    const give = (s: Copy) => (turn = turn.catch(() => {}).then(() => pass(s)))
    const pass = async (s: Copy) => {
      const secrets = secretsOf(bot).all(), text = JSON.stringify([s.sum, secrets])
      if (text === last) return
      await send(pieces(s), secrets)
      last = text
      size = s.size
    }
    b.followers.add(give)
    try {
      while (!end.aborted) {
        if (b.live && b.context) {
          const first = (await b.context.catch(() => undefined))?.pages()[0], now = first ? JSON.stringify(await cookiesOf(first).catch(() => [])) : cookies
          if (b.changed || now !== cookies || Date.now() - read > Math.max(keepsMs, took * 20)) {
            cookies = now
            const from = Date.now()
            await share(b).catch(() => {})
            read = Date.now()
            took = read - from
          }
        }
        // A large one goes less often, so that it doesn't keep the connection busy.
        await pause(copyMs + size / 200, undefined, { signal: end }).catch(() => {})
      }
    } finally { b.followers.delete(give) }
  }
  /** Gives all that it holds, piece by piece, and ends here. If that can't be read, it goes on here, with its pages opened again. Gives what the bot must not read. */
  async function leave(bot: string, put: (piece: Buffer) => Promise<void>): Promise<string[]> {
    const b = browserOf(bot)
    let s: Copy
    try {
      const context = b.live && await b.context
      if (context) await quit(b, context)
      s = await copyOf(b)
      // If it isn't taken there after all, it goes on here with what a browser forgets when it closes. Where that can't be written down, it doesn't close.
      if (b.context) b.ledger.stays(s.rest.cookies.filter((c) => c.session))
      b.followers.clear()
      b.leaves = true
      await stopped(b)
    } finally { b.leaves = false }
    for (const p of pieces(s)) await put(p)
    for (const c of b.chats.values()) c.files.clear()
    await fs.promises.rm(offered(b), { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
    return secretsOf(bot).all()
  }
  /** What another one held goes on here, in place of whatever was here before. It comes in pieces, in order. `epoch`: which move this is. `gone`: where it was, if that couldn't be asked anymore. */
  async function bring(bot: string, epoch: number, { size, from, data, secrets, gone }: { size: number; from: number; data: Buffer; secrets: string[]; gone?: string | undefined }): Promise<void> {
    const b = browserOf(bot)
    if (!size) return b.ledger.begins(epoch)
    const drop = () => { b.ledger.drops(); b.read.clear() }
    if (!from) drop() // one that broke off takes no room from the next
    if (isFull()) throw new NoBrowser("The computer that the browser is to go on on has almost no room left on its disk.")
    b.ledger.takes(from, data)
    if (from + data.length < size) return
    const s = restIn(b.ledger.coming), lost: string[] = []
    b.followers.clear()
    await stop(b)
    b.read.clear()
    try {
      for (const [origin, parts] of indexOf(b.ledger.coming)) {
        const to = b.read.begin(origin)
        try { for (const x of parts()) { to.add(x); if (partIn<SitePart>(x)[0] === "lost") lost.push(origin) } to.end() } finally { to.drop() }
      }
    } catch (e) { drop(); throw e }
    b.ledger.arrive(s, b.read.origins())
    b.fresh.clear()
    secretsOf(bot).add(...secrets)
    // Nothing that was read here or there before counts anymore. A copy can be a little older than what the bot read last.
    const chats = Object.fromEntries(Object.entries(s.chats).map(([id, k]) => [id, { ...k, page: Math.max(k.page, b.chats.get(id)?.page ?? 0) + 1000, ...(gone !== undefined && k.turn === "person" ? { moved: { from: gone, still: true } } : {}) }]))
    b.kept.replace(chats)
    b.ledger.begins(epoch) // only now: if this ends before, it is brought again
    for (const id of Object.keys(chats)) chatOf(b, id).notes.push(`The browser went on on another computer, with its sign-ins and tabs.${lost.length ? ` Not all that these sites kept in it could come along, so they may ask to sign in again: ${lost.join(", ")}` : ""}`)
    for (const c of b.chats.values()) {
      const k = chats[c.id]
      c.page = k?.page ?? c.page + 1
      c.read = undefined
      c.moved = k?.moved
      if (k?.turn === "person") c.light = false // they paused it there
      if (k && k.turn !== c.turn) { c.turn = k.turn; c.light = false; if (k.turn === "bot") c.back.resolve(); else { c.taken++; c.back = Promise.withResolvers() } }
      show(c)
    }
  }

  // What the bot reads

  /** What the page's fields hold that nobody may read. False if a part of the page didn't answer. */
  async function gather(b: Browser, page: Page, focused = false, ms = actMs): Promise<boolean> {
    const all = await Promise.all(page.frames().map((f) => Promise.race([f.evaluate(valuesIn, focused).catch(() => f.isDetached() ? [] : undefined), pause(ms)])))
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
        // On a slow computer, what didn't answer in time mostly does the next time.
        if (!(before && after) && !tries && c.turn === "bot") continue
        lines = linesOf(parts, s, !before || !after)
      } catch (e) {
        if (tries < 3 && c.turn === "bot") { await pause(200); continue }
        lines = ["(This page can't be read now.)"]
      }
      if (c.turn !== "bot") return
      if (c.page !== number && tries < 3) continue // it became another page meanwhile
      const last = c.read && { ...c.read, lines: c.read.lines.map((l) => s.hide(l)) }, same = how.after && last?.number === number ? changed(last.lines, lines) : undefined
      c.read = { number, lines }
      const all = c.notes.splice(0), notes = all.slice(0, mostNotes).map((n) => s.hide(n).slice(0, 600)), several = c.tabs.length > 1 ? [`Tabs: ${c.tabs.map((t, i) => `${i + 1} ${s.hideIn(t.page.url()).slice(0, c.tabs.length > 10 ? 40 : 80)}${i === c.at ? " (in front)" : ""}`).join(", ")}`] : []
      // If it still changes, this has the number of what was read. Acting on it is refused then.
      return { number, text: [
        `Page ${number}: ${s.hide(title).slice(0, 200)}`, s.hideIn(page.url()).slice(0, 500), ...several, ...notes, ...(all.length > mostNotes ? [`${all.length - mostNotes} more things like these happened.`] : []), "",
        same ?? (how.words === undefined ? piece(lines, how.from) : found(lines, how.words)),
      ].join("\n") }
    }
  }

  /** What stands on the page that nobody may read, to be painted over. `same`: whether that is so a moment later too. Undefined if a part of the page didn't answer. On a busy computer that takes seconds for what is done at once otherwise. */
  async function covers(b: Browser, page: Page): Promise<{ over: Locator[]; same: string } | undefined> {
    const s = secretsOf(b.bot)
    if (!await gather(b, page)) return
    const over: Locator[] = [], same: unknown[] = [], finds = placesOf(page.context())
    for (const f of page.frames()) {
      // The page tells what it has, and never hears what is looked for.
      const found = await Promise.race([f.locator(`${finds}=all`).evaluateAll(wordsIn).catch(() => f.isDetached() ? [] : undefined), pause(actMs)])
      if (!found) return
      const hides = (text: string) => text !== "" && s.hide(text) !== text, has = found.map(([text]) => hides(text)), also: number[] = []
      // In a long text, one can stand in several elements next to each other.
      for (const [i, [, , , , all]] of found.entries()) {
        // Without what one has by itself, so that whatever is hidden in several together goes on from one to the next.
        const parts = (all ?? []).map((p) => (typeof p === "string" ? { at: i, text: p } : { at: p, text: found[p]![0] })).filter((p) => p.text).map((p) => ({ ...p, text: s.hide(p.text) }))
        for (let from = 0; from < parts.length; from++) {
          // Of a long first one, only its end can go on in the next.
          const first = parts[from]!.text.slice(-longestSplit)
          let to = from + 1, text = first
          while (to < parts.length && text.length < first.length + longestSplit) text += parts[to++]!.text
          if (!hides(text)) continue
          text = first
          for (let end = from + 1; end < to; end++) if (hides(text += parts[end]!.text)) {
            // It can begin later than this.
            let begin = from
            while (begin < end && hides(parts.slice(begin + 1, end + 1).map((p) => p.text).join(""))) begin++
            also.push(...parts.slice(begin, end + 1).map((p) => p.at))
            break
          }
        }
      }
      /** What can be painted over: one without a shape is where the next one around it is. */
      const shaped = (i: number): number => (i >= 0 && found[i]![3] ? shaped(found[i]![1]) : i)
      const outer = new Set(found.flatMap(([, parent], i) => (has[i] && parent >= 0 ? [parent] : []))), at = [...new Set([...[...has.keys()].filter((i) => has[i] && (!outer.has(i) || hides(found[i]![2]))), ...also].map(shaped))].filter((i) => i >= 0)
      // All of a frame at once: what is painted over the first ones stands in the page too, and would move the places of the others.
      if (at.length) over.push(f.locator(`${finds}=${at.join()}`))
      same.push(at.map((i) => [i, found[i]![0]]))
    }
    return { over, same: JSON.stringify(same) }
  }
  /** One that costs a model no more than one of the usual size. The page's own program does it, where the page itself sees nothing of it. */
  async function smaller({ cdp }: Tab, shot: Shot): Promise<Shot> {
    const by = Math.sqrt(mostForModel / (shot.width * shot.height)), width = Math.round(shot.width * by), height = Math.round(shot.height * by)
    if (by >= 1 || !cdp) return shot
    const draws = async () => {
      const { frameTree } = await cdp.send("Page.getFrameTree"), { executionContextId: contextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "fenir-smaller" })
      const { result } = await cdp.send("Runtime.evaluate", { contextId, awaitPromise: true, returnByValue: true, expression: `(async () => {
        const from = await createImageBitmap(new Blob([Uint8Array.from(atob(${JSON.stringify(shot.jpeg)}), (c) => c.charCodeAt(0))]), { resizeWidth: ${width}, resizeHeight: ${height}, resizeQuality: "high" }), to = new OffscreenCanvas(${width}, ${height})
        to.getContext("2d").drawImage(from, 0, 0)
        const b = new Uint8Array(await (await to.convertToBlob({ type: "image/jpeg", quality: 0.8 })).arrayBuffer())
        let s = ""
        for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
        return btoa(s)
      })()` })
      return typeof result.value === "string" ? { jpeg: result.value, width, height } : shot
    }
    return Promise.race([draws().catch(() => shot), pause(actMs, shot, { ref: false })])
  }
  /** The page in front as it is on the screen, or nothing if it can't be told what has to be painted over. */
  async function shoot(b: Browser, c: Chat, signal: AbortSignal | undefined): Promise<Shot | undefined> {
    for (let tries = 0; tries < 4 && !signal?.aborted; tries++) {
      const tab = front(c), page = tab?.page, number = c.page, was = JSON.stringify(page?.viewportSize()), before = page && await covers(b, page)
      if (!page || !before || c.turn !== "bot") return
      // A large page takes a slow computer without a graphics card longer than a click does.
      const jpeg = await unless(signal, page.screenshot({ type: "jpeg", quality: 70, scale: "css", mask: before.over, maskColor: "#000000", timeout: loadMs })).catch(() => undefined), after = jpeg && await covers(b, page)
      if (!after || c.turn !== "bot") return
      const size = page.viewportSize() ?? await page.evaluate(() => { const w = globalThis as unknown as { innerWidth: number; innerHeight: number }; return { width: w.innerWidth, height: w.innerHeight } }).catch(() => undefined)
      if (size && c.page === number && after.same === before.same && JSON.stringify(page.viewportSize()) === was) {
        const shot = await smaller(tab, { jpeg: jpeg.toString("base64"), ...size })
        if (c.page === number && c.turn === "bot") return shot
      }
    }
    return
  }

  // What the bot does

  /** Waits for what an action set off: another page, what the page fetches for it, a tab it opens, or a file. */
  async function settle(c: Chat, { page, cdp }: Tab, run: () => Promise<unknown>, signal: AbortSignal): Promise<void> {
    const open = new Set<Request>(), opened = new Set<Page>(), context = page.context()
    /** `opens`: how many tabs are on their way. One is there only once its site has answered. `ended`: when it last stopped going to another page without getting there, and in which frame. That is how a file begins, which is announced after that, on a busy computer seconds after. `file`: the site had answered by then, so it is one. */
    let last = Date.now(), opens = 0, ended = 0, file: Frame | undefined
    const answered = new WeakSet<Request>(), answer = (r: Response) => { if (r.status() !== 204 && r.status() !== 205) answered.add(r.request()) }
    const offers = () => Date.now() - ended < (file && !file.isDetached() ? arrivesMs : 2000)
    /** Of a tab that is just opening, what it asks for can come before itself, and doesn't say whose it is. */
    const ours = (r: Request) => { try { const p = r.frame().page(); return p === page || opened.has(p) } catch { return opens > 0 } }
    const begin = (r: Request) => { if (/document|xhr|fetch|script/.test(r.resourceType()) && ours(r)) { open.add(r); last = Date.now() } }
    const end = (r: Request) => { if (open.delete(r)) last = Date.now() }
    const failed = (r: Request) => { const mine = open.has(r); end(r); if (mine && r.isNavigationRequest() && r.failure()?.errorText === "net::ERR_ABORTED") { ended = Date.now(); try { file = answered.has(r) ? r.frame() : undefined } catch { file = undefined } } }
    const another = () => { opens++ }, came = (p: Page) => { opens--; opened.add(p); p.on("download", there); last = Date.now() }, there = () => { ended = 0 }, went = (f: Frame) => { if (f === page.mainFrame() || f === file) ended = 0 }
    context.on("request", begin); context.on("response", answer); context.on("requestfinished", end); context.on("requestfailed", failed); page.on("popup", came); page.on("download", there); page.on("framenavigated", went)
    cdp?.on("Page.windowOpen", another)
    try {
      await run()
      for (const until = Date.now() + 4000; !signal.aborted && !page.isClosed() && ((file && offers()) || (Date.now() < until && (open.size > 0 || opens > 0 || Date.now() - last < 250 || offers())));) await pause(50)
      // What the page itself still opens is waited for below. Another tab shows nothing until its site answers.
      const late = opens > 0 || [...open].some((r) => { try { return r.isNavigationRequest() && opened.has(r.frame().page()) && !r.frame().parentFrame() } catch { return true } })
      if (late && !signal.aborted) c.notes.push("This opens another tab, whose site hasn't answered yet. Read again later to see it.")
      await Promise.all([page, ...late ? [] : opened].map((p) => p.waitForLoadState("domcontentloaded", { timeout: loadMs, signal }).catch(() => {})))
    } finally {
      context.off("request", begin); context.off("response", answer); context.off("requestfinished", end); context.off("requestfailed", failed); for (const p of opened) p.off("download", there); page.off("popup", came); page.off("download", there); page.off("framenavigated", went)
      cdp?.off("Page.windowOpen", another)
    }
  }

  async function perform(b: Browser, c: Chat, context: BrowserContext, a: Act, signal: AbortSignal): Promise<Pick<Done, "done" | "why" | "site">> {
    const no = (why: string) => ({ done: "no" as const, why }), yes = { done: "yes" as const }
    if (signal.aborted) return no("This was stopped.")
    if (a.do === "open") {
      if (a.tab === "new" || !front(c)) await unless(signal, context.newPage().then((p) => signal.aborted ? undefined : adopt(b, c, p))) // one that comes after they stopped it is nobody's
      const tab = front(c)
      if (!tab) return no("No page is open.")
      const { page } = tab
      if (signal.aborted) return no("This was stopped.")
      const offered = Promise.withResolvers<void>(), heard = () => offered.resolve(), answer = (r: Response) => { answered ||= r.request().isNavigationRequest() } // not what the page before still loads
      let answered = false
      page.once("download", heard)
      page.on("response", answer)
      try { await settle(c, tab, async () => {
        for (let end = Date.now() + loadMs, next = 250; ; next *= 2) try { return await page.goto(webAddress(a.address)!, { waitUntil: "domcontentloaded", timeout: loadMs, signal }) } catch (e) {
          // The filter is away for a moment. While no site has answered, nothing has left this computer, so asking again repeats nothing.
          if (answered || Date.now() + next > end || signal.aborted || !/ERR_PROXY_CONNECTION_FAILED/.test((e as Error).message)) throw e
          await pause(next, undefined, { signal })
        }
      }, signal) } catch (e) {
        // The address is a file, and no page. The file itself is announced a moment after this.
        if (/Download is starting/.test((e as Error).message)) { await Promise.race([offered.promise, pause(2000)]); return yes }
        // So that it doesn't come later, into whatever the person does then.
        if (signal.aborted) await Promise.race([front(c)?.cdp?.send("Page.stopLoading").catch(() => {}), pause(500)])
        return wentWrong(e, true)
      } finally { page.off("download", heard); page.off("response", answer) }
      return yes
    }
    const tab = front(c)
    if (!tab) return no("No page is open.")
    const { page } = tab
    if (a.do === "tab" || a.do === "close") {
      const other = c.tabs[a.tab - 1]
      if (!other) return no("There is no such tab.")
      if (a.do === "close") shut(b, c, other)
      else { c.at = a.tab - 1; next(b, c); await wanted(other); await cast(c) }
      return yes
    }
    const options = { timeout: actMs, signal }
    let acted = false, elsewhere = false, fits: number | undefined
    try {
      // The model made it up. Waiting for it to turn up helps nobody.
      if ("ref" in a && !await page.locator(`aria-ref=${a.ref}`).count()) return no("There is nothing called that on this page.")
      if (signal.aborted) return no("This was stopped.")
      if (a.do === "attach") {
        const site = await siteOf(await (await page.locator(`aria-ref=${a.ref}`).elementHandle(options))?.ownerFrame() ?? null)
        if (!site) return no("This isn't a page of a site, so it gets no file.")
        if (a.file === undefined) return { ...yes, site }
        if (site !== a.site) return no("This was not done, because another site is there now.")
        if (c.given?.id !== a.file || c.given.has !== c.given.size) return no("This was not done, because the file didn't arrive.")
      }
      await settle(c, tab, async () => {
        switch (a.do) {
          case "click": return page.locator(`aria-ref=${a.ref}`).click(options)
          case "type": {
            // A field has one sign for the end of a line, so that is what its room is for.
            const field = page.locator(`aria-ref=${a.ref}`), text = a.text.replace(/\r\n?/g, "\n")
            // A long one comes after the field is empty and ready, which is quick, so that one that takes long is never said not to be there.
            const long = (text.match(inPieces)?.length ?? 0) > 1
            await field.fill(long ? "" : text, options)
            if (long) { acted = true; await typeLong(page, field, text, signal) }
            fits = await field.evaluate((e, text) => {
              if (!(e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement) || e.maxLength < 0) return undefined
              const n = e.value.length
              return n >= e.maxLength - 1 && n < text.length ? n : undefined
            }, text, { timeout: loadMs, signal })
            if (fits !== undefined) return
            if (a.enter) { acted = true; await field.press("Enter", options) }
            return
          }
          case "choose": return page.locator(`aria-ref=${a.ref}`).selectOption({ label: a.option }, options)
          case "attach": {
            const { parts, name, type } = c.given!, at = page.locator(`aria-ref=${a.ref}`), file = { name, mimeType: type, buffer: Buffer.concat(parts) }
            c.given = undefined
            if (await at.evaluate((e) => (e as { type?: string }).type === "file", undefined, options)) { acted = true; return at.setInputFiles(file, options) }
            // Most pages hide that field, and have something to press instead.
            c.choosing = true
            try {
              const asks = page.waitForEvent("filechooser", options)
              asks.catch(() => {})
              await at.click(options)
              acted = true
              const chooser = await asks
              if (await siteOf(await chooser.element().ownerFrame()) !== a.site) { elsewhere = true; return }
              await chooser.setFiles(file, options)
            } finally { c.choosing = false }
            return
          }
          case "key": acted = true; return page.keyboard.press(a.key)
          case "scroll": return page.mouse.wheel(0, a.to === "down" ? 640 : -640)
          case "back": acted = true; return page.goBack({ waitUntil: "domcontentloaded", ...options })
        }
      }, signal)
      if (fits !== undefined && a.do === "type") return no(`This field takes no more, so only the first ${fits} of ${a.text.replace(/\r\n?/g, "\n").length} characters are in it.${a.enter ? " Enter wasn't pressed." : ""}`)
      return elsewhere ? no("The page got no file, because what asked for it belongs to another site. It was pressed, though.") : yes
    } catch (e) { return wentWrong(e, acted) }
  }

  /** A long text, into a field that is empty. A field takes it at once, since Chromium needs longer for each line that is there already. An editor gets it in pieces. Part of it can be there already, so a page that is busy gets longer. */
  async function typeLong(page: Page, field: Locator, text: string, signal: AbortSignal): Promise<void> {
    const taken = await field.evaluate((e, more) => {
      if (!(e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement) || e.selectionEnd === null) return false
      const room = e.maxLength < 0 ? more.length : Math.max(0, e.maxLength - e.value.length), some = more.slice(0, room).replace(room < more.length ? /[\ud800-\udbff]$/ : "", "") // never half a character
      e.setRangeText(some, e.value.length, e.value.length, "end")
      e.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText", data: some }))
      return true
    }, text, { timeout: loadMs, signal })
    if (taken) return
    for (const piece of text.match(inPieces)!) {
      signal.throwIfAborted()
      if (!await field.evaluate((e) => { const at = (e.getRootNode() as Document | ShadowRoot).activeElement; return !!at && (e.contains(at) || at.contains(e)) }, undefined, { timeout: loadMs, signal })) throw new Error("The page took the cursor away in the middle of the text.")
      await page.keyboard.insertText(piece)
    }
  }

  /** Whether the page in front asks the person to sign in, or for something like it. A page that doesn't answer may. */
  async function signsIn(c: Chat): Promise<boolean> {
    const tab = front(c)
    if (!tab || tab.dialog) return false
    const asks = tab.page.frames().map((f) => f.locator(signInFields).filter({ visible: true }).count().then((n) => n > 0, () => false))
    return Promise.race([Promise.all(asks).then((all) => all.includes(true)), pause(1000, true)])
  }
  /** Someone who signs in is not done when they stop typing: a code can take a while to come. From then on only they say when the bot goes on. */
  async function staysIfSigningIn(c: Chat): Promise<boolean> {
    if (!c.light || c.turn === "bot" || !await signsIn(c) || !c.light || (c.turn as Chat["turn"]) === "bot") return false
    c.light = false
    show(c)
    return true
  }

  /** When the bot goes on by itself if the person does nothing more. What a page asks them is theirs to answer, however long they think about it. */
  const calmIn = (c: Chat): number | undefined => c.light && !front(c)?.dialog ? Math.max(0, c.touchedAt + calm - Date.now()) : undefined
  /** Whether the person handed it back. It waits for as long as they have it. */
  async function handedBack(b: Browser, c: Chat, signal: AbortSignal | undefined, waits: (on: Waits | null) => void): Promise<boolean> {
    const done = new AbortController(), end = AbortSignal.any([done.signal, over.signal, ...(signal ? [signal] : [])])
    try {
      const given = new Promise<void>((r) => { if (end.aborted) r(); else end.addEventListener("abort", () => r(), { once: true }) })
      c.waiting++
      if (c.turn === "person") waits("person")
      show(c)
      while (c.turn === "person" && !end.aborted) {
        const left = calmIn(c)
        // A sign-in is theirs to end too.
        if (left === 0) { if (!await staysIfSigningIn(c)) await handBack(b.bot, c.id, { still: () => calmIn(c) === 0 }); continue }
        const soon = left === undefined ? [] : [pause(left, true, { signal: end }).catch(() => true)]
        if (await Promise.race([c.back.promise.then(() => true), given.then(() => false), c.felt.promise, ...soon]) === false) break
      }
      return c.turn === "bot"
    } finally { c.waiting--; done.abort(); waits(null); show(c) }
  }

  /** `waits`: told when this waits for its turn, because as many browsers run already as may, or for the person who has this one, and when it doesn't anymore. */
  async function act(bot: string, chat: string, a: Act, signal?: AbortSignal, waits: (on: Waits | null) => void = () => {}): Promise<Done> {
    const b = browserOf(bot), c = chatOf(b, chat), before = c.taken, had = c.turn, brought = c.given
    /** The browser, and word of it if that takes a turn. */
    const got = async (): Promise<BrowserContext> => {
      const mine = { b, said: false, say: (is: boolean) => waits(is ? "turn" : null) }, context = unless(signal, ready(b, c))
      asking.add(mine)
      tell()
      try { return await context } finally { asking.delete(mine); if (mine.said) waits(null) }
    }
    /** What was asked before the person had the browser is never done after it. */
    const afterPerson = async (first: Pick<Done, "done" | "why">): Promise<Done> => {
      const back = await handedBack(b, c, signal, waits)
      if (c.gone) return { ...first, why: "This chat is gone." }
      if (!back) return { ...first, waits: true, why: `${first.why} They still have it.` }
      return { ...first, why: `${first.why} They have given it back, and the page may be another one now. Decide again from what it shows.`, ...await looked() }
    }
    const look = async (how?: Parameters<typeof see>[2]): Promise<{ page?: Seen }> => {
      if (!has(b, c)) return {}
      const page = await using(b, c, async () => { await got(); return see(b, c, how) })
      if (page) return { page }
      return c.turn === "person" && await handedBack(b, c, signal, waits) ? look() : {}
    }
    /** How it went is said also when there is nothing to look at anymore. */
    const looked = (how?: Parameters<typeof see>[2]) => look(how).catch((e) => { if (e instanceof NoBrowser) return {}; throw e })
    const notDone = { done: "no" as const, why: `This was not done. ${taken}` }

    const mine = c.queue.then(async (): Promise<Done> => {
      if (signal?.aborted) return { done: "no", why: "This was stopped." }
      if (had === "person" || c.turn === "person" || c.taken !== before) return afterPerson(notDone)
      const why = refused(a) ?? (a.do !== "open" && !has(b, c) ? "No page is open." : undefined)
      if (why) return { done: "no", why }
      const result = await using(b, c, async (): Promise<Pick<Done, "done" | "why" | "picture" | "site"> & { page?: Seen }> => {
        const context = await got()
        await c.fitting // or what the bot presses could move meanwhile
        // Both take a while, and the person can take over in it.
        if (c.taken !== before) return notDone
        if (a.do === "read" || a.do === "find") {
          if (!front(c)) return { done: "no", why: "No page is open." }
          const page = await see(b, c, a.do === "read" ? { from: a.from } : { words: a.words })
          return page && c.taken === before ? { done: "yes", page } : notDone
        }
        if (a.do === "look") {
          if (!front(c)) return { done: "no", why: "No page is open." }
          const picture = await shoot(b, c, signal)
          if (signal?.aborted) return { done: "no", why: "This was stopped." }
          const page = await see(b, c, { after: true })
          if (!page || c.taken !== before) return notDone
          return picture ? { done: "yes", page, picture } : { done: "no", why: "There is no picture, because the page changes all the time, or it took too long. Go by its text.", page }
        }
        if (a.page === undefined ? front(c) : a.page !== c.page) {
          if (!front(c)) return { done: "no", why: "This was not done, because no page is open anymore. Open one without a page number." }
          return { done: "no", why: a.page === undefined ? `This was not done. Say which page it is for, with its number as \`page\`. It is ${c.page} now.` : `This was not done, because it is page ${c.page} now, and you gave page ${a.page}. Decide again from what it shows now.` }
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
          await cast(c)
        }
      })
      if (result.page) return result
      // Outside of what a takeover waits for.
      if (c.taken !== before) return afterPerson(result as { done: Done["done"]; why: string })
      if (signal?.aborted || result.site) return result
      await arrived(c, signal)
      const seen: { page?: Seen } = await looked({ after: true }), who = c.turn as Chat["turn"]
      // They can have taken it since, and keep it.
      if (!seen.page && who === "person" && !c.gone) return { ...result, waits: true, why: `${result.why ?? "This was done."} ${taken} They still have it.` }
      return { ...result, ...seen }
    })
    // What was brought is for this one, or its page is gone since. Asking which site it would be is no use of it.
    c.queue = mine.catch(() => {}).then(() => { if (c.given === brought && !(a.do === "attach" && a.file === undefined)) c.given = undefined })
    try {
      const said = await mine
      return c.files.size && c.turn === "bot" ? { ...said, files: [...c.files].map(([id, { name, size }]) => ({ id, name: secretsOf(bot).hide(name), size })) /* what is secret can be known only since then */ } : said
    } catch (e) {
      if (e instanceof NoBrowser) throw e
      if (e instanceof Stopped) return { done: "no", why: "This was stopped." }
      return wentWrong(e, true)
    }
  }

  // The person

  /** Whoever waits for the person looks again at how things are. */
  function wake(c: Chat): void {
    c.felt.resolve(true)
    c.felt = Promise.withResolvers()
  }
  /** They are there: what the bot waits for starts anew. */
  function feel(c: Chat): void {
    c.touchedAt = Date.now()
    wake(c)
    if (c.waiting) show(c)
  }
  /** The person did this in a real page. That takes it over, and what they typed is never read. */
  async function touch(bot: string, chat: string, how: Touch): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat), took = takeOver(bot, chat, { light: true })
    const before = c.typed
    if ("text" in how) { c.typed += how.text; c.touched = true; secretsOf(bot).now(chat, c.typed) }
    else if ("key" in how && how.key === "Backspace") { c.typed = [...c.typed].slice(0, -1).join(""); c.touched = true }
    else if ("key" in how && /^(Process|Dead|Unidentified)$/.test(how.key)) c.touched = true // it goes into the field in another way
    else if (before || c.touched) { secretsOf(bot).add(before); void inputs(c, () => remember(b, c)).catch(() => {}) }
    await took
    await staysIfSigningIn(c)
  }

  /** They do something here themselves, so they don't only still have it. */
  function acts(b: Browser, c: Chat): void {
    if (!c.moved?.still) return
    c.moved = { ...c.moved, still: false }
    keep(b, c)
  }

  /** Takes it at once: nothing new starts and nothing is read. Gives back when what the bot was doing has ended too. */
  async function takeOver(bot: string, chat: string, { light = false }: { light?: boolean } = {}): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat)
    acts(b, c)
    const before = c.light
    if (c.turn === "bot" || !light) c.light = light
    feel(c)
    if (c.light !== before) show(c)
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
    if (tab && !tab.dialog && touched) await gather(b, tab.page, true, 1500)
  }

  /** `still`: whether that is so when it comes to it, since the person can do something until then. `from`: only if they had it there, and did nothing with it since. */
  async function handBack(bot: string, chat: string, { from, still = () => true }: { from?: string | undefined; still?: () => boolean } = {}): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat)
    if (from !== undefined) still = () => c.moved?.from === from && c.moved.still
    if (c.turn === "bot") return
    await inputs(c, async () => {
      if (!still()) return
      for (const t of c.tabs) { const d = t.dialog; t.dialog = undefined; await d?.dismiss().catch(() => {}) }
      const all = () => [...c.under.values()]
      // Each had its time from when it began.
      await quiet(b, c, Promise.all(c.under.keys()), () => all().map((x) => x.page), Math.max(0, ...all().map((x) => x.since + actMs - Date.now())))
      await remember(b, c)
      if (!still()) return
      c.turn = "bot"
      next(b, c)
      c.back.resolve()
      show(c)
    })
  }

  /** False if the page refused it. One that takes too long goes on, and handing back waits for it. */
  function under(c: Chat, page: Page, run: Promise<unknown>): Promise<boolean> {
    const mine = run.then(() => true, () => false)
    c.under.set(mine, { page, since: Date.now() })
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
      acts(b, c)
      feel(c)
      await (i.yes ? d.accept(i.text) : d.dismiss()).catch(() => {})
      show(c)
      return true
    }
    const address = i.do === "go" ? webAddress(i.address) : undefined
    if (i.do === "go" ? !address : i.do === "new" ? false : i.do === "key" ? !keys.test(i.key) : !has(b, c)) return false
    if (i.do !== "tab" && i.do !== "close") acts(b, c) // those two can name one that is gone
    return inputs(c, () => using(b, c, async () => {
      await c.acting // which the takeover ends
      const context = await ready(b, c)
      if (c.turn !== "person") return false
      if ((i.do === "go" || i.do === "new") && !front(c)) { await adopt(b, c, await context.newPage()); if (i.do === "new") return true }
      const tab = front(c)
      if (!tab) return false
      const { page } = tab
      if (i.do === "text" || (i.do === "key" && /^[a-zA-Z0-9]$/.test(i.key))) {
        const text = i.do === "text" ? i.text : i.key
        c.typed += text
        c.touched = true
        secretsOf(bot).now(chat, c.typed) // before the page has it
        // Typed, a line's end would be Enter, which sends some forms.
        return under(c, page, text.length <= 100 && !/[\r\n]/.test(text) ? page.keyboard.type(text) : page.keyboard.insertText(text))
      }
      if (i.do === "key") {
        const { touched } = c
        if (i.key === "Backspace") c.typed = [...c.typed].slice(0, -1).join("")
        else await remember(b, c)
        // Any other can change what is in the field, and it is looked at again then.
        c.touched = touched && !/Enter|Tab|Escape/.test(i.key)
        return under(c, page, page.keyboard.press(i.key))
      }
      if (i.do !== "move" && i.do !== "wheel" && i.do !== "up") await remember(b, c)
      if (i.do === "tab") {
        if (!c.tabs[i.tab - 1]) return false
        acts(b, c)
        c.at = i.tab - 1
        next(b, c)
        await cast(c)
        show(c)
      } else if (i.do === "go") {
        void page.goto(address!, { waitUntil: "commit", timeout: loadMs }).catch(() => {})
      } else if (i.do === "new") await adopt(b, c, await context.newPage())
      else if (i.do === "close") { const other = c.tabs[i.tab - 1]; if (!other) return false; acts(b, c); shut(b, c, other) }
      else if (i.do === "back") void page.goBack({ waitUntil: "commit", timeout: loadMs }).catch(() => {})
      else if (i.do === "forward") void page.goForward({ waitUntil: "commit", timeout: loadMs }).catch(() => {})
      else if (i.do === "reload") void page.reload({ waitUntil: "commit", timeout: loadMs }).catch(() => {})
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

  /** What the app draws around the page in front. The newest is always the last that it gets. */
  function stands(c: Chat, s: Stander): void {
    if (s.busy) { s.late = true; return }
    s.busy = true
    void (async () => {
      do {
        s.late = false
        const all = await Promise.all(c.tabs.map(async (t) => ({ tab: t, title: t.dialog ? "" : await Promise.race([t.page.title().catch(() => ""), pause(500, "")]), address: t.page.url() })))
        if (!c.standers.has(s)) return
        const tab = front(c), d = tab?.dialog, at = all.findIndex((t) => t.tab === tab), waits = c.turn === "person" && c.waiting > 0, goesOn = waits ? calmIn(c) : undefined
        const now: Stand = {
          address: all[at]?.address ?? "", title: all[at]?.title ?? "", tab: at + 1, tabs: all.length, all: all.map(({ title, address }) => ({ title, address })), turn: c.turn, waits, paused: c.turn === "person" && !c.light,
          ...(tab?.target ? { target: tab.target } : {}), ...(goesOn === undefined ? {} : { goesOn }),
          ...(d ? { asks: d.message().slice(0, 1000), ...(d.type() === "prompt" ? { words: d.defaultValue().slice(0, 1000) } : {}) } : {}),
        }
        try { s.send(now) } catch { c.standers.delete(s) } // its window is gone
      } while (s.late && c.standers.has(s))
      s.busy = false
    })()
  }
  /** Tells how a chat's real pages stand until `signal`, for the app that shows them. Opens again what was open. */
  async function stand(bot: string, chat: string, send: (s: Stand) => void, signal: AbortSignal): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat), s: Stander = { send, busy: false, late: false }
    signal.throwIfAborted()
    c.standers.add(s)
    signal.addEventListener("abort", () => { c.standers.delete(s); b.used = Date.now() }, { once: true })
    show(c)
    if (b.context || b.kept.get(chat)?.open.length) await ready(b, c)
    show(c)
  }

  /** To everyone who watches. One that is slow gets the newest when it is ready for it, not all that came between. */
  function show(c: Chat, pictured = false): void {
    if (!pictured) for (const s of c.standers) stands(c, s)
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
          const p: Picture = { width: last?.width ?? 1280, height: last?.height ?? 800, ...(jpeg && last ? { jpeg: last.jpeg } : {}), address: tab?.page.url() ?? "", title, tab: c.at + 1, tabs: c.tabs.length, turn: c.turn, ...(tab?.dialog ? { asks: tab.dialog.message().slice(0, 1000), ...(tab.dialog.type() === "prompt" ? { words: tab.dialog.defaultValue().slice(0, 1000) } : {}) } : {}), ...([...browsers.values()].some((b) => isQueued(b) && b.chats.get(c.id) === c) ? { queued: true } : {}) }
          const since = Date.now()
          try { await w.send(p) } catch { c.watchers.delete(w); if (!c.watchers.size) void cast(c) }
          const took = Date.now() - since
          // More came meanwhile, so the page moves.
          if (p.jpeg && w.late && took > slowMs && !c.rough && c.watchers.has(w)) { c.rough = true; c.restsMs = Math.min(5000, Math.max(calmMs, took * 3)); void cast(c) }
          jpeg = true
        } while (w.late && c.watchers.has(w))
        w.busy = false
      })()
    }
  }
  /** Makes the page in front as large as it is shown, but never while the bot does something to it. The app's pages are as large as their place in its window. */
  async function fit(c: Chat): Promise<void> {
    const page = front(c)?.page, was = page?.viewportSize(), { width: w, height: h } = (c.watchers.size ? c.size : undefined) ?? usual
    if (!page || !was || c.acting || o.start) return
    const by = Math.min(Math.max(1, least.width / w, least.height / h), mostSide / w, mostSide / h), width = Math.ceil(w * by), height = Math.ceil(h * by)
    if (was.width === width && was.height === height) return
    // One behind another tab would get as much less as the window's frame takes.
    await Promise.race([page.bringToFront().then(() => page.setViewportSize({ width, height })).catch(() => {}), pause(2000, undefined, { ref: false })])
  }
  /** The dots of a live picture. */
  function dots(c: Chat, page: Page): { width: number; height: number } {
    const of = page.viewportSize()
    if (!of) return c.rough ? usual : { width: mostSide * dense, height: mostSide * dense } // the app's own pages say how large they are only with the picture, which fits into this
    const { width, sharp } = c.size ?? usual, by = Math.min(c.rough ? 1 : dense, sharp * Math.min(1, width / of.width))
    return { width: Math.ceil(of.width * by), height: Math.ceil(of.height * by) }
  }
  /** Sends pictures of the tab in front, while anyone watches, and has it as large as its place. One change after the other. */
  const cast = (c: Chat): Promise<unknown> => c.casts = c.casts.then(async () => { await (c.fitting = fit(c)); await recast(c) }).catch(() => {})
  async function recast(c: Chat): Promise<void> {
    const page = c.watchers.size ? front(c)?.page : undefined
    if (c.casting?.page !== page) { c.rough = false; clearTimeout(c.rests) }
    const size = page && dots(c, page), quality = c.rough ? 50 : 80, how = JSON.stringify([size, quality])
    if (c.casting?.page === page && (!page || c.casting?.how === how)) { await c.casting?.ready; return }
    const old = c.casting, soon = (x: Promise<unknown>) => Promise.race([x.catch(() => {}), pause(actMs, undefined, { ref: false })])
    c.casting = undefined
    // What the page does while nobody looks isn't in the last picture.
    if (old?.page !== page) c.last = undefined
    if (old) { await soon(old.ready); if (!old.page.isClosed()) await soon(old.page.screencast.stop()) }
    if (!page || !size) return
    const casting = c.casting = { page, how, ready: page.bringToFront().then(() => page.screencast.start({ quality, size, onFrame: ({ data, viewportWidth: width, viewportHeight: height }) => {
      if (front(c)?.page !== page || c.casting !== casting) return
      c.last = { page, jpeg: data, width, height }
      clearTimeout(c.rests)
      if (c.rough) c.rests = setTimeout(() => { c.rough = false; void cast(c) }, c.restsMs).unref()
      show(c, true)
    } })).catch(() => {}) as Promise<unknown> }
    await soon(casting.ready)
  }
  /** Whoever watches shows the page this large now. The last one who says so counts. */
  async function size(bot: string, chat: string, s: Size): Promise<void> {
    const c = chatOf(browserOf(bot), chat)
    c.size = s
    if (c.watchers.size) await cast(c)
  }
  /** Until `signal` says it's over. Pictures are only sent, never saved. */
  async function watch(bot: string, chat: string, send: Watcher["send"], signal: AbortSignal): Promise<void> {
    const b = browserOf(bot), c = chatOf(b, chat), w: Watcher = { send, busy: false, late: false }
    signal.throwIfAborted()
    c.watchers.add(w)
    signal.addEventListener("abort", () => { c.watchers.delete(w); b.used = Date.now(); if (!c.watchers.size) { c.size = undefined; void cast(c) } }, { once: true })
    // Looking at a chat that has no page starts nothing.
    try {
      if (b.context || b.kept.get(chat)?.open.length) {
        const there = ready(b, c)
        if (isQueued(b)) show(c)
        await there
      }
    } catch (e) { c.watchers.delete(w); throw e }
    await cast(c)
    show(c, !!c.last)
  }

  /** Keeps what runs from being stopped until `signal`, while its person is asked something about the page. Not for longer than an unused one stays, since others may wait and the person may be away. */
  async function hold(bot: string, chat: string, signal: AbortSignal): Promise<void> {
    const b = browserOf(bot)
    await using(b, chatOf(b, chat), () => pause(holdMs, undefined, { signal, ref: false }).catch(() => {}))
  }

  const idle = setInterval(() => {
    for (const b of browsers.values()) if (b.context && !inUse(b) && Date.now() - b.used >= idleMs) void stop(b)
  }, Math.min(idleMs / 4, 30_000))
  idle.unref()

  return {
    /** Why none can run here, if none can. */
    cannot: async (): Promise<string | undefined> => (o.start ? undefined : cannot(place, o.program)),
    act, takeOver, handBack, input, touch, stand, watch, size, hold, take, give, follow, leave, bring,
    /** Which move brought this bot's browser here. */
    epoch: (bot: string) => browserOf(bot).ledger.epoch(),
    /** Who has the browser in a chat, also when it isn't running. */
    turn: (bot: string, chat: string) => chatOf(browserOf(bot), chat).turn,
    /** The bots that have a profile here, each with the chats that had pages open. */
    kept(): Kept[] {
      const at = path.join(place.folder, "browser")
      return fs.existsSync(at) ? fs.readdirSync(at).filter((b) => botId.test(b)).map((bot) => ({ bot, chats: browserOf(bot).kept.chats() })) : []
    },
    async spare(ms: number): Promise<boolean> {
      const idle = idleOf([...browsers.values()], ms)
      if (idle) await stop(idle)
      return !!idle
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
        c.standers.clear()
        await cast(c)
        c.stop?.abort()
        c.back.resolve()
        await Promise.race([c.acting, pause(actMs)])
        await dropFiles(c)
        for (const t of [...c.tabs]) await t.page.close().catch(() => {})
      }
      b.kept.drop(chat)
    },
    /** Stops a bot's browser. Its pages are there again when it is next used. */
    rest: async (bot: string): Promise<void> => { const b = browsers.get(bot); if (b) await stop(b) },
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
      // Whoever keeps copies gets the last ones first.
      await Promise.all([...browsers.values()].filter((b) => b.live && b.followers.size).map((b) => share(b).catch(() => {})))
      over.abort()
      clearInterval(idle)
      await Promise.all([...browsers.values()].map(stop))
    },
  }
}
export type Browsers = ReturnType<typeof openBrowsers>
