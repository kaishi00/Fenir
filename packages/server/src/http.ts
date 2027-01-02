// Answers requests: the API under /v1/, and the web app's files everywhere else.
// The addresses are in routes/, one file per area.
import http from "node:http"
import type { AddressInfo } from "node:net"
import { EngineError, type Asker, type PlanId, type Provider } from "@fenir/engine"
import { Told } from "@fenir/protocol"
import { openAccounts, type Accounts } from "./accounts.ts"
import { asksOf, openAnswers, type Answers, type Tool } from "./answers.ts"
import { openAdmin, type Admin } from "./admin.ts"
import { openAway, type AwayOpen, type Options as AwayOptions } from "./away/open.ts"
import { openTailscale, type Options as TailscaleOptions, type Tailscale } from "./away/tailscale.ts"
import { isLoopback } from "./at-home.ts"
import { Wire } from "./away/wire.ts"
import { askPerson, openApprovals, type Approvals } from "./approvals.ts"
import { mayHand, openHanding, type HandingOf } from "./handing.ts"
import { openViews, type Views } from "./views.ts"
import { openReaches } from "./browser-reach.ts"
import { openBrowser, type BrowserOf } from "./browser.ts"
import { browserTool } from "./browser-tool.ts"
import { roomIn } from "./context.ts"
import { openChats, type Chats } from "./chats.ts"
import { openClaude, type Claude } from "./claude.ts"
import { openChecks } from "./checks.ts"
import { openPlaces } from "./code/adding.ts"
import { codeTools } from "./code/tools.ts"
import { openWork, type Work } from "./code/work.ts"
import { openTrips } from "./code/trips.ts"
import { openComputers, type Computers } from "./computers.ts"
import { openMachines, type Machines } from "./machines.ts"
import { commandTool, levelFor, levelsIn, narrowest, whyBoxed } from "./command-tool.ts"
import { HasSecret, NoSpace, openCommands, Refused, type Commands } from "./commands.ts"
import { smaller } from "./compress.ts"
import { files } from "./files.ts"
import { Gap, openKept, type Kept } from "./kept/store.ts"
import { whatFailed, type Log } from "./log.ts"
import { openLong, type Long } from "./long/store.ts"
import { makeTool } from "./made/tool.ts"
import { openAsks, type AsksOpen } from "./memory/asks.ts"
import { openBoundary, type Boundary, type OtherMemory } from "./memory/boundary.ts"
import type { Awake } from "./awake.ts"
import { openHearing, type Hearing, type Options as HearingOptions } from "./heard/hearing.ts"
import type { Keeper } from "./newer/keeper.ts"
import { openMeaning, type Meaning, type Options as MeaningOptions } from "./memory/meaning.ts"
import { openMemory } from "./memory/store.ts"
import { memoryTools } from "./memory/tools.ts"
import { openModels, type Models } from "./models.ts"
import { openNotices, type Notices, type Transport } from "./notices/send.ts"
import { fenirHere, hidden, openHome } from "@fenir/home"
import { openPhones, type Phones } from "./notices/iphone.ts"
import { openWebPush, type WebPush } from "./notices/webpush.ts"
import { openPeople, TooSoon, Unsuitable, WrongPassword, type People, type Session } from "./people.ts"
import { openPairing, WrongCode, type Pairing } from "./pairing.ts"
import { type Access, NotFound, type Server } from "./storage.ts"
import { openPins, type Pins } from "./pins.ts"
import { openPlan, type Plan } from "./plans.ts"
import { openProfile, type Profile } from "./profile.ts"
import { openReader, type Reader } from "./reader/run.ts"
import { openJobs, type Jobs } from "./jobs.ts"
import { soundTool, videoTool } from "./heard/tool.ts"
import { openSoFar } from "./so-far.ts"
import { openAppAsks, openRunnerAsks, OutcomeUnknown, type RunnerAsks } from "./runner-asks.ts"
import { openStanding } from "./events/standing.ts"
import { NotSigned, openEvents, type Events, type Look } from "./events/store.ts"
import { eventTool } from "./events/tool.ts"
import { openFollows, type FollowUps } from "./follows/store.ts"
import { openWakes, type OpenWakes } from "./follows/wakes.ts"
import { comeBackTool } from "./follows/tool.ts"
import { openSchedules, type Schedules } from "./schedules/store.ts"
import { reminderTool } from "./schedules/tool.ts"
import { openShares, type Shares } from "./shares.ts"
import { openSkillSaves, type SkillSaves } from "./skills/save.ts"
import { openSkills, type Skills } from "./skills/store.ts"
import { openSkillUse, type Tried } from "./skills/use.ts"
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
  server: Server; people: People; commands: Commands; runnerAsks: RunnerAsks; appAsks: RunnerAsks; jobs: Jobs; browser: BrowserOf; work: Work; machines: Machines; computers: Computers; views: Views; pairing: Pairing; plans: Record<PlanId, Plan>; claude: Claude
  chats: Chats; accounts: Accounts; shares: Shares; models: Models; pins: Pins; profile: Profile; updates: Updates; answers: Answers; tasks: Tasks; handing: HandingOf; schedules: Schedules; events: Events; follows: FollowUps; wakes: Pick<OpenWakes, "choose"> & { changed(a: Access): void }; reader: Reader; memory: Boundary; asks: AsksOpen; approvals: Approvals; kept: Kept; hearing: Hearing; long: Long; skills: Skills; saves: SkillSaves; meaning: Meaning; notices: Notices; push: WebPush; phones: Phones; web: WebSettings; pages: Pages; admin: Admin; newer: Keeper | undefined; away: AwayOpen; tailscale: Tailscale
  params: Record<string, string>; query: URLSearchParams; body: unknown; gone: AbortSignal; now: () => number
  /** Where a browser was in the list of updates when it lost the connection. */
  lastEventId: string | undefined
  awake: Awake | undefined
  /** The part of a file that it asks for, if it doesn't want all of it. */
  range: string | undefined
  header(name: string): string | undefined
  /** The signed-in person. Throws if there is none. */
  person(): string
  session(): Session
  /** The secret that came in the request's header. */
  bearer: string | undefined
  /** The runner that asks. Throws if there is none. */
  runner(): string
  /** Gives the browser its cookie, or takes it away. */
  setCookie(secret: string | undefined): void
  /** The key of the phone that asks, if it came by iroh. */
  phone: string | undefined
  /** `f` is called once the answer is with whoever asked. */
  arrived(f: () => void): void
  /** It came over HTTPS, as what adds that says. */
  https: boolean
  /** The secret, if a cookie brought it. */
  cookie: string | undefined
  /** Throws unless the browser says that one of Fenir's own pages sent this. */
  ownSite(): void
}
export type Route = { name: string; method: string; path: string; handler: (c: Context) => unknown; largest: number | ((c: Omit<Context, "body">) => number); as: "json" | "bytes"; arrives?: Arrives | undefined }
/** Hears how many bytes of a body are here, while the rest still comes. */
type Arrives = (c: Omit<Context, "body">) => (size: number) => void
export const routes: Route[] = []
/** All that a phone gets to by iroh before anyone signed in on it. */
const beforeSignIn = new Set(["house", "set-up", "join-look", "join", "sign-in"])

/** `largest`: how many bytes a request may bring. What that throws is the answer. `as`: what its body is. Bytes come as a Buffer. */
export function route(name: string, method: string, path: string, handler: Route["handler"], largest: Route["largest"] = 1 << 20, as: Route["as"] = "json", arrives?: Arrives): void {
  routes.push({ name, method, path, handler, largest, as, arrives })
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

async function read(req: http.IncomingMessage, { largest, as, arrives }: Route, c: Omit<Context, "body">): Promise<unknown> {
  let most = 0, no: unknown, heard: ((size: number) => void) | undefined
  try { most = typeof largest === "number" ? largest : largest(c) } catch (e) { no = e }
  try { heard = arrives?.(c) } catch { /* its handler says why */ }
  const all = await new Promise<Buffer>((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    // What is too large is read to its end but not kept. Answered sooner, the connection could close with the rest still coming, and the answer be lost.
    req.on("data", (part: Buffer) => {
      if ((size += part.length) <= most) parts.push(part)
      else parts.length = 0
      heard?.(size)
    })
    req.on("end", () => (size <= most ? resolve(Buffer.concat(parts)) : reject(no ?? new BadRequest("too large"))))
    req.on("error", reject)
  })
  if (as === "bytes") return all
  if (all.length === 0) return undefined
  try { return JSON.parse(all.toString("utf8")) } catch { throw new BadRequest("not JSON") }
}

/** `words`: a folder with a file for each language, if not the server's own. `web`: a folder of built files, the web app. `standin`: a model with canned answers. `providers`: where one is reached, if not at its own address. `claude`: how to start Claude Code, if not by its name. `transports`: more ways to tell a device something. `pushAt`: where else than at the browsers' services a push may go. `relayAt`: relays for iPhones that may be used although they have no HTTPS. `tools`: what a bot can do in a chat, made of what comes with the server, and of the long texts there. `otherMemory`: what a person's bots remember with in place of Fenir's own memory. `skills`: how a bot finds its skills, for a test of that. `own`: the home's own public addresses, as networks. `openAt`: an address and port that a bot may open although it is at home, which only a test's code gives. `newer`: what looks after updates, if this Fenir is a release. `away`: how it is reached from outside. `parallelAt`: where Parallel is, if not at its own address. `log`: what the server said, for a bot that may administer Fenir. `look`: finds out how something outside stands that a bot waits for, if GitHub itself isn't to be asked, at `github` if not at its own address. */
export function serve(server: Server, o: {
  /** How many bytes are free on the disk, for a test. */ free?: () => number
  words?: string
  goneAfterMs?: number
  hidden?: () => boolean
  newestAgainMs?: number
  web?: string
  people?: People
  vm?: Pick<Vm, "onSay">
  runnerAsks?: RunnerAsks
  appAsks?: RunnerAsks
  standin?: Asker
  lookAgainMs?: number
  providers?: Partial<Record<Provider, string>>
  tryAgainMs?: number[]
  claude?: string[]
  lookEveryMs?: number
  mostMissed?: number
  lookUpEveryMs?: number
  transports?: Transport[]
  pushAt?: string[]
  relayAt?: string[]
  settleMs?: number
  sendsMs?: number
  againMs?: number
  jobsAgainMs?: number
  clockEveryMs?: number
  readEveryMs?: number
  sweepEveryMs?: number
  now?: () => number
  tools?: (own: Tool[], long: Long, approvals: Approvals, tasks: Tasks) => Tool[]
  meaning?: MeaningOptions
  hearing?: HearingOptions
  otherMemory?: (a: Access) => OtherMemory | undefined
  skills?: Tried
  own?: () => string[]
  openAt?: { address: string; port: number }
  parallelAt?: string
  searchMs?: number
  atFirstMs?: number
  newer?: Keeper
  awake?: Awake
  away?: AwayOptions
  tailscale?: TailscaleOptions
  itself?: (req: http.IncomingMessage) => boolean
  log?: Pick<Log, "read" | "gone">
  look?: Look | undefined
  github?: string
  lookTriesMs?: number[]
} = {}): http.Server {
  const words = openWords(o.words)
  const people = o.people ?? openPeople(server, o.now)
  const pairing = openPairing(server), commands = openCommands(server, { ...o, save: (a, x) => long.save(a, x), home: () => home(), fenir: () => fenirHere((web.address() as AddressInfo | null)?.port ?? 0, names.doors()), hidden: o.hidden ?? hidden, key: (a, c, chat) => admin.keyFor(a, c, chat), far: (a, c, chat) => machines.refuses(a, c.machine!, levelOf(a, chat), () => approvals.allowed(a, chat, "machine", c.machine!.name) !== undefined || approvals.saidYesTo(a, c.id)), changed: (space) => chats.saved(space), came: (person) => notices.now(person) }), runnerAsks = o.runnerAsks ?? openRunnerAsks(server), plans = { chatgpt: openPlan("chatgpt", server), grok: openPlan("grok", server) }, claude = openClaude(server, o.claude)
  o.vm?.onSay(commands.sayWhy)
  const chats = openChats(server, o.now), updates = openUpdates(server, people, chats, o)
  const shares = openShares(server, o.now)
  const accounts = openAccounts(server, shares, {
    ...o, port: () => (web.address() as AddressInfo | null)?.port,
    changed: (a, id) => models.changed(a, id),
  })
  const profile = openProfile(chats, (person) => updates.tell("profile", person), o.now)
  const models: Models = openModels(server, accounts, shares, plans, claude, (person) => updates.tell("models", person), { ...o, sounds: () => hearing.sounds() })
  const remembers = (person: string, itsSkills = false) => { const a = server.access(person, server.personalSpace(person)); updates.tell("memory", person); if (itsSkills) { updates.tell("skills", person); use.changed(a) } reader.remembered(a); changedFor(() => a) }, meaning = openMeaning(server, o.meaning, () => updates.tell("models")), memory = openBoundary(openMemory(server, chats, o.now, remembers, meaning), chats, remembers, o.now, o.otherMemory)
  const onWeb = openWeb(server, { ...o, changed: () => { updates.tell("web"); updates.tell("skills") } }) // what a skill needs may be there now, or no more
  const home = () => [...onWeb.home(), ...o.own?.() ?? []]
  const contextOf = (a: Access, chat: string) => { const ref = chats.modelOf(a, chat); return (ref && models.known(a, ref).context) ?? null }
  const long = openLong(server, chats, (a, chat) => answers.left(a, chat), o.now, (...of) => pages.open(...of), () => kept)
  const names = openNames(server), pages: Pages = openPages(chats, long.save, openOutside(openHome({ networks: home }), { names: names.all, also: o.openAt }), o.now, onWeb.draws)
  const appAsks = o.appAsks ?? openAppAsks(server, people)
  const jobs = openJobs(server, chats, commands, runnerAsks, o)
  const browser = openBrowser(chats, commands, runnerAsks, home, openReaches(server, {
    saved: () => ({ home: "closed", administer: false }), // nobody can open the home yet, and Fenir stays closed to a bot that may administer it too
    port: () => (web.address() as AddressInfo | null)?.port, doors: names.doors,
  }), appAsks, o.now, onWeb.browsers), approvals = openApprovals(chats, o.now, (a, saved) => levelFor(server, pairing, a, saved)), handing = openHanding(chats, o.now), views = openViews({
    // A picture can say that the browser was given back when the answer to that was lost.
    watch: (a, chat, send, signal) => browser.watch(a, chat, (p) => { if (p.turn === "bot") tasks.gaveBack(a, chat, () => browser.waited(a, chat) || approvals.waits(a, chat, "at-browser")); return send(p) }, signal),
  }, o)
  const has = () => new Set(tools.map((t) => t.name).filter((n) => n !== "search_web" || onWeb.on())), use = openSkillUse(chats, has, meaning, { ...o, roomOf: (a, chat) => roomIn(contextOf(a, chat)), could: (a, chat) => answers.could(a, chat) })
  const skills = openSkills(server, chats, has, (a) => { updates.tell("skills", a.person); use.changed(a) }, o.now), saves = openSkillSaves(chats, skills, use, meaning)
  const asks = openAsks(memory, chats, o.now), tasks = openTasks(server, chats, o.now, (person) => updates.tell("tasks", person), (a, model) => models.find(a, model) !== undefined, contextOf), levelsOf = levelsIn(server, chats, pairing), levelOf = (a: Access, chat: string, doer?: string) => narrowest(levelsOf(a, chat, doer))
  const work = openWork(server, chats, commands, runnerAsks, tasks, { ...o, levelOf, asks: askPerson(approvals, tasks), withdraw: (a, chat) => approvals.withdraw(a, chat, "older"), home: onWeb.home, changed: (person) => updates.tell("repositories", person) })
  const machines = openMachines(server, chats, commands, runnerAsks, approvals, { now: o.now, onlyBoxed: () => whyBoxed(pairing), changed: (person) => updates.tell("machines", person), taken: (a, name) => computers.find(a, name) !== undefined })
  const computers: Computers = openComputers(server, chats, commands, pairing, machines, approvals, { changed: (person) => updates.tell("machines", person) }), trips = openTrips(server, chats, commands, runnerAsks, work, o.now)
  const push = openWebPush(server, o), phones = openPhones(server, push, o), notices = openNotices(server, people, chats, { ...o, transports: [push, phones, ...o.transports ?? []] })
  const wakes = openWakes(server, chats, tasks, models, meaning, { ...o, halt: (a, chat) => answers.drop(a, chat) }), schedules = openSchedules(server, chats, tasks, openChecks(server, chats, commands, pairing, approvals, o), { ...o, also: wakes, tell: (person) => updates.tell("schedules", person), came: notices.now })
  const follows = openFollows(chats, o), events = openEvents(server, chats, tasks, long, { ...o, look: "look" in o ? o.look : openStanding({ signed: work.github, isOwner: work.isOwner, at: o.github, now: o.now }), changed: (person) => updates.tell("events", person) })
  const forTasks = taskTools(chats, tasks, approvals, (a, chat) => tools.some((t) => t.work === true && (t.there?.(a, chat) ?? true)) || mayHand(chats.open(a), chat), openPlaces(chats, work, levelOf, askPerson(approvals, tasks))) // a task without tools could do nothing that an answer can't
  const admin = openAdmin(server, chats, { commands, accounts, models, reader: () => reader, pins: () => pins, web: () => onWeb, meaning, updates, away: () => away, tailscale: () => tailscale, tasks, shares, left: (a, chat) => answers.left(a, chat), asks: askPerson(approvals, tasks) }, o)
  const own: Tool[] = [...memoryTools(memory, chats, asks), profile.tool, reminderTool(chats, schedules, notices.reaches, async (a) => (await models.list(a)).models, o.now), comeBackTool(chats, o.now), ...wakes.tools, ...forTasks, long.tool, searchTool(chats, long, onWeb, o.now), browserTool(chats, browser, () => kept, askPerson(approvals, tasks), tasks), commandTool(server, chats, commands, levelsOf, approvals, tasks, () => long, () => work, machines, computers, trips, openSoFar(server, commands, runnerAsks), { ...o, files: { fetch: jobs.fetch, got: (...f) => kept.got(...f) } }), ...codeTools(chats, work, approvals, tasks, levelOf), eventTool(chats, events, o.now), makeTool(() => kept), videoTool(() => kept), soundTool(() => kept), admin.tool, use.tool, saves.tool], tools: Tool[] = [...(o.tools?.(own, long, approvals, tasks) ?? own), ...workTools(chats, tasks, { beforeEnd: work.beforeEnd, state: work.state })]
  const reader = openReader(server, chats, models, memory, {
    now: (a, bot) => chats.bot(a, bot).personality, suggest: (a, chat, line, replaces) => profile.suggest(a, chat, { to: "personality", line, ...(replaces === undefined ? {} : { replaces }) }),
  }, asksOf(chats, models, tools, use), o)
  const hearing = openHearing(server, o.hearing, () => updates.tell("files"))
  const kept: Kept = openKept(server, chats, long, { hearing, now: o.now, look: (a, chat) => answers.look(a, chat), changed: (person) => updates.tell("files", person), sweepEveryMs: o.sweepEveryMs, free: o.free })
  const answers: Answers = openAnswers(chats, models, updates, reader, tasks, o.now, tools, memory, kept, use)
  answers.use({ late: (a, chat) => approvals.withdrawLate(a, chat), now: (a, chat) => approvals.withdraw(a, chat) })
  const pins = openPins(server, updates.say)
  // A change can make something due sooner, or end what a bot looks at. Many come at once.
  const changed = new Set<string>()
  let soon: NodeJS.Timeout | undefined
  function changedFor(of: () => Access): void { try { const a = of(); if (wakes.changed(a)) schedules.wind(a) } catch (e) { if (!(e instanceof NotFound)) console.error(`What is due couldn't be looked at: ${whatFailed(e)}`) } }
  chats.onChange((space) => {
    changed.add(space)
    soon ??= setTimeout(() => {
      soon = undefined
      const all = [...changed]
      changed.clear()
      for (const space of all) changedFor(() => { const p = server.db.prepare("SELECT id FROM people WHERE space = ?").get(space); if (!p) throw new NotFound(); return server.access(p.id as string, space) })
    }, 100).unref()
  })
  const app = o.web === undefined ? undefined : files(o.web)
  /** Requests that came without HTTPS and are still open. */
  const plain = new Set<http.ServerResponse>()
  const away = openAway(server, people, (w) => { far.emit("connection", w) }, () => { if (away.https().only) for (const res of plain) res.destroy(); updates.tell("away") }, { port: () => (web.address() as AddressInfo | null)?.port, ...o.away })
  const tailscale = openTailscale(server, () => (web.address() as AddressInfo | null)?.port, {
    use: (person, address) => away.change(person, "address", { address }),
    leave: async (person, gave, now) => {
      // Also by what it is, and not only by which one was given last, since a crash can leave an older one.
      const { address } = await away.state()
      if (!address || (address !== gave && !new URL(address).hostname.endsWith(".ts.net"))) return true
      if (address === now) return false
      if (away.https().only && !now?.startsWith("https:")) await away.changeHttps(person, false, false) // it was what had HTTPS, and nobody could get in any more
      await away.change(person, "home", {})
      return true
    },
    changed: () => updates.tell("away"),
  }, o.tailscale)
  /** Only what adds HTTPS can say that it did, here or on another computer of the home. A browser never sends this by itself, and who adds it by hand gives away nothing but their own connection, and still has to sign in. */
  const overHttps = (req: http.IncomingMessage) => req.headers["x-forwarded-proto"] === "https"
  const itself = o.itself ?? ((req: http.IncomingMessage) => isLoopback(req.socket.remoteAddress ?? ""))

  /** By what a request gives up on: the session it came from. */
  const working = new Map<AbortSignal, { session: string; end: () => void }>()
  people.onSetUp(() => server.changeSetting("welcome", "on")) // routes/welcome.ts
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
          server, people, commands, runnerAsks, appAsks, jobs, browser, work, machines, computers, views, pairing, plans, claude, chats, accounts, shares, models, pins, profile, updates, answers, tasks, handing, schedules, events, follows, wakes: { choose: wakes.choose, changed: (a) => changedFor(() => a) }, reader, memory, asks, approvals, kept, hearing, long, skills, saves, meaning, notices, push, phones, web: onWeb, pages, newer: o.newer, admin, bearer, away, tailscale, phone, params, query, gone, now: o.now ?? Date.now, arrived, cookie, ownSite, session,
          lastEventId: req.headers["last-event-id"] as string | undefined, range: req.headers.range,
          header: (name) => { const h = req.headers[name]; return typeof h === "string" ? h : undefined },
          person: () => session().person, https: overHttps(req), awake: o.awake,
          runner: () => pairing.checkSecret(bearer ?? "") ?? none(),
          setCookie(secret) {
            headers["set-cookie"] = `fenir=${secret ?? ""}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${secret ? sessionSeconds : 0}${overHttps(req) ? "; Secure" : ""}`
          },
        }
        const said = await r.handler({ ...c, body: await read(req, r, c) })
        if (ended && said instanceof Stream) { said.drop(); throw new NotSignedIn() } // they were signed out while it was fetched
        return [200, said ?? {}, headers]
      }
      return phone ? none() : [404, { error: "not found" }]
    } catch (e) {
      if (ended) return [401, { error: "not signed in" }]
      const status = e instanceof NotFound ? 404 : e instanceof NotSignedIn ? 401 : e instanceof WrongCode || e instanceof NotSigned || e instanceof WrongPassword || e instanceof OtherSite ? 403 : e instanceof TooSoon ? 429 : e instanceof OutcomeUnknown ? 502
        : e instanceof HasSecret ? 422 : e instanceof NoSpace ? 507 : e instanceof Refused || e instanceof EngineError ? 409 : e instanceof BadRequest || e instanceof Unsuitable || (e as Error).message.startsWith("Not a valid message") ? 400 : 500
      // The log names what went wrong, never what was sent.
      if (status === 500 && !req.errored) console.error(`${req.method} failed: ${(e as Error).name} ${(e as NodeJS.ErrnoException).code ?? ""}`)
      return [status, { error: words.inTheirs(req.headers["accept-language"], status === 500 ? "Something went wrong on the server" : e instanceof Told ? e.said : (e as Error).message), ...(e instanceof Gap ? { has: e.has } : {}) }, e instanceof TooSoon ? { "retry-after": String(e.seconds) } : {}]
    } finally { working.delete(gone) }
  }

  const headersMs = o.away?.headersMs ?? 60_000
  /** Says no to a browser without HTTPS, if the owner wants that. This computer itself always gets in, and so does an app, whose way is encrypted. */
  function without(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    if (req.socket instanceof Wire || overHttps(req) || (itself(req) && req.headers["x-forwarded-proto"] === undefined)) return false
    plain.add(res)
    res.on("close", () => plain.delete(res))
    const { only, at } = away.https()
    if (!only || req.url === "/v1/house") return false // an app finds its encrypted way with that, and it says nothing else
    const to = req.url?.startsWith("/") ? req.url : "/", page = !/^\/v1(\/|$)/.test(to), why = words.inTheirs(req.headers["accept-language"], "This Fenir opens only over HTTPS. Use its address that starts with https://, or Fenir's app.")
    if (page && at) res.writeHead(307, { location: at + to, "cache-control": "no-store" }).end()
    else res.writeHead(403, { "content-type": page ? "text/plain; charset=utf-8" : "application/json", "cache-control": "no-store" }).end(page ? why : JSON.stringify({ error: why }))
    return true
  }
  const heard: http.RequestListener = async (req, res) => {
    if (without(req, res)) return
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
  web.on("listening", () => { void away.start(); tailscale.start(); void notices.start(); void schedules.start(); void tasks.resume((a) => answers.goOn(a)); void events.resume(); void reader.start(); void kept.start(); void work.start(); trips.resume() })
  web.on("close", () => { void tailscale.close(); void away.close(); far.close(); views.close(); trips.close(); work.close(); runnerAsks.close(); appAsks.close(); schedules.close(); wakes.close(); clearTimeout(soon); notices.close(); lookUps.close(); events.close(); tasks.close(); kept.close(); void hearing.close(); answers.close(); reader.close(); updates.close(); accounts.close(); models.close(); plans.chatgpt.close(); plans.grok.close(); claude.close(); void memory.close(); void long.close(); void meaning.close(); chats.close() })
  return web
}
