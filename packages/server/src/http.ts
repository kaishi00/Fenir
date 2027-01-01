// Answers requests: the API under /v1/, and the web app's files everywhere else.
// The addresses are in routes/, one file per area.
import http from "node:http"
import type { AddressInfo } from "node:net"
import { EngineError, type Asker, type Provider } from "@fenir/engine"
import { Told } from "@fenir/protocol"
import { openAccounts, type Accounts } from "./accounts.ts"
import { asksOf, openAnswers, type Answers, type Tool } from "./answers.ts"
import { openAway, type AwayOpen, type Options as AwayOptions } from "./away/open.ts"
import { Wire } from "./away/wire.ts"
import { askPerson, openApprovals, type Approvals } from "./approvals.ts"
import { openViews, type Views } from "./views.ts"
import { openReaches } from "./browser-reach.ts"
import { openBrowser, type BrowserOf } from "./browser.ts"
import { browserTool } from "./browser-tool.ts"
import { openChats, type Chats } from "./chats.ts"
import { openChatGPT, type ChatGPT } from "./chatgpt.ts"
import { openClaude, type Claude } from "./claude.ts"
import { commandTool } from "./command-tool.ts"
import { openCommands, Refused, type Commands } from "./commands.ts"
import { smaller } from "./compress.ts"
import { files } from "./files.ts"
import { Gap, openKept, type Kept } from "./kept/store.ts"
import { openLong, type Long } from "./long/store.ts"
import { makeTool } from "./made/tool.ts"
import { openAsks, type AsksOpen } from "./memory/asks.ts"
import { openBoundary, type Boundary, type OtherMemory } from "./memory/boundary.ts"
import type { Keeper } from "./newer/keeper.ts"
import { openMeaning, type Meaning, type Options as MeaningOptions } from "./memory/meaning.ts"
import { openMemory } from "./memory/store.ts"
import { memoryTools } from "./memory/tools.ts"
import { openModels, type Models } from "./models.ts"
import { openNotices, type Notices, type Transport } from "./notices/send.ts"
import { openHome } from "@fenir/home"
import { openPhones, type Phones } from "./notices/iphone.ts"
import { openWebPush, type WebPush } from "./notices/webpush.ts"
import { openPeople, TooSoon, Unsuitable, WrongPassword, type People, type Session } from "./people.ts"
import { openPairing, WrongCode, type Pairing } from "./pairing.ts"
import { type Access, NotFound, type Server } from "./storage.ts"
import { openPins, type Pins } from "./pins.ts"
import { openProfile, type Profile } from "./profile.ts"
import { openReader, type Reader } from "./reader/run.ts"
import { openJobs, type Jobs } from "./jobs.ts"
import { openRunnerAsks, OutcomeUnknown, type RunnerAsks } from "./runner-asks.ts"
import { openFollows, type FollowUps } from "./follows/store.ts"
import { openSchedules, type Schedules } from "./schedules/store.ts"
import { reminderTool } from "./schedules/tool.ts"
import { openShares, type Shares } from "./shares.ts"
import { openSkills, type Skills } from "./skills/store.ts"
import { openTasks, type Tasks } from "./tasks.ts"
import { workTools, taskTools } from "./tasktools.ts"
import { openLookUps } from "./tokens.ts"
import { openUpdates, type Updates } from "./updates.ts"
import type { Vm } from "./vm.ts"
import { openWords } from "./words.ts"
import { openNames } from "./web/names.ts"
import { openOutside } from "./web/open.ts"
import { openPages, type Pages } from "./web/pages.ts"
import { openWeb, type WebSettings } from "./web/settings.ts"
import { searchTool } from "./web/tool.ts"

const sessionSeconds = 90 * 24 * 3600

export class BadRequest extends Error {}
export class NotSignedIn extends Error {}
/** An answer that stays open. */
export class Stream {
  readonly start: (res: http.ServerResponse) => void
  readonly drop: () => void
  /** `drop`: lets go of what it holds, if whoever asked has left before it began. */
  constructor(start: Stream["start"], drop = () => {}) { this.start = start; this.drop = drop }
}
/** Said of what someone else may have written: nothing in it may act here. */
export const onlyToSave = { "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin" }
/** The browser says that this didn't come from Fenir's own pages. */
class OtherSite extends Error {}

export type Context = {
  server: Server; people: People; commands: Commands; runnerAsks: RunnerAsks; jobs: Jobs; browser: BrowserOf; views: Views; pairing: Pairing; chatgpt: ChatGPT; claude: Claude
  chats: Chats; accounts: Accounts; shares: Shares; models: Models; pins: Pins; profile: Profile; updates: Updates; answers: Answers; tasks: Tasks; schedules: Schedules; follows: FollowUps; reader: Reader; memory: Boundary; asks: AsksOpen; approvals: Approvals; kept: Kept; long: Long; skills: Skills; meaning: Meaning; notices: Notices; push: WebPush; phones: Phones; web: WebSettings; pages: Pages; newer: Keeper | undefined; away: AwayOpen
  params: Record<string, string>; query: URLSearchParams; body: unknown; gone: AbortSignal; now: () => number
  /** Where a browser was in the list of updates when it lost the connection. */
  lastEventId: string | undefined
  /** The part of a file that it asks for, if it doesn't want all of it. */
  range: string | undefined
  /** The signed-in person. Throws if there is none. */
  person(): string
  session(): Session
  /** The runner that asks. Throws if there is none. */
  runner(): string
  /** Gives the browser its cookie, or takes it away. */
  setCookie(secret: string | undefined): void
  /** The key of the phone that asks, if it came by iroh. */
  phone: string | undefined
  /** `f` is called once the answer is with whoever asked. */
  arrived(f: () => void): void
  /** The secret, if a cookie brought it. */
  cookie: string | undefined
  /** Throws unless the browser says that one of Fenir's own pages sent this. */
  ownSite(): void
}
export type Route = { name: string; method: string; path: string; handler: (c: Context) => unknown; largest: number; as: "json" | "bytes" }
export const routes: Route[] = []
/** All that a phone gets to by iroh before anyone signed in on it. */
const beforeSignIn = new Set(["house", "set-up", "join-look", "join", "sign-in"])

/** `largest`: how many bytes a request may bring. `as`: what its body is. Bytes come as a Buffer. */
export function route(name: string, method: string, path: string, handler: Route["handler"], largest = 1 << 20, as: Route["as"] = "json"): void {
  routes.push({ name, method, path, handler, largest, as })
}

function match(pattern: string, path: string): Record<string, string> | undefined {
  const want = pattern.split("/"), have = path.split("/")
  if (want.length !== have.length) return undefined
  const params: Record<string, string> = {}
  for (const [i, part] of want.entries()) {
    if (part.startsWith(":")) params[part.slice(1)] = have[i]!
    else if (part !== have[i]) return undefined
  }
  return params
}

function none(): never {
  throw new NotSignedIn("not signed in")
}

async function read(req: http.IncomingMessage, { largest, as }: Route): Promise<unknown> {
  const all = await new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    // What is too large is read to its end but not kept. Answered sooner, the connection could close with the rest still coming, and the answer be lost.
    req.on("data", (part: Buffer) => {
      if ((size += part.length) <= largest) parts.push(part)
      else parts.length = 0
    })
    req.on("end", () => (size <= largest ? resolve(Buffer.concat(parts)) : reject(new BadRequest("too large"))))
    req.on("error", reject)
  })
  if (as === "bytes") return all
  if (all.length === 0) return undefined
  try { return JSON.parse(all.toString("utf8")) } catch { throw new BadRequest("not JSON") }
}

/** `words`: a folder with a file for each language, if not the server's own. `web`: a folder of built files, the web app. `standin`: a model with canned answers. `providers`: where one is reached, if not at its own address. `claude`: how to start Claude Code, if not by its name. `transports`: more ways to tell a device something. `pushAt`: where else than at the browsers' services a push may go. `relayAt`: relays for iPhones that may be used although they have no HTTPS. `tools`: what a bot can do in a chat, made of what comes with the server, and of the long texts there. `otherMemory`: what a person's bots remember with in place of Fenir's own memory. `openAt`: an address and port that a bot may open although it is at home, which only a test's code gives. `newer`: what looks after updates, if this Fenir is a release. `parallelAt`: where Parallel is, if not at its own address. `away`: how it is reached from outside. */
export function serve(server: Server, o: { words?: string; goneAfterMs?: number; web?: string; people?: People; vm?: Pick<Vm, "onSay">; runnerAsks?: RunnerAsks; standin?: Asker; lookAgainMs?: number; providers?: Partial<Record<Provider, string>>; tryAgainMs?: number[]; claude?: string[]; lookEveryMs?: number; mostMissed?: number; lookUpEveryMs?: number; transports?: Transport[]; pushAt?: string[]; relayAt?: string[]; settleMs?: number; againMs?: number; jobsAgainMs?: number; clockEveryMs?: number; readEveryMs?: number; sweepEveryMs?: number; now?: () => number; tools?: (own: Tool[], long: Long, approvals: Approvals) => Tool[]; meaning?: MeaningOptions; otherMemory?: (a: Access) => OtherMemory | undefined; openAt?: { address: string; port: number }; parallelAt?: string; searchMs?: number; atFirstMs?: number; newer?: Keeper; away?: AwayOptions } = {}): http.Server {
  const words = openWords(o.words)
  const people = o.people ?? openPeople(server, o.now)
  const pairing = openPairing(server), commands = openCommands(server, { ...o, save: (a, x) => long.save(a, x), home: () => onWeb.home(), changed: (space) => chats.saved(space) }), runnerAsks = o.runnerAsks ?? openRunnerAsks(server), chatgpt = openChatGPT(server), claude = openClaude(server, o.claude)
  o.vm?.onSay(commands.sayWhy)
  const chats = openChats(server, o.now), updates = openUpdates(server, people, chats, o)
  const shares = openShares(server, o.now)
  const accounts = openAccounts(server, shares, {
    ...o, port: () => (web.address() as AddressInfo | null)?.port,
    changed: (a, id) => models.changed(a, id),
  })
  const profile = openProfile(chats, (person) => updates.tell("profile", person), o.now)
  const models: Models = openModels(server, accounts, shares, chatgpt, claude, (person) => updates.tell("models", person), o)
  const remembers = (person: string) => { updates.tell("memory", person); reader.remembered(server.access(person, server.personalSpace(person))) }, meaning = openMeaning(server, o.meaning, () => updates.tell("models")), memory = openBoundary(openMemory(server, chats, o.now, remembers, meaning), chats, remembers, o.now, o.otherMemory)
  const onWeb = openWeb(server, { ...o, changed: () => updates.tell("web") })
  const contextOf = (a: Access, chat: string) => { const ref = chats.modelOf(a, chat); return (ref && models.known(a, ref).context) ?? null }
  const long = openLong(server, chats, (a, chat) => answers.left(a, chat), o.now, (...of) => pages.open(...of))
  const names = openNames(server), pages: Pages = openPages(chats, long.save, openOutside(openHome({ networks: onWeb.home }), { names: names.all, also: o.openAt }), o.now, onWeb.draws)
  const jobs = openJobs(server, chats, commands, runnerAsks, o)
  const browser = openBrowser(chats, commands, runnerAsks, onWeb.home, openReaches(server, {
    saved: () => ({ home: "closed", administer: false }), // nobody can set it yet
    port: () => (web.address() as AddressInfo | null)?.port, doors: names.doors,
  })), approvals = openApprovals(chats, o.now), views = openViews({
    // A picture can say that the browser was given back when the answer to that was lost.
    watch: (a, chat, send, signal) => browser.watch(a, chat, (p) => { if (p.turn === "bot") tasks.gaveBack(a, chat); return send(p) }, signal),
  }, o)
  const asks = openAsks(memory, chats, o.now), tasks = openTasks(server, chats, o.now, (person) => updates.tell("tasks", person), (a, model) => models.find(a, model) !== undefined, contextOf)
  const push = openWebPush(server, o), phones = openPhones(server, push, o), notices = openNotices(server, people, chats, { ...o, transports: [push, phones, ...o.transports ?? []] })
  const schedules = openSchedules(server, chats, tasks, { ...o, tell: (person) => updates.tell("schedules", person), came: notices.now })
  const follows = openFollows(chats, o)
  const forTasks = taskTools(chats, tasks, approvals, (a, chat) => tools.some((t) => t.work === true && (t.there?.(a, chat) ?? true))) // a task without tools could do nothing that an answer can't
  const own: Tool[] = [...memoryTools(memory, chats, asks), profile.tool, reminderTool(chats, schedules, notices.reaches, o.now), ...forTasks, long.tool, searchTool(chats, long, onWeb, o.now), browserTool(chats, browser, commands, () => kept, askPerson(approvals, tasks)), commandTool(server, chats, commands, pairing, approvals, tasks, () => long, o), makeTool(() => kept)], tools: Tool[] = [...(o.tools?.(own, long, approvals) ?? own), ...workTools(chats, tasks)]
  const skills = openSkills(chats, () => new Set(tools.map((t) => t.name).filter((n) => n !== "search_web" || onWeb.on())), (person) => updates.tell("skills", person), o.now)
  const reader = openReader(server, chats, models, memory, {
    now: (a, bot) => chats.bot(a, bot).personality, suggest: (a, chat, line, replaces) => profile.suggest(a, chat, { to: "personality", line, ...(replaces === undefined ? {} : { replaces }) }),
  }, asksOf(chats, models, tools), o)
  const kept: Kept = openKept(server, chats, long, { now: o.now, look: (a, chat) => answers.look(a, chat), changed: (person) => updates.tell("files", person), sweepEveryMs: o.sweepEveryMs })
  const answers: Answers = openAnswers(chats, models, updates, reader, tasks, o.now, tools, memory, kept)
  answers.use({ late: (a, chat) => approvals.withdrawLate(a, chat), now: (a, chat) => approvals.withdraw(a, chat) })
  const pins = openPins(server, updates.say)
  const app = o.web === undefined ? undefined : files(o.web)
  const away = openAway(server, people, (w) => { far.emit("connection", w) }, () => updates.tell("away"), o.away)

  /** By what a request gives up on: the session it came from. */
  const working = new Map<AbortSignal, { session: string; end: () => void }>()
  people.onEnd((s) => { for (const w of working.values()) if (w.session === s.id) w.end() })

  async function answer(req: http.IncomingMessage, stop: AbortController, arrived: (f: () => void) => void): Promise<[number, unknown, http.OutgoingHttpHeaders?]> {
    const gone = stop.signal, phone = req.socket instanceof Wire ? req.socket.phone : undefined
    let ended = false
    try {
      const { pathname: path, searchParams: query } = new URL(req.url ?? "/", "http://fenir")
      for (const r of routes) {
        const params = r.method === req.method ? match(r.path, path) : undefined
        if (!params) continue
        const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1], headers: http.OutgoingHttpHeaders = {}
        const cookie = bearer || phone ? undefined : /(?:^|;)\s*fenir=([^;\s]+)/.exec(req.headers.cookie ?? "")?.[1]
        const ownSite = () => {
          const from = URL.parse(req.headers.origin ?? "")?.host
          if (req.headers["sec-fetch-site"] !== "same-origin" && !(from && from === req.headers.host)) throw new OtherSite("This has to come from Fenir's own page")
        }
        const session = () => {
          // A browser sends the cookie along whoever asks, so a change needs more than that.
          if (cookie && req.method !== "GET") ownSite()
          const s = people.check(bearer ?? cookie ?? "", phone) ?? none()
          if (phone) away.knows(phone)
          else names.saw(s.person, req.headers.host)
          working.set(gone, { session: s.id, end: () => { ended = true; stop.abort() } })
          return s
        }
        if (phone && !beforeSignIn.has(r.name)) session()
        const c: Omit<Context, "body"> = {
          server, people, commands, runnerAsks, jobs, browser, views, pairing, chatgpt, claude, chats, accounts, shares, models, pins, profile, updates, answers, tasks, schedules, follows, reader, memory, asks, approvals, kept, long, skills, meaning, notices, push, phones, web: onWeb, pages, newer: o.newer, away, phone, params, query, gone, now: o.now ?? Date.now, arrived, cookie, ownSite, session,
          lastEventId: req.headers["last-event-id"] as string | undefined, range: req.headers.range,
          person: () => session().person,
          runner: () => pairing.checkSecret(bearer ?? "") ?? none(),
          setCookie(secret) {
            const https = req.headers["x-forwarded-proto"] === "https"
            headers["set-cookie"] = `fenir=${secret ?? ""}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${secret ? sessionSeconds : 0}${https ? "; Secure" : ""}`
          },
        }
        const said = await r.handler({ ...c, body: await read(req, r) })
        if (ended && said instanceof Stream) { said.drop(); throw new NotSignedIn() } // they were signed out while it was fetched
        return [200, said ?? {}, headers]
      }
      return phone ? none() : [404, { error: "not found" }]
    } catch (e) {
      if (ended) return [401, { error: "not signed in" }]
      const status = e instanceof NotFound ? 404 : e instanceof NotSignedIn ? 401 : e instanceof WrongCode || e instanceof WrongPassword || e instanceof OtherSite ? 403 : e instanceof TooSoon ? 429 : e instanceof OutcomeUnknown ? 502
        : e instanceof Refused || e instanceof EngineError ? 409 : e instanceof BadRequest || e instanceof Unsuitable || (e as Error).message.startsWith("Not a valid message") ? 400 : 500
      // The log names what went wrong, never what was sent.
      if (status === 500 && !req.errored) console.error(`${req.method} failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
      return [status, { error: words.inTheirs(req.headers["accept-language"], status === 500 ? "Something went wrong on the server" : e instanceof Told ? e.said : (e as Error).message), ...(e instanceof Gap ? { has: e.has } : {}) }, e instanceof TooSoon ? { "retry-after": String(e.seconds) } : {}]
    } finally { working.delete(gone) }
  }

  const headersMs = o.away?.headersMs ?? 60_000
  const heard: http.RequestListener = async (req, res) => {
    if (app && !(req.socket instanceof Wire) && await app(req, res)) return
    const gone = new AbortController()
    res.on("close", () => { gone.abort(); working.delete(gone.signal) }) // updates look at their session again and again, which puts them back
    if (req.socket instanceof Wire && !people.knows(req.socket.phone)) {
      // A stranger says all of it, or goes on saying it.
      const w = req.socket
      let seen = w.got
      const look = setInterval(() => { if (req.complete || w.destroyed) return clearInterval(look); if (w.got === seen) w.destroy(); seen = w.got }, headersMs).unref()
      res.on("close", () => clearInterval(look))
    }
    const [status, body, headers] = await answer(req, gone, (f) => { (req.socket instanceof Wire ? req.socket : res).once("finish", f) })
    if (res.destroyed) return body instanceof Stream ? body.drop() : undefined
    if (body instanceof Stream) return body.start(res)
    const said = await smaller(req, Buffer.from(JSON.stringify(body)))
    if (res.destroyed) return
    res.writeHead(status, { ...headers, ...said.headers, "content-type": "application/json", "cache-control": "no-store" })
    res.end(said.data)
  }
  const web = http.createServer(heard)
  /** What comes by iroh. An app there ends its side once it has asked, and still waits for the answer. */
  const far = http.createServer({ headersTimeout: headersMs, requestTimeout: 0, connectionsCheckingInterval: headersMs / 2 }, heard) // a large file may take long over a phone's connection
  Object.assign(far, { httpAllowHalfOpen: true }) // which its types leave out
  far.emit("listening") // it never does, and only then looks at what takes too long
  const lookUps = openLookUps(server, chats, models, { ...o, counted: tasks.next })
  web.on("listening", () => { void away.start(); void notices.start(); void schedules.start(); void tasks.resume(); void reader.start(); void kept.start() })
  web.on("close", () => { void away.close(); far.close(); views.close(); runnerAsks.close(); schedules.close(); notices.close(); lookUps.close(); tasks.close(); kept.close(); answers.close(); reader.close(); updates.close(); accounts.close(); models.close(); chatgpt.close(); claude.close(); void memory.close(); void long.close(); void meaning.close() })
  return web
}
