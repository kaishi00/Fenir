// Repositories, and the copy of one that each task in it works in. The records are here.
// Git runs on Fenir's own computer, as the account that runs this person's commands there
// (packages/runner/src/code.ts). A copy is made when a task first needs it, and again after
// it was cleared. Its number is saved before that is asked for, so the same one is never made twice.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import { hasPublicName } from "@fenir/home"
import { object, parseChanges, parseHanded, parsePatch, text, type Changes, type Did, type Handed, type Handing, type Repository } from "@fenir/protocol"
import { closing as shutting, type AskPerson } from "../approvals.ts"
import { titled } from "../between.ts"
import { begun as hasBegun } from "../together.ts"
import { addDid, touch, type Chats } from "../chats.ts"
import { reachOf, type Level } from "../command-tool.ts"
import { Refused, type Commands } from "../commands.ts"
import { OutcomeUnknown, reach, type RunnerAsks } from "../runner-asks.ts"
import { NotFound, transaction, type Access, type Db, type Server } from "../storage.ts"
import type { Given, Tasks } from "../tasks.ts"
import { untagged } from "../outside.ts"
import type { Said } from "../events/standing.ts"
import { mayUseWeb, writingIn } from "../web/pages.ts"
import { beforeEnd, beginsWith, begunWith, isTaken, news, reachable, toCompare, leftOut, type Begun, type Compared } from "./beside.ts"

/** Where the languages that people use most get their packages from. A repository begins with these, and its person can change them. */
export const usualSites = ["registry.npmjs.org", "registry.yarnpkg.com", "pypi.org", "files.pythonhosted.org", "crates.io", "index.crates.io", "static.crates.io", "proxy.golang.org", "sum.golang.org", "rubygems.org", "index.rubygems.org", "repo.maven.apache.org"]
const day = 24 * 3600_000, usualKeeps = 14

type Row = Omit<Repository, "sites" | "files"> & { sites: string; files: string }
/** `state`: "new" has to be made still, from what was `saved` or from the newest state. `setup`: the command that makes it ready, by its ID. `told`: 1 once the bot heard how that went, 2 if it only heard that the copy was made again. `now`: what came to where it belongs, and `ended` how. */
type Copy = { chat: string; repository: string | null; name: string; branch: string; nr: number; state: "new" | "there"; saved: number; setup: string | null; told: number; url: string | null; now: string | null; ended: Changes["end"]; /** See beside.ts. */ begun: string | null }

const nameOf = (x: string) => { const name = x.replace(/\s+/g, " ").trim(); if (!name || name.length > 60) throw new Refused("A repository's name has 1 to 60 characters."); return name }
function sitesOf(all: string[]): string[] {
  return [...new Set(all.map((x) => {
    const host = URL.parse(x.includes("://") ? x : `https://${x}`)?.hostname.toLowerCase()
    if (!host || !/^[a-z0-9.-]+$/.test(host)) throw new Refused(`"${x.slice(0, 100)}" isn't the name of a site.`)
    return host
  }))].sort()
}
function filesOf(all: string[]): string[] {
  return [...new Set(all.map((x) => x.trim()).filter(Boolean).map((x) => { if (x.length > 300 || /^[/\\~]|^\w:|(^|[/\\])\.\.([/\\]|$)|\0/.test(x)) throw new Refused("Files to copy are paths in the repository, such as .env."); return x }))]
}
const keepsOf = (x: number | null) => { if (x !== null && (!Number.isSafeInteger(x) || x < 1)) throw new Refused("Copies stay for a day at least, or for as long as their tasks."); return x }
const setupOf = (x: string) => { if (x.length > 2000 || x.includes("\0")) throw new Refused("The set-up command can have at most 2,000 characters."); return x.trim() }

/** That folder can't be a repository for tasks: Fenir keeps its own things there, and the files of chats and tasks. */
export class InStorage extends Refused { constructor() { super("That folder is in Fenir's own storage. Choose one outside of it.") } }

export function openWork(server: Server, chats: Chats, commands: Commands, runnerAsks: Pick<RunnerAsks, "ask" | "connected">, tasks: Tasks, o: { levelOf(a: Access, chat: string): Level; asks: AskPerson; /** Takes back whether a chat may begin from an older state, since nobody has to answer that any more. */ withdraw(a: Access, chat: string): void; newestAgainMs?: number | undefined; home(): string[]; changed(person: string): void; now?: (() => number) | undefined; clearEveryMs?: number | undefined }) {
  const now = o.now ?? Date.now, closing = new AbortController()
  const isOwner = (a: Access) => server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role === "owner"
  const shown = (r: Row): Repository => ({ ...r, sites: JSON.parse(r.sites), files: JSON.parse(r.files) })
  function repository(a: Access, id: string): Repository {
    const r = chats.open(a).prepare("SELECT * FROM repositories WHERE id = ?").get(id) as Row | undefined
    if (!r) throw new NotFound()
    return shown(r)
  }
  const list = (a: Access): Repository[] => (chats.open(a).prepare("SELECT * FROM repositories ORDER BY name COLLATE NOCASE, created").all() as Row[]).map(shown)
  const copyOf = (db: Db, chat: string) => db.prepare("SELECT * FROM copies WHERE chat = ?").get(chat) as Copy | undefined
  /** Throws if this task works in no repository. */
  function mine(a: Access, chat: string): { db: Db; c: Copy; r: Repository } {
    const db = chats.open(a), c = copyOf(db, chat)
    if (!c) throw new NotFound()
    if (c.repository === null) throw new Refused("The repository of this task was removed from Fenir.")
    return { db, c, r: repository(a, c.repository) }
  }

  async function ask(a: Access, what: object, how: { signal?: AbortSignal | undefined; most?: number; part?: (x: unknown) => Promise<void> } = {}): Promise<unknown> {
    const signal = how.signal ? AbortSignal.any([how.signal, closing.signal]) : closing.signal, runner = await reach(commands, runnerAsks, a, signal, now)
    return runnerAsks.ask(a, runner, "code", { ...what, home: o.home(), portion: commands.portion() }, { most: 1 << 20, ...how, signal })
  }
  const about = (r: Repository) => ({ repository: { id: r.id, base: r.base, files: r.files, ...(r.folder ? { folder: r.folder } : { address: r.address }) } })
  const tidying = new Map<string, Promise<unknown>>()
  /** Removes what is left on that computer of what was deleted. If it can't be told now, the next look does it. */
  function tidy(a: Access): void {
    const db = chats.open(a), all = list(a).map((r) => ({ id: r.id, chats: db.prepare("SELECT chat FROM copies WHERE repository = ?").all(r.id).map((c) => c.chat) }))
    // On their other computers too, those that are there now.
    const others = server.db.prepare("SELECT id FROM runners WHERE person = ? AND kind = 'remote' AND fingerprint IS NOT NULL").all(a.person).map((r) => r.id as string).filter((r) => runnerAsks.connected(r))
    const doing = (tidying.get(a.space) ?? Promise.resolve()).then(() => Promise.allSettled([ask(a, { do: "tidy", repositories: all }), ...others.map((r) => runnerAsks.ask(a, r, "code", { do: "tidy", repositories: all }, { signal: closing.signal }))])).catch(() => {})
    tidying.set(a.space, doing)
  }

  /** What there is at a folder or an address. Only the owner has folders here. */
  async function look(a: Access, at: { folder?: string | undefined; address?: string | undefined; base?: string | undefined }): Promise<Pick<Repository, "folder" | "address" | "base" | "remote" | "name">> {
    if (!at.folder === !at.address) throw new Refused("Give a folder on Fenir's computer or an address.")
    if (at.folder && !isOwner(a)) throw new Refused("Only Fenir's owner can add a folder of this computer. Use the repository's address.")
    const x = object(await ask(a, { do: "look", ...(at.folder ? { folder: at.folder } : { address: at.address }), ...(at.base ? { base: at.base } : {}) }), "repository")
    if (x.own === true) throw new InStorage()
    return { folder: x.folder === undefined ? null : text(x.folder, "folder"), address: x.address === undefined ? null : text(x.address, "address"), base: text(x.base, "base"), remote: x.remote === null ? null : text(x.remote, "remote"), name: text(x.name, "name").slice(0, 60) || "Repository" }
  }

  /** Makes the copy, if it isn't there, and runs what makes it ready. Gives what the bot has to hear of that. */
  const making = new Map<string, Promise<void>>(), turns = new Map<string, Promise<unknown>>()
  /** A copy is made, and taken away, one after the other. */
  function alone<T>(a: Access, chat: string, f: () => Promise<T>): Promise<T> {
    const at = `${a.space}/${chat}`, one = (turns.get(at) ?? Promise.resolve()).catch(() => {}).then(f), done = () => { if (turns.get(at) === one) turns.delete(at) }
    turns.set(at, one)
    one.then(done, done)
    return one
  }
  /** As long as a command of theirs may run, and no longer than the owner's. A runner takes at most 24 days. */
  const most = (a: Access) => { const { hours } = commands.portion(); return isOwner(a) || hours === null ? 7 * day : Math.min(7 * day, hours * 3600_000) }
  /** Why the newest state couldn't be had when this copy was made, until the bot heard it. By space and chat. */
  const olders = new Map<string, string>()
  /** Nothing was made, because the newest state can't be had. `at`: where that is. `last`: what the newest that is known here ends with. */
  class Older extends Refused {
    why: string
    last: string
    at: string
    constructor(why: string, last: string, at: string, base: string) { super(`The newest state of ${base} can't be had now, so nothing was begun: ${why}`); this.why = why; this.last = last; this.at = at }
  }
  /** A yes is for this copy, from this branch of this repository. */
  const copyFrom = (c: Copy, r: Repository) => `${c.nr} ${r.base} ${r.folder ?? r.address}`
  const mayBeOlder = (db: Db, c: Copy, r: Repository) => db.prepare("SELECT 1 FROM handing WHERE chat = ? AND what = 'older' AND now = ?").get(c.chat, copyFrom(c, r)) !== undefined
  /** `declined`: by space and chat, the answer in which the person said no, so that the same isn't asked again until it ends, in however many parts it is written. */
  const asking = new Map<string, Promise<unknown>>(), declined = new Map<string, string>()
  const makeOnce = (a: Access, chat: string): Promise<void> => { const at = `${a.space}/${chat}`, one = making.getOrInsertComputed(at, () => alone(a, chat, () => make(a, chat)).finally(() => making.delete(at))); one.catch(() => {}); return one }
  /** While the person is asked, it looks for the newest state again, later each time. Once that is there, nobody has to answer. */
  async function triesAgain(a: Access, chat: string, signal: AbortSignal): Promise<void> {
    for (let ms = o.newestAgainMs ?? 30_000; ; ms = Math.min(2 * ms, 15 * 60_000)) try {
      await pause(ms, undefined, { signal, ref: false })
      if (!chats.open(a).prepare("SELECT 1 FROM approvals x JOIN messages m ON m.id = x.message WHERE m.chat = ? AND x.of = 'older' AND x.answer IS NULL").get(chat)) return
      await makeOnce(a, chat)
      if (!signal.aborted) o.withdraw(a, chat)
      return
    } catch (e) { if (signal.aborted || e instanceof NotFound) return } // the question is still there
  }
  /** Makes it from the newest state. If that can't be had, the person hears of it and says whether an older one will do. Nobody decides that for them. */
  async function begin(a: Access, chat: string, signal: AbortSignal): Promise<void> {
    const at = `${a.space}/${chat}`, gone = Promise.withResolvers<never>(), stop = () => gone.reject(signal.reason)
    gone.promise.catch(() => {})
    signal.throwIfAborted()
    signal.addEventListener("abort", stop, { once: true })
    try {
      for (;;) try {
        // It goes on when the one who asked is gone: whoever asks next needs it too.
        return await Promise.race([makeOnce(a, chat), gone.promise])
      } catch (e) {
        if (!(e instanceof Older)) throw e
        // They said yes while it was being tried without that.
        const { db, c, r } = mine(a, chat)
        if (mayBeOlder(db, c, r)) continue
        // Several tools can need the copy at once, and the person is asked once.
        await asking.getOrInsertComputed(at, () => askOlder(a, chat, e, signal).finally(() => asking.delete(at)))
      }
    } finally { signal.removeEventListener("abort", stop) }
  }
  async function askOlder(a: Access, chat: string, e: Older, signal: AbortSignal): Promise<void> {
    const { db, c, r } = mine(a, chat), by = db.prepare("SELECT m.id, m.chat FROM messages m JOIN parts p ON p.message = m.id WHERE m.chat = ? AND m.id = ? AND p.call IS NOT NULL AND p.result IS NULL LIMIT 1").get(chat, writingIn(db, chat))
    if (!by) throw e
    const no = `The person doesn't want this to begin from older code, so nothing was begun. ${e.message}. Say so, and go on once they write that it can be had.`, at = `${a.space}/${chat}`
    const before = declined.get(at)
    if (before === by.id || before !== undefined && !db.prepare("SELECT 1 FROM messages m, messages d WHERE d.id = ? AND m.chat = d.chat AND m.id <> ? AND m.created >= d.created AND iif(m.sender = 'model', m.state IS NOT 'steered', m.card ->> 'kind' IS NOT 'part')").get(before, by.id as string)) throw new Refused(no)
    const message = by.id as string, part = Number(db.prepare("SELECT min(nr) AS nr FROM parts WHERE message = ? AND call IS NOT NULL AND result IS NULL").get(message)!.nr), what = { what: "older", now: copyFrom(c, r) }, over = new AbortController()
    void triesAgain(a, chat, AbortSignal.any([signal, closing.signal, over.signal]))
    const allow = (said: string) => { if (said === "once") db.prepare("INSERT OR IGNORE INTO handing (chat, what, now) VALUES (?, ?, ?)").run(chat, what.what, what.now) }
    const again = "Fenir tries again by itself, and goes on once it can be had."
    const said = await o.asks(a, chat, message, { of: "older", value: e.at, title: `The newest state of ${r.base} in ${r.name} can’t be had now. Begin from an older one?`, may: ["once"], later: { part, what, command: [e.why, again, ...(e.last ? [`The newest that is here ends with: ${e.last}`] : [])].join("\n\n") } }, signal, allow).finally(() => over.abort())
    if (said === "declined") declined.set(at, message)
    if (said === "withdrawn" && copyOf(db, chat)?.state === "there") return // the newest came meanwhile
    if (said !== "once") throw new Refused(said === "declined" ? no : "The person wrote something instead of a yes, or stopped this, so nothing was begun. Read what they said.")
  }
  async function make(a: Access, chat: string): Promise<void> {
    let { db, c, r } = mine(a, chat)
    if (c.state === "there") {
      // All of it came to where it belongs, so what comes next begins from the newest state. What was done here since then isn't lost.
      if (c.ended === null || commands.open(a, chat).length) return
      const same = (object(await ask(a, { do: "save", ...about(r), chat }), "saved").now) === c.now
      db.prepare(same ? "UPDATE copies SET state = 'new', saved = 0, nr = nr + 1 WHERE chat = ?" : "UPDATE copies SET ended = NULL, now = NULL WHERE chat = ?").run(chat)
      if (!same) return
      c = copyOf(db, chat)!
    }
    if (commands.open(a, chat).length) throw new Refused("A command still runs in the copy from before. Wait for it, or stop it first.")
    // What came in has all that it began with, so it begins with the newest state alone then.
    const made = object(await ask(a, { do: "make", ...about(r), chat, nr: c.nr, branch: c.branch, begin: c.saved ? "saved" : "new", ...(mayBeOlder(db, c, r) ? { older: true } : {}), ...(c.saved || c.nr === 1 ? { from: beginsWith(db, chat) } : {}) }), "copy")
    if (made.head === undefined) throw new Older(text(made.older, "older"), text(made.last, "last"), text(made.at, "at"), r.base)
    const from = made.from === undefined ? null : JSON.stringify(made.from as Begun)
    if (made.older === undefined) olders.delete(`${a.space}/${chat}`)
    else olders.set(`${a.space}/${chat}`, text(made.older, "older"))
    transaction(db, () => { db.prepare("UPDATE copies SET state = 'there', setup = ?, told = 0, url = CASE WHEN saved THEN url END, now = NULL, ended = NULL, begun = CASE WHEN saved THEN begun ELSE ? END WHERE chat = ? AND nr = ?").run(r.setup ? randomUUID() : null, from, chat, c.nr); touch(db, chat) })
  }
  async function ready(a: Access, chat: string, signal: AbortSignal): Promise<string> {
    const first = await isReady(a, chat, signal), { db, r } = mine(a, chat), at = `${a.space}/${chat}`, older = olders.get(at)
    olders.delete(at)
    return [first, older === undefined ? "" : `The newest state of ${r.base} couldn't be had when your copy was made (${untagged(older)}), so origin/${r.base} can be older than it is. Try repository with update before you end. If it still can't be had then, say so in your last words.`, ...(tasks.onlyReads(db, chat) ? [] : [news(db, chat, r.base)])].filter(Boolean).join("\n\n")
  }
  async function isReady(a: Access, chat: string, signal: AbortSignal): Promise<string> {
    await begin(a, chat, signal)
    const { db, c, r } = mine(a, chat)
    if (c.told === 1) return ""
    const told = (is = 1) => { db.prepare("UPDATE copies SET told = ? WHERE chat = ?").run(is, chat) }
    const again = c.told ? "" : c.nr === 1 ? begunWith(db, chat, JSON.parse(c.begun ?? "[]") as Begun, r.base) : "Your copy was made again. Every change to the code is in it, or where it was brought. Files that Git ignores, and what was outside the repository, are gone."
    if (tasks.mayRun(db, chat, false, {})) { if (again) told(2); return again } // one that only answers a question runs nothing
    if (!c.setup) { told(); return again }
    if (!db.prepare("SELECT 1 FROM commands WHERE id = ?").get(c.setup)) {
      const message = writingIn(db, chat), boxed = o.levelOf(a, chat) !== "trusted" // it runs what is in the repository, which the bot can have changed, and nobody is asked
      commands.queue(a, undefined, { job: chat, command: r.setup, shell: commands.platform(a) === "win32" ? "powershell" : "bash", level: boxed ? "contained" : "trusted", ...reachOf(mayUseWeb(db, chat), boxed ? "contained" : "trusted", r.sites), timeoutMs: most(a) }, chat, { id: c.setup, message, part: -1 })
      addDid(db, message, { kind: "command", id: c.setup })
      chats.saved(a.space)
    }
    const v = await commands.wait(a, c.setup, (x) => x.state === "settled", 7 * day, [signal])
    if (signal.aborted) { if (signal.reason !== shutting) commands.requestStop(a, c.setup); throw signal.reason } // it goes on when only Fenir stops, and is there again after
    told()
    const end = v.outcome, tail = v.output ? `${v.output.head.slice(-600)}${v.output.tail ? `\n[…]\n${v.output.tail.slice(-1200)}` : ""}`.trim() : ""
    if (end?.kind === "ended" && end.exitCode === 0) return [again, `The set-up command of this repository has run: ${r.setup}`].filter(Boolean).join("\n")
    return `${again && `${again}\n`}The set-up command of this repository (${r.setup}) ${end?.kind === "ended" ? `failed with exit ${end.exitCode}` : end?.kind === "refused" ? `didn't run: ${end.why}` : end?.kind === "stopped" ? "was stopped" : "didn't come to an end that anyone knows"}, and isn't run again by itself.${tail ? ` It printed:\n<outside>\n${tail.replaceAll("</outside>", "")}\n</outside>` : ""}`
  }

  /** What the person can do with the changes. */
  const can = (a: Access, r: Repository): Handing[] => (!isOwner(a) ? [] : [...(r.folder ? ["bring" as const] : []), ...(r.remote ? ["push" as const, "pull" as const, "merge" as const] : [])])
  async function changes(a: Access, chat: string, signal?: AbortSignal): Promise<Changes> {
    const { db, c, r } = mine(a, chat)
    const x = parseChanges({ ...object(await ask(a, { do: "changes", ...about(r), chat }, { signal, most: 4 << 20 }), "changes"), url: c.url, end: null, can: can(a, r) })
    const end = c.ended !== null && (c.now === x.now || x.now === null) ? c.ended : null
    return { ...x, end, apart: leftOut(db, c.begun), also: x.now === null || end ? [] : await within(a, chat, signal).then((all) => all.map((o) => { const { id, title } = titled(db, o); return { chat: id, title } }), (e) => { signal?.throwIfAborted(); if (!(e instanceof Refused || e instanceof NotFound || e instanceof OutcomeUnknown)) throw e; return null }) }
  }
  /** Those whose changes are in its own, and didn't come in yet. */
  async function within(a: Access, chat: string, signal?: AbortSignal): Promise<string[]> {
    const { db, r } = mine(a, chat), all = reachable(db, chat).map((o) => ({ chat: o.chat, live: false }))
    return all.length ? (await ask(a, { do: "compare", ...about(r), chat, with: all }, { signal }) as Compared).all.filter((x) => x.inside && !x.came).map((x) => x.chat) : []
  }

  /** Carries it out, for exactly the changes that `state` names, and only while nothing else came since. `to`: where a push goes, as it was asked about. Who may is the caller's to check. Asked again, it finds what was done before. */
  async function hand(a: Access, chat: string, how: Handing, state: string, words: { title: string; body: string; to?: string }, signal?: AbortSignal): Promise<Handed> {
    // Into one repository one comes after the other, and each is looked at again on top of what came before it.
    const r = mine(a, chat).r
    return how === "merge" || how === "bring" ? alone(a, `into ${r.id}`, () => { signal?.throwIfAborted(); return handNow(a, chat, how, state, words, signal) }) : handNow(a, chat, how, state, words, signal)
  }
  async function handNow(a: Access, chat: string, how: Handing, state: string, words: { title: string; body: string; to?: string }, signal?: AbortSignal): Promise<Handed> {
    const { db, c, r } = mine(a, chat)
    if (!can(a, r).includes(how)) throw new Refused(isOwner(a) ? (how === "bring" ? "This repository has no folder on Fenir's computer." : "This repository has no address to push to.") : "Only Fenir's owner can bring changes in from here. Download them instead.")
    if (await save(a, chat, signal) !== state) throw new Refused("It was changed since then, so nothing was done. Look at what is there now.")
    const done = parseHanded(await ask(a, { do: how, ...about(r), now: state, branch: c.branch, ...words }, { signal }))
    const end = how === "merge" ? "merged" : how === "bring" && done.into === r.base ? "brought" : null
    transaction(db, () => {
      if (end) db.prepare("UPDATE copies SET ended = ?, now = ? WHERE chat = ?").run(end, state, chat)
      if (done.url) db.prepare("UPDATE copies SET url = ? WHERE chat = ?").run(done.url, chat)
      touch(db, chat)
    })
    chats.saved(a.space)
    return done
  }

  /** All of it as it is now. Undefined: there is nothing yet. */
  async function save(a: Access, chat: string, signal?: AbortSignal): Promise<string | undefined> {
    const { r } = mine(a, chat), x = await ask(a, { do: "save", ...about(r), chat }, { signal })
    return x === null ? undefined : text(object(x, "saved").now, "now")
  }

  /** Copies that nobody used for as long as their person said go, after all that is in them was taken over. A message brings them back. */
  async function clear(a: Access): Promise<void> {
    const db = chats.open(a)
    for (const { chat } of db.prepare("SELECT x.chat FROM copies x JOIN chats c ON c.id = x.chat JOIN tasks t ON t.chat = x.chat JOIN repositories r ON r.id = x.repository WHERE x.state = 'there' AND c.active < ? - r.keeps * ? AND t.state NOT IN ('queued', 'running', 'waiting')").all(now(), day) as { chat: string }[]) {
      if (!commands.open(a, chat).length) await alone(a, chat, () => letGo(a, chat, ["queued", "running", "waiting"]))
    }
  }
  /** All that is in a copy is taken over, and then it goes. `not`: how its task may not be. False if nothing went. */
  async function letGo(a: Access, chat: string, not: string[]): Promise<boolean> {
    const { db, c, r } = mine(a, chat), x = await ask(a, { do: "save", ...about(r), chat })
    if (x === null) return false
    // From here on it is made again before anything uses it, so nothing new gets lost.
    if (!db.prepare("UPDATE copies SET state = 'new', saved = ?, nr = nr + 1 WHERE chat = ? AND state = 'there' AND (SELECT state FROM tasks WHERE chat = copies.chat) NOT IN (SELECT value FROM json_each(?))").run(Number(c.ended === null || object(x, "saved").now !== c.now), chat, JSON.stringify(not)).changes) return false
    await ask(a, { do: "clear", ...about(r), chat })
    return true
  }
  /** The person clears the files of this chat, which `empty` does. If it has a copy, that goes only with its changes taken over, and isn't made again before. */
  const away = (a: Access, chat: string, empty: () => Promise<unknown>): Promise<unknown> => alone(a, chat, async () => {
    const db = chats.open(a), c = copyOf(db, chat)
    if (!c?.repository || c.state !== "there") return empty()
    if (commands.open(a, chat).length) throw new Refused("A command of this chat still runs. Stop it first")
    if (!await letGo(a, chat, ["running"]) && db.prepare("SELECT 1 FROM tasks WHERE chat = ? AND state = 'running'").get(chat)) throw new Refused("This task is working on its files. Stop it first")
    return empty()
  })
  async function everyone(): Promise<void> {
    for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
      if (closing.signal.aborted) return
      const a = server.access(p.id as string, p.space as string)
      if (!chats.open(a).prepare("SELECT 1 FROM repositories UNION ALL SELECT 1 FROM copies LIMIT 1").get()) continue
      try { await clear(a); tidy(a) } catch (e) { if (!closing.signal.aborted && !(e instanceof Refused)) console.error(`Copies couldn't be looked through: ${(e as Error).name}`) }
    }
  }
  const looking = setInterval(() => void everyone(), o.clearEveryMs ?? day / 4).unref()

  chats.showsDid("edited", (a, message): Did | undefined => {
    const files = chats.open(a).prepare("SELECT DISTINCT input ->> 'path' AS path FROM parts WHERE message = ? AND name IN ('edit_file', 'write_file') AND result IS NOT NULL AND failed = 0 AND input ->> 'path' IS NOT NULL ORDER BY nr").all(message).map((p) => String(p.path))
    return files.length ? { kind: "edited", files } : undefined
  })

  return {
    list, repository, look, ready, changes, hand, isOwner, clear, away,
    /** After a start, it goes on trying for those whose question is still open. */
    start(): Promise<void> {
      for (const p of server.db.prepare("SELECT id, space FROM people").all()) {
        const a = server.access(p.id as string, p.space as string)
        for (const { chat } of chats.open(a).prepare("SELECT DISTINCT m.chat FROM approvals x JOIN messages m ON m.id = x.message WHERE x.of = 'older' AND x.answer IS NULL").all()) void triesAgain(a, chat as string, closing.signal)
      }
      return everyone()
    },
    /** For tests: after a chat or a repository is gone. */
    tidied: (a: Access) => tidying.get(a.space),
    /** Whether folders of Fenir's computer are theirs to name. */
    ownsFolders: isOwner,
    async add(a: Access, id: string, x: { folder?: string | undefined; address?: string | undefined; base?: string | undefined; name?: string | undefined; setup?: string | undefined; sites?: string[] | undefined; files?: string[] | undefined; keeps?: number | null | undefined }): Promise<Repository> {
      const db = chats.open(a), there = db.prepare("SELECT 1 FROM repositories WHERE id = ?").get(id)
      if (there) return repository(a, id)
      const given = { setup: setupOf(x.setup ?? ""), sites: x.sites ? sitesOf(x.sites) : usualSites, files: filesOf(x.files ?? []), keeps: keepsOf(x.keeps === undefined ? usualKeeps : x.keeps) }
      check(a, given.sites)
      const at = await look(a, x), name = nameOf(x.name?.trim() || at.name)
      if (db.prepare("SELECT 1 FROM repositories WHERE name = ? COLLATE NOCASE").get(name)) throw new Refused(`There is a repository named "${name}" already. Give this one another name.`)
      db.prepare("INSERT OR IGNORE INTO repositories (id, name, folder, address, base, remote, setup, sites, files, keeps, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, name, at.folder, at.address, at.base, at.remote, given.setup, JSON.stringify(given.sites), JSON.stringify(given.files), given.keeps, now())
      o.changed(a.person)
      return repository(a, id)
    },
    async change(a: Access, id: string, x: { name?: string | undefined; base?: string | undefined; setup?: string | undefined; sites?: string[] | undefined; files?: string[] | undefined; keeps?: number | null | undefined }): Promise<Repository> {
      const db = chats.open(a), r = repository(a, id), next = { name: x.name === undefined ? r.name : nameOf(x.name), setup: x.setup === undefined ? r.setup : setupOf(x.setup), sites: x.sites === undefined ? r.sites : sitesOf(x.sites), files: x.files === undefined ? r.files : filesOf(x.files), keeps: x.keeps === undefined ? r.keeps : keepsOf(x.keeps), base: r.base }
      check(a, next.sites)
      if (db.prepare("SELECT 1 FROM repositories WHERE name = ? COLLATE NOCASE AND id <> ?").get(next.name, id)) throw new Refused(`There is a repository named "${next.name}" already.`)
      if (x.base !== undefined && x.base !== r.base) next.base = (await look(a, { folder: r.folder ?? undefined, address: r.address ?? undefined, base: x.base })).base
      db.prepare("UPDATE repositories SET name = ?, setup = ?, sites = ?, files = ?, keeps = ?, base = ? WHERE id = ?").run(next.name, next.setup, JSON.stringify(next.sites), JSON.stringify(next.files), next.keeps, next.base, id)
      o.changed(a.person)
      return repository(a, id)
    },
    /** Its folder stays as it is. What tasks made in it and nobody brought in goes. */
    remove(a: Access, id: string): void {
      const db = chats.open(a)
      repository(a, id)
      transaction(db, () => {
        if (db.prepare("SELECT 1 FROM copies c JOIN tasks t ON t.chat = c.chat WHERE c.repository = ? AND t.state IN ('queued', 'running', 'waiting') LIMIT 1").get(id)) throw new Refused("A task still works in this repository. Stop it first.")
        for (const { chat } of db.prepare("SELECT chat FROM copies WHERE repository = ?").all(id)) touch(db, chat as string)
        db.prepare("DELETE FROM repositories WHERE id = ?").run(id)
      })
      o.changed(a.person)
      chats.saved(a.space)
      tidy(a)
    },
    /** What GitHub says to one question, as Fenir's owner is signed in on its computer. Undefined for everyone else, and if they aren't. */
    async github(a: Access, path: string, same: string | undefined, signal: AbortSignal): Promise<Said | undefined> {
      if (!isOwner(a)) return undefined
      const x = object(await ask(a, { do: "github", path, ...(same === undefined ? {} : { same }) }, { signal, most: 8 << 20 }), "answer")
      return x.signedIn === false ? undefined : { status: Number(x.status), headers: x.headers as Record<string, string>, body: x.body }
    },
    /** Tasks that worked in one were deleted. */
    gone: tidy,

    /** What this task works in, or undefined. */
    of: (a: Access, chat: string): Copy | undefined => copyOf(chats.open(a), chat),
    /** Those that commands in this chat reach without a question, since its person chose them for the repository. */
    sites(a: Access, chat: string): string[] { const c = copyOf(chats.open(a), chat); return c?.repository ? repository(a, c.repository).sites : [] },
    /** Something that is done with the files of its copy. */
    async file(a: Access, chat: string, file: object, signal: AbortSignal): Promise<Record<string, unknown>> { const { r } = mine(a, chat); return object(await ask(a, { do: "file", ...about(r), chat, file }, { signal }), "file") },
    save,
    /** Where a push from here would go now. The folder that it is from can have been changed since it was added, so that is saved anew. */
    async where(a: Access, chat: string, signal: AbortSignal): Promise<string | undefined> { const { r } = mine(a, chat), { to } = object(await ask(a, { do: "where", ...about(r) }, { signal }), "where"), now = to === null ? null : text(to, "to"); if (now !== r.remote) { chats.open(a).prepare("UPDATE repositories SET remote = ? WHERE id = ?").run(now, r.id); o.changed(a.person) } return now ?? undefined },
    /** For what passes between this copy and one on another computer. */
    here(a: Access, chat: string) { const { r } = mine(a, chat); return { r, ask: (what: object, how: Parameters<typeof ask>[2] = {}) => ask(a, { ...about(r), chat, ...what }, how) } },
    /** The newest state of its branch, and what those that belong together with it did, for the bot to merge. `behind`: how many commits it doesn't have of each. */
    async update(a: Access, chat: string, signal: AbortSignal): Promise<{ behind: number; older?: string; apart?: { branch: string; behind: number; files: string[] }; also: { chat: string; branch: string; open: boolean; behind: number }[] }> {
      const { db, r } = mine(a, chat), all = reachable(db, chat), x = object(await ask(a, { do: "update", ...about(r), chat, also: all.map(({ chat, branch }) => ({ chat, branch })) }, { signal }), "update")
      return { behind: Number(x.behind), ...(x.older === undefined ? {} : { older: text(x.older, "older") }), ...(x.apart === undefined ? {} : { apart: x.apart as { branch: string; behind: number; files: string[] } }), also: (x.also as { chat: string; behind: number }[] | undefined ?? []).flatMap((y) => { const o = all.find((z) => z.chat === y.chat); return o ? [{ ...o, behind: Number(y.behind) }] : [] }) }
    },
    within,
    /** All that a task has now, also if it did nothing yet. */
    async state(a: Access, chat: string, signal: AbortSignal): Promise<string | undefined> {
      const c = copyOf(chats.open(a), chat)
      if (!c?.repository) return undefined
      if (c.state === "new") await begin(a, chat, signal)
      return save(a, chat, signal)
    },
    /** What these have now, for a new task to begin with. Nothing of theirs changes, and nothing is pushed. `say`: that in words. `later`: those of them that the new one waits for, which hand on what they have by then. Refused if one of them has nothing that could be handed on, with the reason. */
    async given(a: Access, all: string[], later: string[], signal: AbortSignal): Promise<{ repository: Repository; changes: Given[]; say: string }> {
      const db = chats.open(a), its = (of: string) => `"${untagged(titled(db, of).title)}"`, rows = all.map((of) => {
        const c = copyOf(db, of)
        if (!c) throw new Refused(`${its(of)} worked in no repository, so it has no changes to begin with. What came of it can go into the goal.`)
        if (c.repository === null) throw new Refused(`The repository that ${its(of)} worked in, ${c.name}, was removed from Fenir, and its changes with it.`)
        if (!later.includes(of) && !hasBegun(db, of)) throw new Refused(`${its(of)} hasn't begun, so it has no changes yet. Name it in "after" to begin once it has ended.`)
        return { of, c, r: repository(a, c.repository) }
      }), first = rows[0]!, other = rows.find((x) => x.r.id !== first.r.id)
      if (other) throw new Refused(`${its(first.of)} worked in ${first.r.name} and ${its(other.of)} in ${other.r.name}. One task can only begin with changes of one repository.`)
      const changes: Given[] = [], lines: string[] = []
      for (const { of, c, r } of rows) {
        if (later.includes(of)) { lines.push(`${its(of)}: what it has once it has ended.`); continue }
        const x = parseChanges({ ...object(await ask(a, { do: "changes", ...about(r), chat: of }, { signal, most: 4 << 20 }), "changes"), url: null, end: null, can: [] }), files = x.files.length + x.more, has = x.now !== null && files > 0 && !(c.ended !== null && c.now === x.now)
        changes.push({ of, now: has ? x.now : null })
        lines.push(has ? `${its(of)}: ${files.toLocaleString("en-US")} changed file${files === 1 ? "" : "s"}, as of ${x.now!.slice(0, 7)}.${tasks.works(db, of) ? " It still works on them, and what it does from now on isn't in it." : ""}` : `${its(of)}: nothing that isn't in ${r.base} already.`)
      }
      return { repository: first.r, changes, say: `It begins with these changes in ${first.r.name}:\n${lines.map((l) => `- ${l}`).join("\n")}` }
    },
    /** What it has to hear of other tasks in its repository, now that it changed this file. */
    crossed(a: Access, chat: string, path: string): string { const { db, r } = mine(a, chat); return news(db, chat, r.base, path) },
    /** What it has to hear before it ends: whether its changes go together with those of the others. Undefined if nothing, also if nobody can say that now, since merging looks again. */
    async beforeEnd(a: Access, chat: string, signal: AbortSignal): Promise<string | undefined> {
      const db = chats.open(a)
      if (!copyOf(db, chat)?.repository) return undefined
      const { r } = mine(a, chat), all = toCompare(db, chat)
      let x: Compared | undefined
      // Also with nobody to compare it with, if others took what it had: only so it shows whether that is still what it has.
      if (all.length || isTaken(db, chat)) try { x = await ask(a, { do: "compare", ...about(r), chat, with: all }, { signal }) as Compared } catch (e) { signal.throwIfAborted(); if (!(e instanceof Refused || e instanceof NotFound || e instanceof OutcomeUnknown)) throw e }
      return beforeEnd(db, chat, r.base, x, all.map((o) => o.chat))
    },
    async patch(a: Access, chat: string, x: { now: string; path: string; was?: string | undefined }, signal?: AbortSignal): Promise<{ patch: string; cut: boolean }> {
      const { r } = mine(a, chat)
      return parsePatch(await ask(a, { do: "patch", ...about(r), chat, now: x.now, path: x.path, ...(x.was === undefined ? {} : { was: x.was }) }, { signal, most: 4 << 20 }))
    },
    /** All of it, to save it. `part` gets its bytes, one piece after the other. */
    async download(a: Access, chat: string, state: string, part: (bytes: Buffer) => Promise<void>, signal: AbortSignal): Promise<void> {
      const { r } = mine(a, chat)
      await ask(a, { do: "patch", ...about(r), chat, now: state }, { signal, part: (x) => part(Buffer.from(text(x, "part"), "base64")) })
    },
    close(): void { closing.abort(); clearInterval(looking) },
  }
  function check(a: Access, sites: string[]): void {
    const closed = isOwner(a) ? undefined : sites.find((h) => !hasPublicName(h))
    if (closed !== undefined) throw new Refused(`Only Fenir's owner can let commands reach ${closed}.`)
  }
}
export type Work = ReturnType<typeof openWork>
