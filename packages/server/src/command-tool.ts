// The tool with which a bot runs commands on Fenir's own computer. How far it may go is
// the person's setting for the bot, looked up each time that it runs one: in a box of its
// own, with a yes for each, or with all that the owner can. What asks and what a yes is for
// is in approvals.ts, and what nobody may do in limits.ts.
// A command is saved, with the call that it came from, before it is sent. So after a restart
// it is known whether one was started, and none is ever started twice.
import { randomUUID } from "node:crypto"
import { hasPublicName, isPublic } from "@fenir/home"
import { notKept, type Bot, type Command, type Did, type MachineAt, type Outcome, type Output } from "@fenir/protocol"
import type { Tool } from "./answers.ts"
import { askPerson, closing, type Approvals, type Later, type Question, type Said } from "./approvals.ts"
import { addDid, type Chats } from "./chats.ts"
import { Refused, type Commands, type View } from "./commands.ts"
import { useOf, whoseRights, worksFor } from "./handing.ts"
import { span } from "./days.ts"
import type { Jobs } from "./jobs.ts"
import type { Kept } from "./kept/store.ts"
import { timeOf } from "./limits.ts"
import { codeOf, plain, type Long } from "./long/store.ts"
import type { Pairing } from "./pairing.ts"
import type { Printed, SoFars } from "./so-far.ts"
import { transaction, type Access, type Db, type Server } from "./storage.ts"
import type { Tasks } from "./tasks.ts"
import type { Work } from "./code/work.ts"
import { carriesIn } from "./web/carries.ts"
import type { Trips } from "./code/trips.ts"
import { onComputer, type Computers } from "./computers.ts"
import type { Machines } from "./machines.ts"
import { came } from "./loops.ts"
import { mayUseWeb, writingIn } from "./web/pages.ts"
import { commandOf, cutSays, withCode } from "./waited.ts"

export type Level = Bot["commands"]
/** What is sent once it may run. `machine`: another one of the owner's that it runs on, over SSH. `computer`: one that the person paired. `start`: the state of the task's files that goes there with it. `id`: the command's own from the beginning, so that it is never started twice. `asked`: those of its sites that the person is asked about. */
type Order = { id: string; level: Level; command: string; hosts: string[]; web?: true; asked?: string[]; /** After that it is stopped, if anyone wants that. */ minutes?: number; machine?: { id: string; name: string }; computer?: { id: string; name: string }; start?: string }
/** A command that nobody knows the end of, and what it would be once more. */
type Doubt = { of: string; again: Order }

/** `longestTimer`: what a timer can hold, 24 days. */
const minute = 60_000, longestCommand = 10_000, longestTimer = 2 ** 31 - 1
/** How long a bot waits for one before it hears that it still runs, at first and when it looks again. The command goes on. */
const atFirst = 1, again = 10
/** A long output comes a little after the result. */
const comingMs = 20_000
/** Tokens of an output that a model gets, by our estimate, are a quarter of this. */
const mostShown = 8000

/** Why nobody knows how a command ended. */
const lostBy: Record<Extract<Outcome, { kind: "unknown" }>["why"], string> = {
  "holder-lost": "what watched over it stopped",
  "record-lost": "the computer lost its record of it",
  "stop-unconfirmed": "it was to be stopped, and nobody saw it end",
  shutdown: "the computer was turned off meanwhile",
  "computer-removed": "the computer was removed from Fenir",
  "machine-lost": "the connection to that machine was lost, or it started anew meanwhile",
}

type Own = Pick<Pairing, "handed">
const isOwner = (server: Server, a: Access) => server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner"
/** Whether commands without a box have the same account here as the server, and so could read everyone's data. Its computer refuses them then (runner/src/holder.ts). */
const oneAccount = (own: Own) => !own.handed("local")
const onlyBoxed = "On this computer Fenir and its commands have the same account, so they have to stay in a box. Installed with its own account, it can do more."
/** How far a bot's commands go now, of what is saved for it. Nobody but the owner gets more than a box, whatever that is. */
export const levelFor = (server: Server, own: Own, a: Access, saved: Level): Level => saved === "off" || (isOwner(server, a) && !oneAccount(own)) ? saved : "contained"
/** What a bot's command reaches from its box. `mayWeb`: its person lets it use the web. Then that is every site outside the home, and only what is in there has to be named and allowed. Otherwise each site is, and so it is for one that `carries` something private after the bot read what a stranger wrote. */
export function reachOf(mayWeb: boolean, level: Level, sites: unknown[], carries = false): { hosts: string[]; web?: true } {
  if (level !== "contained") return { hosts: [] }
  const hosts = [...new Set(sites.map(siteOf))].sort()
  return !carries && mayWeb ? { hosts: hosts.filter((h) => !hasPublicName(h) && !isPublic(h)), web: true } : { hosts }
}
const heldBack = (hosts: string[]) => `It reached ${hosts.length ? `only ${hosts.join(", ")}` : "no site"}, because it has something from your memories or the person's files in it, and you read something here that others wrote, which may want that. If it has to go to a site, name that in "sites", and the person is asked.`
export const whyBoxed = (own: Own): string | undefined => (oneAccount(own) ? onlyBoxed : undefined)
/** What a person can allow their bots here. `why`: why it isn't more, for the owner. */
export function mayRun(server: Server, commands: Pick<Commands, "platform">, own: Own, a: Access): { levels: Level[]; why?: string } {
  if (commands.platform(a) === undefined) return { levels: [] }
  if (!isOwner(server, a)) return { levels: ["off", "contained"] }
  return oneAccount(own) ? { levels: ["off", "contained"], why: onlyBoxed } : { levels: ["off", "contained", "ask", "trusted"] }
}
/** Throws if the person can't allow their bots this. */
export function mayChoose(server: Server, own: Own, a: Access, level: Level): void {
  if (level !== "ask" && level !== "trusted") return
  if (!isOwner(server, a)) throw new Refused("Only the bots of Fenir's owner can run commands outside a box.")
  if (oneAccount(own)) throw new Refused(onlyBoxed)
}

/** A site's name from what a model wrote, which can be an address. */
export function siteOf(x: unknown): string {
  const name = typeof x === "string" ? URL.parse(x.includes("://") ? x : `https://${x}`)?.hostname.toLowerCase() : undefined
  if (!name || !/^[a-z0-9.-]+$/.test(name)) throw new Refused(`"sites" are names such as registry.npmjs.org, one for each site.`)
  return name
}

/** What a yes to a command is for beside its text: the computer it runs on and what it reaches. So no command that only reads like another question counts as that. */
export const targetOf = ({ hosts, web, runner }: { hosts: string[]; web?: true; runner?: string | undefined }): string | undefined => (hosts.length || web || runner !== undefined ? JSON.stringify({ ...(runner === undefined ? {} : { runner }), hosts: [...hosts].sort(), web: web === true }) : undefined)

/** What its person allows the bots whose rights count in a chat now, see `whoseRights`. `doer`: in work that this chat's bot hands to that one. This is the one place that says so. */
export const levelsIn = (server: Server, chats: Chats, own: Own) => (a: Access, chat: string, doer?: string): Level[] => whoseRights(chats.open(a), chat, "commands", doer).map((bot) => levelFor(server, own, a, chats.bot(a, bot).commands))
/** What all of them may. */
export const narrowest = (all: Level[]): Level => (["off", "contained", "ask", "trusted"] as const).find((l) => all.includes(l)) ?? "off"

/** `work`: the repository that a task works in, whose copy has to be there first. */
export function commandTool(server: Server, chats: Chats, commands: Commands, levels: (a: Access, chat: string) => Level[], approvals: Approvals, tasks: Tasks, long: () => Pick<Long, "shortened" | "rest">, work: () => Pick<Work, "of" | "ready" | "sites" | "save">, machines: Pick<Machines, "names" | "namesBoxed" | "named" | "has">, computers: Pick<Computers, "list" | "find" | "still">, trips: Pick<Trips, "start">, soFar: SoFars, o: { now?: () => number; atFirstMs?: number; files?: { fetch: Jobs["fetch"]; got: Kept["got"]; take: Jobs["take"]; forFolder: Kept["forFolder"] } } = {}): Tool {
  const levelOf = (a: Access, chat: string) => narrowest(levels(a, chat)), now = o.now ?? Date.now
  /** Whether each command needs a yes. Also in the box, if that is what one of two bots may use and the other one has to ask. */
  const mustAsk = (a: Access, chat: string): boolean => levels(a, chat).includes("ask")
  /** Fenir's own computer can be one of them. A command there isn't in the box, so a bot that stays in it has no use of that one. */
  function farOf(a: Access, m: { name: string; id: string }, level: Level): MachineAt {
    const { at, here } = machines.named(a, m.name, m.id)
    if (here && level !== "ask" && level !== "trusted") throw new Refused(`${at.name} is the computer that Fenir runs on, and this bot's commands stay in a box there. SSH is no way around that. The person can change it in the bot's profile, if Fenir was installed with its own account.`)
    return at
  }
  /** Where a yes to a site counts, beside its name: what someone else than the owner opens around a computer of theirs is open from that one alone. */
  const fromOf = (a: Access, computer: { id: string } | undefined) => (computer && !isOwner(server, a) ? targetOf({ hosts: [], runner: computer.id }) : undefined)
  const sent = (a: Access, chat: string, x: Order): Omit<Command, "id" | "space"> => ({
    job: chat, command: x.command, shell: (x.computer ? computers.still(a, x.computer.id, x.computer.name).platform : commands.platform(a)) === "win32" ? "powershell" : "bash",
    level: x.level === "contained" ? "contained" : "trusted", hosts: x.hosts, ...(x.web ? { web: true as const } : {}), ...timeOf(server, a.person, x.minutes, !x.computer),
    // There is no box there, and nobody but the owner's bots gets this far (limits.ts).
    ...(x.machine ? { shell: "bash", level: "trusted", hosts: [], machine: farOf(a, x.machine, x.level) } : {}),
  })
  /** Saves it, and shows it. Throws if the person changed their mind about the bot since it was asked for. `seen`: they said yes to the command itself, not only to its sites. */
  function start(a: Access, chat: string, message: string, part: number, x: Order, seen: boolean): void {
    if (x.level === "off" || levelOf(a, chat) !== x.level || (!seen && mustAsk(a, chat))) throw new Refused("What this bot may do with commands was changed meanwhile, so this didn't run.")
    const db = chats.open(a), own = x.hosts.length ? work().sites(a, chat) : [], back = x.hosts.filter((h) => !own.includes(h) && !x.asked?.includes(h) && !approvals.allowed(a, chat, "site", h, fromOf(a, x.computer)))
    if (back.length) throw new Refused(`The person took back that it may reach ${back.join(", ")}, so this didn't run.`)
    if (x.web && !mayUseWeb(db, chat)) throw new Refused("The person turned the web off for this bot meanwhile, so this didn't run.")
    const save = () => {
      useOf(db, chat, "commands")
      commands.queue(a, x.computer?.id, sent(a, chat, x), chat, { id: x.id, message, part }, x.start)
      db.prepare("UPDATE commands SET goes = 1 WHERE id = ? AND EXISTS (SELECT 1 FROM approvals WHERE message = ? AND part = ? AND goes = 1)").run(x.id, message, part)
      addDid(db, message, { kind: "command", id: x.id })
    }
    if (db.isTransaction) save(); else transaction(db, save)
    if (x.start !== undefined) setImmediate(() => trips.start(a, x.id)) // once it is saved
  }

  chats.showsDid("command", (a, id): Did | undefined => {
    const row = chats.open(a).prepare("SELECT command FROM commands WHERE id = ?").get(id)
    if (!row) return undefined
    const c = JSON.parse(row.command as string) as Command & { command: string | null }, v = commands.view(a, id), end = v.outcome
    return {
      kind: "command", id, text: c.command, ...(c.machine || v.on !== undefined ? { machine: c.machine?.name ?? v.on! } : {}), boxed: c.level === "contained", sites: c.hosts, ...(c.web ? { web: true as const } : {}), state: end?.kind ?? (v.state === "running" ? "running" : "waiting"), ...(v.state === "running" && v.began !== undefined ? { began: v.began } : {}),
      code: end?.kind === "ended" ? end.exitCode : null, output: v.output ?? null, ...(v.whole === "lost" || v.whole === "saved" ? { rest: v.whole } : {}), ...(v.stopping ? { stopping: true as const } : {}),
      why: end?.kind === "refused" ? end.why : end?.kind === "stopped" && end.by === "timeout" ? `It ran longer than the ${Math.round(c.timeoutMs! / minute)} minutes it had.` : end?.kind === "stopped" && end.by === "disk" ? "There was no room left for its files. Its output says how to make some." : end?.kind === "unknown" ? `Nobody knows how it ended, because ${lostBy[end.why]}.` : v.waiting ?? null,
    }
  })

  /** The call that is running: the first one of the answer without a result. */
  const partIn = (db: Db, message: string): number => Number(db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(message)!.nr)
  const give = (db: Db, message: string, part: number, text: string, failed: boolean) => db.prepare("UPDATE parts SET result = ?, failed = ? WHERE message = ? AND nr = ? AND result IS NULL").run(text, Number(failed), message, part)

  // The server stopped in the middle of a call. What was started is saved, so nobody has to guess.
  chats.onOpen((db) => transaction(db, () => {
    for (const p of db.prepare("SELECT message, nr, input, started FROM parts WHERE name = 'run' AND call IS NOT NULL AND result IS NULL").all() as { message: string; nr: number; input: string; started: number | null }[]) {
      if (db.prepare("SELECT 1 FROM approvals WHERE message = ? AND part = ? AND answer IS NULL AND later IS NOT NULL").get(p.message, p.nr)) continue
      // Of several at once, those after the one that it was at did nothing, and a stop among them stopped nothing.
      if (p.started === null) { give(db, p.message, p.nr, "Fenir was restarted before this ran, so it did nothing. Call it again if you still need it.", true); continue }
      const c = commandOf(db, p.message, p.nr, p.input)
      give(db, p.message, p.nr, c ? cutSays(c, codeOf(c.id)) : "Fenir was restarted, and this call started nothing.", !c)
      if (!c) continue
      db.prepare("UPDATE parts SET cut = 1 WHERE message = ? AND nr = ?").run(p.message, p.nr)
      // It didn't lead nowhere, and isn't in doubt. Otherwise a few restarts would keep the bot from waiting on.
      db.prepare("UPDATE step_counts SET came = ?2, failed = 0 WHERE message = ?1 AND came IS NULL AND nr = (SELECT max(nr) FROM step_counts WHERE message = ?1)").run({ 1: p.message, 2: came.waits })
    }
  }))

  const yes = (said: Said) => said === "once" || said === "chat" || said === "always"
  const no: Record<"declined" | "withdrawn", string> = {
    declined: "The person said no, so nothing ran. Don't try the same in another way.",
    withdrawn: "The person wrote something instead of a yes, stopped this, or changed what you may do, so nothing ran.",
  }
  const toDoubt = (said: Said) => said === "happened" ? "Nobody could tell how it ended. The person says that it did what it was to do. Don't run it again."
    : said === "again" ? "Nobody knows how it ended. The person wanted it run again, but that didn't start."
    : said === "withdrawn" ? "Nobody knows how it ended, and the person hasn't said. Don't run it again before they did." : "Nobody knows how it ended, and the person wants to leave it at that. Don't run it again."

  // They answered after a restart, so no tool waits for it any more. Exactly what they saw runs, and the bot goes on.
  const afterRestart = (a: Access, db: Db, r: { chat: string; message: string; of: string; later: string | null }, said: Said, x: Order, otherwise: string): (() => void) => {
    const { part } = JSON.parse(r.later!) as Later
    let text = otherwise, failed = true
    if (yes(said) || said === "again") try {
      start(a, r.chat, r.message, part, x, r.of !== "site")
      text = `The person allowed it, and it runs now. To see how it went, call this with the code ${codeOf(x.id)}.`
      failed = false
    } catch (e) { if (!(e instanceof Refused)) throw e; text = e.message }
    give(db, r.message, part, text, failed)
    if (!failed) db.prepare("UPDATE messages SET starts = 0 WHERE id = ?").run(r.message) // that got it further
    const task = tasks.is(db, r.chat)
    if (said !== "withdrawn" || task) tasks.goesOn(db, r.chat, r.message)
    return () => { if (said !== "withdrawn") tasks.next(a) }
  }
  for (const kind of ["command", "site", "machine"] as const) approvals.late(kind, (a, db, r, said) => afterRestart(a, db, r, said, (JSON.parse(r.later!) as Later).what as Order, no[said === "withdrawn" ? said : "declined"]))
  approvals.late("doubt", (a, db, r, said) => afterRestart(a, db, r, said, ((JSON.parse(r.later!) as Later).what as Doubt).again, toDoubt(said)))
  tasks.onStop((a, chat) => { approvals.withdraw(a, chat); for (const id of commands.open(a, chat)) commands.requestStop(a, id) })

  const asks = askPerson(approvals, tasks)
  /** `id`: the command that `then` starts, if it does. */
  async function ask(a: Access, chat: string, message: string, q: Question, signal: AbortSignal, id: string, then: (said: Said) => void): Promise<Said> {
    try { return await asks(a, chat, message, q, signal, then) } catch (e) { // it runs while this waits for its place
      if (signal.aborted && signal.reason !== closing && commands.open(a, chat).includes(id)) commands.requestStop(a, id) // the person stopped this
      throw e
    }
  }

  /** What a model gets of what one has printed that still runs, from a place on. */
  function soFarSays(x: Printed, after: number): string {
    if (x === "forgotten") return " What it printed isn't shown, because the person had something forgotten since it began."
    if (!x) return " What it printed so far can't be read right now."
    if (x.bytes <= after) return after ? " It has printed nothing since." : " It has printed nothing yet."
    const num = (n: number) => n.toLocaleString("en-US")
    return ` It has printed ${num(x.bytes)} bytes so far. To get only what comes next, add \`after\`: ${x.bytes}.\n<outside>\n${plain(x.head)}${x.left ? `\n[… ${num(x.left.bytes)} bytes are left out. To read on there, use \`after\`: ${x.left.from} …]\n${plain(x.tail!)}` : ""}\n</outside>`
  }
  /** Of what one printed that ended, only what came after a place, if that is here. */
  function restOf({ head, tail, bytes }: Output, whole: View["whole"], after: number): string | undefined {
    const here = Buffer.from(whole === "shown" ? head + tail : tail)
    let at = here.length - (bytes - after)
    if (at < 0) return undefined
    at = Math.max(0, at - 2 * (tail.match(/\ufffd/g)?.length ?? 0)) // a byte that is no letter became three. Rather a little twice than some of it never
    while (((here[at] ?? 0) & 0xc0) === 0x80) at++ // not from the middle of a character
    return here.subarray(at).toString("utf8")
  }

  /** What a model gets of a command that ended, or still runs. `after`: it knows so many bytes of its output. `printed`: what is said of it while it runs. */
  async function told(a: Access, chat: string, id: string, v: View, after: number, printed: string, wait: (enough: (v: View) => boolean, ms: number) => Promise<View>, news?: AbortSignal): Promise<{ text: string; failed?: true }> {
    const code = codeOf(id), end = v.outcome, c = JSON.parse(chats.open(a).prepare("SELECT command FROM commands WHERE id = ?").get(id)!.command as string) as Command, boxed = c.level === "contained"
    if (!end) return { text: `${v.waiting ? `It hasn't ended. ${v.waiting}` : v.state === "running" ? `It still runs${v.began !== undefined && now() - v.began >= minute ? `, for ${span(now() - v.began)} so far` : ""}.` : "It is about to start."} Its code is ${code}. Call this with the code to wait for it, or to stop it. ${news?.reason === "asked" ? "Another task asks you something. Answer that first. The command goes on." : news?.aborted ? "Something new was said to you meanwhile. End your answer now, so that you can read it. The command goes on." : v.waiting ? "Don't run it again meanwhile. This one goes on or begins by itself once that is over, and you can do something else until then." : "Until then you can do something else."}${printed}` }
    if (v.trip && v.trip.state !== "done") return { text: `It is over, and what it changed in files is on its way back from ${v.on}${v.connection === "connected" ? "" : ", which is asleep or away"}. ${v.waiting ? `${v.waiting} ` : ""}Call this with the code ${code} to wait for that. To go on without it, stop it with the code.` }
    if (end.kind === "refused") return { text: `It didn't run. ${end.why}`, failed: true }
    const how = (v.trip?.note ? `${v.trip.note}\n` : "") + (boxed && !c.web && c.command && mayUseWeb(chats.open(a), chat) && carriesIn(chats.open(a), chat, c.command) ? `${heldBack(c.hosts)}\n` : "") + (end.kind === "ended" ? `exit ${end.exitCode}` : end.kind === "stopped" ? (end.by === "timeout" ? "Stopped, because its time was over. What it had done stays." : end.by === "disk" ? "Stopped, because there was no room left for its files. What it had done stays." : "Stopped. What it had done stays.")
      : `Nobody knows how it ended, because ${lostBy[end.why]}.${!boxed ? "" : c.web || c.hosts.length ? ` On ${v.on ?? "this computer"} it could change nothing but the folder of this chat. But it may have sent something to a site, so look there and in the folder before you run anything again.` : " It could change nothing but the folder of this chat, so look there before you run anything again."}`)
    if (v.whole === "coming") v = await wait((x) => x.whole !== "coming", comingMs)
    // What came after a place that isn't in the end of it, which came with the result.
    const on = after && v.whole === "saved" && v.output && after < v.output.bytes && restOf(v.output, v.whole, after) === undefined ? await long().rest(a, chat, id, after, v.output.bytes, mostShown) : undefined
    const all = v.whole === "saved" && !on ? await long().shortened(a, chat, id, mostShown) : undefined
    v = commands.view(a, id) // some of it can have been forgotten meanwhile
    if (!v.output && v.whole === "lost") return { text: `${how}\n(What it printed is NOT KEPT, because the person had something forgotten meanwhile. Nobody can read it.)` }
    if (!v.output?.bytes) return { text: end.kind === "unknown" ? how : `${how}\n(it printed nothing)` }
    const { head, tail, bytes } = v.output, inside = (text: string) => `${how}\n<outside>\n${plain(text)}\n</outside>`
    const since = after ? restOf(v.output, v.whole, after) : undefined
    if (since !== undefined) return { text: since ? `${inside(since)}${v.whole === "saved" ? `\n(This is only what it printed since. The code for all of it is ${code}.)` : ""}` : `${how}\n(it printed nothing since)` }
    if (on) return { text: `${inside(on.text)}\n(This is what it printed since.${on.exact ? "" : " It can begin with some that you know."}${on.gap ? ` ${notKept(on.gap)}` : ""}${on.next === undefined ? "" : ` There is more. To read on, use \`read\` with the code ${code} and piece: ${on.next}.`})` }
    if (v.whole === "shown") return { text: inside(head + tail) }
    if (all !== undefined) return { text: inside(all) }
    const rest = `${(bytes - Buffer.byteLength(head + tail)).toLocaleString("en-US")} bytes`
    return { text: inside(`${head}\n[… ${rest} ${v.whole === "coming" ? `aren't here yet. Read them later with the code ${code}` : "NOT KEPT. Nobody can read them"} …]\n${tail}`) }
  }

  /** Puts these files of the chat's folder below the answer, and says of each what became of it. `from`: the computer that ran the command they are given with. */
  async function giveFiles(a: Access, chat: string, files: string[], signal: AbortSignal, from?: string): Promise<{ text: string; failed?: true }> {
    const all: string[] = []
    let failed = 0
    for (const file of files) try {
      all.push(await o.files!.got(a, chat, { name: file.split(/[/\\]/).at(-1)!, from: "folder", bring: (put, size) => o.files!.fetch(a, chat, file, { size, put, signal, from }) }, signal))
    } catch (e) {
      if (signal.aborted) throw signal.reason
      if (!(e instanceof Refused)) throw e
      failed++
      all.push(`Not given: ${JSON.stringify(file.slice(0, 200))}. ${e.message}`)
    }
    return { text: all.join("\n"), ...(failed === files.length ? { failed: true } : {}) }
  }

  const what = "Runs a command on Fenir's own computer and gives what it prints. This chat has a folder there, where it starts and where files stay."
  const shellOf = (a: Access) => commands.platform(a) === "win32" ? "powershell" : "bash"
  /** Without an ID it is gone, and nothing can run there again, whatever has its name now. */
  const nowOf = (a: Access, { id, name }: MachineAt) => ({ id: machines.has(a, id) ? id! : "", name })
  /** Only where there are any, since each request carries it. */
  const withMachines = (a: Access, chat: string) => {
    const far = levelOf(a, chat) === "contained" ? machines.namesBoxed(a) : machines.names(a), own = computers.list(a), names = [...far, ...own.map((x) => x.name)]
    if (!names.length) return {}
    const systems = own.map((x) => `${x.name} (${x.platform === "win32" ? "Windows, PowerShell" : x.platform === "darwin" ? "macOS" : "Linux"})`).join(", ")
    const description = ["To run it on this other computer of the person's instead.",
      own.length ? `On ${systems} it has the same limits as here. ${isOwner(server, a) || levelOf(a, chat) !== "contained" ? "" : "But there it can also reach a device in that computer's network, such as nas, if you name it in \"sites\" and the person says yes. "}${work().of(a, chat) ? "Your copy of the repository goes there as it is now, and what it changes comes back, without what Git ignores. Files that the person listed, such as .env, go there once, for the first command." : "This chat has another folder there."}` : "",
      far.length ? `${own.length ? `On ${far.join(", ")} it` : "It"} runs over SSH, starts in the home folder there, and can do all that the account there can.` : ""].filter(Boolean).join(" ")
    return { input: { ...input, properties: { ...input.properties, machine: { type: "string", enum: names, description } } } }
  }
  const input = {
    type: "object",
    properties: {
      command: { type: "string", description: "Nobody can type into it" },
      sites: { type: "array", items: { type: "string" }, description: "Names of the sites it has to reach, where it can't reach them anyway" },
      minutes: { type: "integer", description: `After how many to stop it, if ever. With a code: how long to wait, ${again} if you don't say, 0 to only look` },
      soon: { type: "boolean", description: "Comes back once it printed something, such as a link or a code that the person needs. It goes on" },
      after: { type: "integer", description: "Only what it printed after so many bytes" },
      code: { type: "string", description: "In place of a command: one that you started. Waits until it ends" },
      stop: { type: "boolean", description: "With a code: stops it" },
      take: { type: "array", items: { type: "string" }, description: "Codes or names of the person's files to put into that folder first" },
      give: { type: "array", items: { type: "string" }, description: "Files from there that the person gets to see, play or save. Also without a command" },
    },
  }
  return {
    name: "run", outside: true, work: true, reads: false, watches: () => true, // a build, a test and a site all change what the same command gives. And one that nobody knows the end of is asked about below
    description: what,
    as: (a, chat) => ({ ...withMachines(a, chat), description: `${work().of(a, chat) ? "Runs a command in your copy of the repository and gives what it prints." : what} It runs in ${shellOf(a) === "bash" ? "bash" : "PowerShell"}. ${levelOf(a, chat) === "contained" ? `It can change nothing but that folder, and reaches ${mayUseWeb(chats.open(a), chat) ? "any public site" : `only the sites that you name${work().of(a, chat) ? " and those of the repository, such as package registries" : ""}`}.` : "It can do all that the person's own account there can, so be careful."}` }),
    input,
    there: (a, chat) => commands.platform(a) !== undefined && levelOf(a, chat) !== "off",
    async run(a, chat, input, signal, news) {
      const db = chats.open(a), message = writingIn(db, chat), part = partIn(db, message), minutes = input.minutes ?? undefined
      if (minutes !== undefined && (!Number.isSafeInteger(minutes) || (minutes as number) < (input.code ? 0 : 1) || !Number.isSafeInteger((minutes as number) * minute))) throw new Refused('"minutes" is a whole number from 1.')
      const files = (input.give ?? []) as unknown[]
      if (!Array.isArray(files) || files.some((f) => typeof f !== "string" || !f.trim() || f.length > 1000)) throw new Refused("`give` is a list of file names.")
      const theirs = (input.take ?? []) as unknown[]
      if (!Array.isArray(theirs) || theirs.some((f) => typeof f !== "string" || !f.trim())) throw new Refused("`take` is a list of codes or names of files.")
      if (theirs.length && !input.command) throw new Refused("`take` goes with a command.")
      if (files.length && !input.command && !input.code) return await giveFiles(a, chat, files as string[], signal)
      const after = input.after ?? undefined, soon = input.soon === true
      if (after !== undefined && (!Number.isSafeInteger(after) || (after as number) < 0 || !input.code)) throw new Refused('"after" is a number of bytes that you were told, and goes with a code.')
      let id: string, known = Number(after ?? 0), note = "", longest = o.atFirstMs ?? atFirst * minute
      if (typeof input.code === "string" && input.code) {
        if (input.command) throw new Refused("Give a command or a code, not both.")
        const all = withCode(db, chat, input.code)
        if (all.length !== 1) throw new Refused("No command of this chat has this code.")
        id = all[0]!
        longest = Math.min(Number(minutes ?? again) * minute, longestTimer)
        if (input.stop === true) commands.requestStop(a, id)
      } else {
        const command = input.command
        if (typeof command !== "string" || !command.trim() || command.length > longestCommand || command.includes("\0")) throw new Refused(`"command" is what to run, in at most ${longestCommand} characters. Put a longer script in a file first.`)
        if (input.sites !== undefined && input.sites !== null && !Array.isArray(input.sites)) throw new Refused('"sites" is a list of names.')
        // Left out is Fenir's own computer. Anything else that names none is a mistake, and isn't run here instead.
        if (input.machine !== undefined && input.machine !== null && (typeof input.machine !== "string" || !input.machine.trim())) throw new Refused('"machine" is the name of one of the person\'s machines. Leave it out to run this on Fenir\'s own computer.')
        const level = levelOf(a, chat), bot = chats.bot(a, chats.get(a, chat).bot), computer = typeof input.machine === "string" ? computers.find(a, input.machine) : undefined, there = typeof input.machine === "string" && !computer ? machines.named(a, input.machine) : undefined, boxed = level === "contained" && !there, own = boxed ? work().sites(a, chat) : []
        if ((there || computer) && theirs.length) throw new Refused("`take` puts files only into this chat's folder on Fenir's own computer. Take them there with a command of its own first.")
        const to = reachOf(mayUseWeb(db, chat), there ? "trusted" : level, [...(input.sites ?? []) as unknown[], ...own], boxed && carriesIn(db, chat, command, theirs.length > 0)), wants = to.hosts
        const x: Order = { id: randomUUID(), level, command, ...to, ...(minutes === undefined ? {} : { minutes: minutes as number }), ...(there ? { machine: { id: there.id, name: there.at.name } } : {}), ...(computer ? { computer: { id: computer.id, name: computer.name } } : {}) }, never = commands.refuses(a, sent(a, chat, x), computer ? "remote" : "household")
        if (level === "off") throw new Refused("This bot may not run commands.")
        if (never) throw new Refused(never)
        if (!there && work().of(a, chat)) {
          note = await work().ready(a, chat, signal)
          if (computer) x.start = (await work().save(a, chat, signal))!
        }
        const took: string[] = []
        if (theirs.length && boxed && carriesIn(db, chat, "", true) && db.prepare("SELECT 1 FROM commands WHERE state <> 'settled' AND command ->> 'job' = ? AND command ->> 'web' = 1").get(chat)) throw new Refused("A command of this chat still runs that reaches every site, and it could send these files along. Wait until it ends or stop it, and then ask again.")
        for (const f of theirs.map((what) => o.files!.forFolder(a, chat, what as string))) {
          const as = await o.files!.take(a, chat, f, signal)
          if (as === f.name) continue
          if (command.includes(f.name) && !command.includes(as)) throw new Refused(`Nothing ran. ${JSON.stringify(f.name)} is called ${JSON.stringify(as)} in the folder, and the command has the other name. Ask again with the right one.`)
          took.push(`${JSON.stringify(f.name)} is called ${JSON.stringify(as)} in the folder.`)
        }
        if (theirs.length && work().of(a, chat)) took.push("Git leaves out what was put there. Copy it if it has to be in the repository.")
        note = [note, ...took].filter(Boolean).join("\n")
        const later: Later = { part, what: x, command, ...(boxed ? { boxed } : {}) }, open = wants.filter((h) => !own.includes(h) && !approvals.allowed(a, chat, "site", h, fromOf(a, computer)))
        x.asked = open
        const may: Question["may"] = ["once", "chat", "always"], giver = worksFor(db, chat)?.giver, whose = giver ? `For ${chats.bot(a, giver).name}, ${bot.name}` : bot.name // "always" is for these two then
        const all = [...wants, ...(x.web ? ["any public site"] : [])].join(", "), target = targetOf({ ...to, runner: computer?.id })
        const q: Question | undefined = there ? (level === "trusted" ? undefined : { of: "machine", value: there.at.name, title: `${whose} wants to run a command on ${there.at.name}.`, may, later })
          : mustAsk(a, chat) && computer ? { of: "command", value: onComputer(command, computer.name, all), target, title: `${whose} wants to run a command on ${computer.name}${all ? ` that reaches ${all}` : ""}.`, may, later }
          : mustAsk(a, chat) ? { of: "command", value: all ? `${command}\n\nIt reaches ${all}.` : command, target, title: `${whose} wants to run a command on Fenir’s computer${all ? ` that reaches ${all}` : ""}.`, may, later }
          : open.length ? { of: "site", value: open.join(" "), target: fromOf(a, computer), title: `${whose} wants to run a command${computer ? ` on ${computer.name}` : ""} that reaches ${open.length === 1 ? open[0] : `${open.length} sites`}${x.web ? " and can reach any public site" : ""}.`, may, later } : undefined
        id = x.id
        const begin = (said: Said) => { if (yes(said)) { start(a, chat, message, part, x, q?.of === "command" || q?.of === "machine"); chats.saved(a.space) } }
        if (q) {
          const said = await ask(a, chat, message, q, signal, x.id, begin)
          if (!yes(said)) return { text: no[said === "withdrawn" ? said : "declined"], failed: true }
        } else begin("once")
      }

      for (;;) {
        const enough = (v: View) => v.state === "settled" && (!v.trip || v.trip.state === "done"), of = id
        const ends = news ? [signal, news] : [signal], printed = new AbortController(), over = new AbortController()
        if (soon) void soFar.more(a, of, known, AbortSignal.any([...ends, over.signal])).then((more) => { if (more) printed.abort() }, () => {})
        let v = await commands.wait(a, of, enough, longest, soon ? [...ends, printed.signal] : ends)
        over.abort()
        const stopped = () => {
          if (!signal.aborted) return
          if (signal.reason !== closing) commands.requestStop(a, of) // the person stopped this
          throw signal.reason
        }
        stopped()
        let says = ""
        if (v.state === "running" && !news?.aborted) { // who has something new to read does that first
          const x = await soFar.now(a, of, known, AbortSignal.any(ends))
          stopped()
          if (!news?.aborted) says = soFarSays(x, known)
          v = commands.view(a, of) // it can have ended just now
        }
        const { command: was, runner } = db.prepare("SELECT command, runner FROM commands WHERE id = ?").get(of) as { command: string; runner: string }, c = JSON.parse(was) as Omit<Command, "command"> & { command: string | null } // null once it was forgotten
        if (v.outcome?.kind !== "unknown" || c.level === "contained") {
          const said = await told(a, chat, of, v, known, says, (e, ms) => commands.wait(a, of, e, ms, ends), news)
          stopped()
          const all = note ? { ...said, text: `${note}\n\n${said.text}` } : said
          if (!files.length) return all
          if (c.machine) return { ...all, text: `${all.text}\n(No file was given. This ran on ${c.machine.name}, and \`give\` takes files only from this chat's folder on Fenir's own computer.)` }
          if (v.outcome?.kind === "ended" && v.outcome.exitCode === 0) return { ...all, text: `${all.text}\n${(await giveFiles(a, chat, files as string[], signal, runner)).text}` }
          return { ...all, text: `${all.text}\n(No file was given, since ${v.outcome ? "it didn't end well" : "it hasn't ended"}. Call this with \`give\` ${v.outcome ? "alone to give one all the same" : "again once it has"}.)` }
        }
        // It could have done anything. Only the person can look, or knows whether it does harm twice.
        const before = approvals.said(a, "doubt", of), newer = before === "again" ? db.prepare("SELECT id FROM commands WHERE message = ?1 AND part = ?2 AND rowid > (SELECT rowid FROM commands WHERE id = ?3) ORDER BY rowid LIMIT 1").get({ ...(db.prepare("SELECT message AS '1', part AS '2' FROM commands WHERE id = ?").get(of) as Record<string, string | number | null>), 3: of }) : undefined
        if (newer) { id = newer.id as string; known = 0; continue } // it was run again, and that is what counts
        if (before) return { text: toDoubt(before), failed: true }
        if (input.code && minutes === 0) return { text: `${(await told(a, chat, of, v, known, says, (e, ms) => commands.wait(a, of, e, ms, ends), news)).text}\nTo ask the person what to do about it, call this with the code and without \`minutes\`.` } // a look asks nobody
        if (c.command === null) return { text: "Nobody knows how it ended, and what it was is forgotten. So it can't be run again.", failed: true }
        const brought = v.trip?.note ? `\n${v.trip.note}` : "", on = v.on === undefined ? undefined : computers.list(a).find((x) => x.id === db.prepare("SELECT runner FROM commands WHERE id = ?").get(of)!.runner)
        const now = levelOf(a, chat), next: Order = { id: randomUUID(), level: now, command: c.command, hosts: c.hosts, ...(c.timeoutMs === undefined ? {} : { minutes: Math.ceil(c.timeoutMs / minute) }), ...(c.machine ? { machine: nowOf(a, c.machine) } : {}), ...(on ? { computer: { id: on.id, name: on.name }, ...(v.trip ? { start: (await work().save(a, chat, signal))! } : {}) } : {}) }
        const said = await ask(a, chat, message, { of: "doubt", value: of, title: `Nobody knows how this command${c.machine || v.on ? ` on ${c.machine?.name ?? v.on}` : ""} ended, because ${lostBy[v.outcome.why]}.`, may: (c.machine ? now !== "off" && next.machine?.id : (v.on === undefined || on) && (now === "ask" || now === "trusted")) ? ["happened", "again"] : ["happened"], later: { part, what: { of, again: next } satisfies Doubt, command: c.command } }, signal, next.id,
          (x) => { if (x === "again") { start(a, chat, message, part, next, true); chats.saved(a.space) } })
        if (said !== "again") return { text: toDoubt(said) + brought, failed: true }
        id = next.id
        known = 0
      }
    },
  }
}
