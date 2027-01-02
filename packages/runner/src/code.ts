// The repositories that bots work on, on Fenir's own computer. Three places for each:
// where it is from (the person's own folder, or an address), one bare repository of Fenir's
// that holds what tasks finished (here "store"), and for each task a full copy that it works
// in, inside its box. What a task makes comes out of the box as one file of commits. The
// person's folder is read when a task begins, and changed only when someone said so.
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import type net from "node:net"
import os from "node:os"
import path from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { openHome, openWayOut } from "@fenir/home"
import { isId, list, object, parsePortion, text, usualPortion, type Fields } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"
import { openDesks } from "./desks.ts"
import { Failed, gh, git, maybe, Missing, withoutSecrets } from "./git.ts"
import { forgetGrants } from "./containment.ts"
import { jobOf } from "./holder.ts"
import { openUp } from "./jobs.ts"
import { writeDurable } from "./records.ts"

/** `folder` or `address`: where it is from. `base`: the branch that work begins from, and goes back to. `files`: those that aren't in Git, and are copied too. */
type Repository = { id: string; folder?: string; address?: string; base: string; files: string[] }
type Signal = { signal: AbortSignal }
const mostFiles = 1000, longestPatch = 400_000
const nobody = ["user.name=Fenir", "user.email=fenir@localhost"]

/** `https://` or SSH, and nothing that Git would run or read here. */
export function addressOf(x: string): "https" | "ssh" {
  if (/^https:\/\/[^\s-][^\s]*$/.test(x) && URL.canParse(x)) return "https"
  if (/^ssh:\/\/[^\s-][^\s]*$/.test(x) || /^[\w.-]+@[A-Za-z0-9][\w.-]*:[^\s:-][^\s]*$/.test(x) && !x.startsWith("-")) return "ssh"
  throw new CantDo("An address starts with https://, or looks like git@github.com:someone/something.git")
}
const branchOf = (x: unknown): string => { const b = text(x, "branch"); return /^[\w][\w./+-]{0,199}$/.test(b) && !/\.\.|\/\/|\.lock$|\/$|\.$/.test(b) ? b : text(undefined, "branch") }
const commitOf = (x: unknown): string => { const c = text(x, "commit"); return /^[0-9a-f]{40,64}$/.test(c) ? c : text(undefined, "commit") }
/** On GitHub: whose it is and its name. */
/** What a desk says when a command changed something while files were put in place. They come once more then. `kept`: where a version lies that had no place to go back to. */
export const changing = (e: unknown): { kept: string[] } | undefined => { if (!(e instanceof CantDo) || !/just now/.test(e.message)) return undefined; const kept = /is kept as (.+)\.$/.exec(e.message)?.[1]; return { kept: kept === undefined ? [] : [kept] } }
export const onGithub = (address: string | null | undefined): string | undefined => /^(?:https:\/\/(?:[^/@]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(address ?? "")?.[1]

/** A file that came out of a box, and nothing that only looks like one. */
export function take(from: string, to: string, most = Infinity): void {
  const fd = fs.openSync(from, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0))
  try {
    const s = fs.fstatSync(fd)
    if (!s.isFile() || s.size > most || !fs.lstatSync(from).isFile()) throw new CantDo("The changes are too large to take over")
    const out = fs.openSync(to, "wx", 0o600), part = Buffer.alloc(1 << 20)
    // A command of theirs can still add to it, so no more than what was there is taken.
    try { for (let left = s.size, n; (n = fs.readSync(fd, part, 0, Math.min(left, part.length), null)) > 0; left -= n) fs.writeSync(out, part, 0, n) } finally { fs.closeSync(out) }
  } finally { fs.closeSync(fd) }
}

/** `dir`: the runner's folder. `shared`: people who aren't its owner use this computer too. They have no folders here, and what they reach is the internet alone. */
/** `pauseMs`: how long it waits at first before it asks GitHub again to merge. */
export function openCode(o: { dir: string; shared?: boolean; idleMs?: number; pauseMs?: number }) {
  const desks = openDesks({ ...o, portion: () => portion }), closing = new AbortController(), locks = new Map<string, Promise<unknown>>()
  /** How much one of them may fill here at once. Fenir's owner has the whole disk. */
  const most = () => (o.shared && portion.disk !== null ? portion.disk * 1e9 : Infinity)
  let running = 0
  /** What else is home, as Fenir's owner says. It comes with whatever the server asks. */
  let home: string[] = []
  /** What one person may take here, which comes with it too. */
  let portion = usualPortion

  /** One after the other for what `key` stands for. */
  async function alone<T>(key: string, f: () => Promise<T>): Promise<T> {
    const mine = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(f)
    locks.set(key, mine)
    try { return await mine } finally { if (locks.get(key) === mine) locks.delete(key) }
  }

  /** Where the owner's own folder is from can be any place that their Git reaches, such as another folder or a server at home. */
  const reaches = (address: string) => { const kind = /^(https|http|git|ssh|file):\/\//.exec(address)?.[1]; return (kind ?? (path.isAbsolute(address) ? "file" : addressOf(address))) as "https" | "http" | "git" | "ssh" | "file" }
  /** Git at an address on the network. `folders`: it is where a folder is from. */
  async function far(args: string[], address: string, how: Signal & { cwd?: string; ms?: number; idle?: number; folders?: boolean }): Promise<string> {
    const kind = how.folders ? reaches(address) : addressOf(address)
    // One without a time of its own goes on for as long as something comes.
    if (how.ms === undefined) { args = args.map((x) => (x === "-q" ? "--progress" : x)); how = { idle: 30 * 60_000, ...how } }
    if (!o.shared) return git(args, { ...how, reach: [kind], own: true })
    if (kind !== "https") throw new CantDo("Only an address that starts with https:// works here")
    const filter = openWayOut(openHome({ networks: () => home }))
    filter.listen(0, "127.0.0.1")
    await once(filter, "listening")
    try { return await git(args, { ...how, reach: ["https"], set: [`http.proxy=http://127.0.0.1:${(filter.address() as net.AddressInfo).port}`, "http.followRedirects=true"] }) } finally { filter.close(); filter.closeAllConnections() }
  }
  const near = (folder: string, args: string[], how: Signal & { input?: string }) => git(["-C", folder, ...args], { ...how, reach: ["file"], own: true })

  /** What is in Fenir's own storage, such as all that is made in a chat. */
  class Own extends CantDo { constructor() { super("That folder is in Fenir's own storage") } }
  function folderOf(x: unknown): string {
    if (o.shared) throw new CantDo("Only Fenir's owner has folders on this computer. Use an address instead")
    const said = text(x, "folder").trim(), at = said === "~" || /^~[/\\]/.test(said) ? path.join(os.homedir(), said.slice(1)) : said
    if (!path.isAbsolute(at)) throw new CantDo("Give the whole path of the folder, such as ~/code/kitchen")
    const within = (x: string, dir: string) => x === dir || x.startsWith(dir + path.sep), own = fs.realpathSync.native(o.dir)
    // Before it is looked for, so that the answer doesn't tell what is there.
    if ([path.resolve(o.dir), own].some((dir) => within(path.resolve(at), dir))) throw new Own()
    let real: string
    try { real = fs.realpathSync.native(at) } catch { throw new CantDo("There is no such folder on Fenir's computer") }
    if (within(real, own)) throw new Own()
    return real
  }
  const remoteOf = async (folder: string, how: Signal, push = false) => (await maybe(near(folder, ["remote", "get-url", ...(push ? ["--push"] : []), "origin"], how))) || undefined
  /** Where it would be pushed to. */
  const pushesTo = async (r: Repository, how: Signal) => r.address ?? await remoteOf(folderOf(r.folder), how, true)

  /** What there is at a folder or an address, before it is added. `own`: nothing that can be, since it is in Fenir's own storage. */
  async function look(w: Fields, how: Signal): Promise<object> {
    if (w.folder !== undefined) {
      let folder: string
      try { folder = folderOf(w.folder) } catch (e) { if (e instanceof Own) return { own: true }; throw e }
      const top = await maybe(near(folder, ["rev-parse", "--show-toplevel"], how)) || (await maybe(near(folder, ["rev-parse", "--is-bare-repository"], how)) === "true" ? folder : undefined)
      if (!top) throw new CantDo("There is no Git repository in that folder")
      const base = w.base ? branchOf(w.base) : await maybe(near(top, ["symbolic-ref", "--short", "HEAD"], how))
      if (!base || await maybe(near(top, ["rev-parse", "-q", "--verify", `refs/heads/${base}^{commit}`], how)) === undefined) throw new CantDo(base ? `It has no branch "${base}" with something in it` : "No branch is checked out there. Say which one work is to begin from")
      const remote = await remoteOf(top, how)
      return { folder: fs.realpathSync.native(top), base, name: path.basename(top), remote: remote ? withoutSecrets(remote) : null }
    }
    const address = text(w.address, "address").trim()
    addressOf(address)
    const heads = await far(["ls-remote", "--symref", "--", address, "HEAD", "refs/heads/*"], address, { ...how, ms: 60_000 }).catch((e) => { throw e instanceof Failed ? new CantDo(`It can't be reached from here: ${e.message}`) : e })
    const base = w.base ? branchOf(w.base) : /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(heads)?.[1]
    if (!base || !heads.split("\n").some((l) => l.endsWith(`\trefs/heads/${base}`))) throw new CantDo(base ? `It has no branch "${base}"` : "There is nothing in it yet")
    return { address, base, name: path.posix.basename(address.replace(/[:]/g, "/").replace(/\/+$/, "")).replace(/\.git$/, ""), remote: withoutSecrets(address) }
  }

  const storeOf = (space: string, r: { id: string }) => path.join(o.dir, "code", space, `${r.id}.git`)
  async function store(space: string, r: Repository, how: Signal): Promise<string> {
    const at = storeOf(space, r)
    // Two tasks can be the first here at the same time. It gets its name once it is whole.
    if (!fs.existsSync(at)) await alone(at, async () => {
      if (fs.existsSync(at)) return
      const begun = `${at}.new`
      fs.rmSync(begun, { recursive: true, force: true, maxRetries: 5 })
      fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 })
      await git(["init", "-q", "--bare", "--template=", begun], how)
      fs.renameSync(begun, at)
    })
    return at
  }
  /** Goes wrong for a while only, so it is tried again. Getting something changes nothing there. */
  const passes = (e: Failed) => /resolve host|timed out|stood still|connection (reset|refused|closed|was)|unreachable|couldn't connect|early EOF|unexpected disconnect|hung up|RPC failed|returned error: (429|5\d\d)|temporar/i.test(e.said) && !/denied|authenticat|not found/i.test(e.said)
  async function newest(at: string, r: Repository, address: string, to: string, how: Signal, ref = `refs/heads/${r.base}`): Promise<void> {
    for (let tries = 1; ; tries++) try { return void await far(["-C", at, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--", address, `+${ref}:${to}`], address, { ...how, idle: 5 * 60_000, folders: !r.address }) } catch (e) {
      if (!(e instanceof Failed) || tries >= 3 || !passes(e)) throw e
      await pause((o.pauseMs ?? 1000) * 5 ** (tries - 1), undefined, { signal: how.signal })
    }
  }
  /** `at`: where the newest state is. `older`: why the newest state can't be had, so that `tip` is only the newest that is known here. `apart`: what the folder's address has, `now`, and doesn't go together with what the folder has. */
  type Newest = { tip: string; older?: string; at?: string; apart?: { now: string; files: string[] } }
  /** Takes in the newest state of the branch that work begins from: all that someone's folder has and all that is where that folder is from. Nobody may take an older one for it, so whoever asks has to look at `older`. */
  async function refresh(at: string, r: Repository, how: Signal): Promise<Newest> {
    const ref = `refs/base/${r.base}`, wrong = (e: unknown): never => { throw e instanceof Failed ? new CantDo(`The newest state of ${r.base} can't be read: ${e.message}`) : e }
    if (r.address) try {
      await newest(at, r, r.address, ref, how)
      return { tip: (await git(["-C", at, "rev-parse", ref], how)).trim() }
    } catch (e) {
      const before = await has(at, ref, how)
      return e instanceof Failed && before ? { tip: before, older: e.message, at: withoutSecrets(r.address!) } : wrong(e)
    }
    const mine = await inFolder(at, r, how)
    // Git says 2 if there is none. Anything else doesn't mean that the folder is from nowhere.
    const origin = await isFrom(folderOf(r.folder), r.base, how).catch(wrong), remote = origin?.address
    let older: string | undefined, its: string | undefined
    if (origin && remote) {
      // For each address and branch there by itself, since the folder can get another one.
      const there = `refs/there/${createHash("sha256").update(`${remote} ${origin.ref}`).digest("hex").slice(0, 16)}/${r.base}`
      try { await newest(at, r, remote, there, how, origin.ref); its = await has(at, there, how) } catch (e) {
        if (!(e instanceof Failed || e instanceof CantDo)) throw e
        // A branch that only the folder has is newest there.
        if (!/couldn't find remote ref/i.test(e.message)) { older = e.message; its = await has(at, there, how) }
      }
    }
    // The same two give the same commit each time, so nobody seems to be behind.
    const both = its === undefined ? { to: mine } : await together(at, mine, its, `Take in ${r.base}`, how, (await git(["-C", at, "log", "-1", "--format=%cI", its], how)).trim())
    const tip = "to" in both ? both.to : mine
    await git(["-C", at, "update-ref", ref, tip], how)
    return { tip, ...(older === undefined ? {} : { older, at: withoutSecrets(remote!) }), ...("files" in both ? { apart: { now: its!, files: both.files } } : {}) }
  }
  /** The newest state of that branch in someone's folder, whatever there is where that folder is from. */
  async function inFolder(at: string, r: Repository, how: Signal): Promise<string> {
    const near = `refs/near/${r.base}`
    try {
      await git(["-C", at, "fetch", "-q", "--no-tags", "--update-shallow", "--no-write-fetch-head", "--", folderOf(r.folder), `+refs/heads/${r.base}:${near}`], { ...how, reach: ["file"], own: true })
      return (await git(["-C", at, "rev-parse", near], how)).trim()
    } catch (e) { throw e instanceof Failed ? new CantDo(`The newest state of ${r.base} can't be read: ${e.message}`) : e }
  }
  /** Where a branch of someone's folder gets what is new, and as which branch there: as Git knows it for that branch, or else the same one at "origin". */
  async function isFrom(folder: string, base: string, how: Signal): Promise<{ address: string; ref: string } | undefined> {
    // Git says 1 if it isn't set.
    const set = async (k: string) => { try { return (await near(folder, ["config", "--get", `branch.${base}.${k}`], how)).trim() || undefined } catch (e) { if (e instanceof Failed && e.code === 1) return undefined; throw e } }
    const named = await set("remote"), own = named !== undefined, ref = own && await set("merge") || `refs/heads/${base}`
    if (named === ".") return { address: folder, ref } // it follows another branch of the same folder
    let from: string
    try { from = (await near(folder, ["remote", "get-url", "--", own ? named : "origin"], how)).trim() } catch (e) {
      if (!(e instanceof Failed) || e.code !== 2) throw e
      if (!own || !/[/\\:]/.test(named)) return undefined
      from = named // it can be an address itself
    }
    // A path is as the folder sees it. What has a colon before its first slash is an address, or a whole path on Windows.
    return from ? { address: /^[^/\\]*:/.test(from) || path.isAbsolute(from) ? from : path.resolve(folder, from), ref } : undefined
  }
  /** Whether all of `a` is in `b`. */
  const inside = async (at: string, a: string, b: string, how: Signal) => (await maybe(git(["-C", at, "merge-base", "--is-ancestor", a, b], how))) !== undefined
  const has = (at: string, what: string, how: Signal) => maybe(git(["-C", at, "rev-parse", "-q", "--verify", `${what}^{commit}`], how))

  const copyOf = (space: string, chat: string) => { const job = jobOf(o.dir, space, chat); return { job, work: path.join(job, "work"), note: path.join(job, "copy.json") } }
  /** Which copy is there, by its number. Nothing in a box can write this file. */
  function there(space: string, chat: string): { nr: number; branch: string; head: string } | undefined {
    const { note, work } = copyOf(space, chat)
    return fs.existsSync(note) && fs.existsSync(work) ? JSON.parse(fs.readFileSync(note, "utf8")) : undefined
  }

  /** The files that the person listed. Their folder isn't the bot's to look around in, so only what was named comes, and nothing from outside of it. */
  const listed = (r: Repository) => (r.folder ? r.files.flatMap((f) => {
    const top = folderOf(r.folder), from = path.resolve(top, f)
    if (!from.startsWith(top + path.sep) || !fs.existsSync(from)) return []
    const real = fs.realpathSync.native(from)
    return real.startsWith(top + path.sep) && fs.statSync(real).isFile() ? [{ from: real, to: path.relative(top, from).split(path.sep).join("/") }] : []
  }) : [])
  const exclude = (copy: string, files: string[]): void => { fs.mkdirSync(path.join(copy, ".git", "info"), { recursive: true }); fs.writeFileSync(path.join(copy, ".git", "info", "exclude"), files.map((f) => `/${f}\n`).join("")) }

  /** What two states are together, or the files that both changed in the same places. Only the store knows of it. `when`: its date, if not now. */
  async function together(at: string, a: string, b: string, words: string, how: Signal, when?: string): Promise<{ to: string } | { files: string[] }> {
    if (await inside(at, b, a, how)) return { to: a }
    if (await inside(at, a, b, how)) return { to: b }
    try {
      const [tree] = (await git(["-C", at, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", a, b], how)).split("\0")
      return { to: (await git(["-C", at, "commit-tree", tree!.trim(), "-p", a, "-p", b, "-m", words], { ...how, set: nobody, ...(when ? { env: { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } } : {}) })).trim() }
    } catch (e) {
      if (e instanceof Failed && /unrelated histories/.test(e.said)) return { files: ["everything, since the two have no history in common"] }
      if (!(e instanceof Failed) || e.code !== 1) throw e
      return { files: [...new Set(e.out.split("\0").slice(1).filter(Boolean))] }
    }
  }
  /** Other tasks in this repository, as the server names them. `at`: one state of it, if not its newest. `newest`: with `at`, the newest state goes in as well. `in`: the state that came in, if one did. */
  type Other = { chat: string; branch: string; at?: string; newest?: true; in?: string }
  const othersOf = (x: unknown): Other[] => list(x ?? [], "others", (one) => { const t = object(one, "other"); return { chat: isId(t.chat) ? t.chat : text(undefined, "chat"), branch: branchOf(t.branch), ...(t.at === undefined ? {} : { at: commitOf(t.at) }), ...(t.newest === true ? { newest: true as const } : {}), ...(t.in === undefined ? {} : { in: commitOf(t.in) }) } })

  /** `branch`: what is to be merged for it, if that isn't what its name says. `gone`: the state of it that was asked for isn't there any more. */
  type Begun = { chat: string | null; files: string[]; branch?: string; gone?: true }
  /** What a new copy begins with: what those tasks did, in this order, and the newest state, also if that moved on since they began. What doesn't go together with what came before it is left out, and `files` says where. A helper is on what its task had, and on nothing that its task doesn't know of. `newest`: whether it needs that state, since something came in there, or it only took what others had once. One that waited for them goes on from what they did also where that can't be had, and hears it. */
  async function begins(space: string, r: Repository, at: string, tip: string, all: Other[], how: Signal): Promise<{ now: string; from: Begun[]; there: { branch: string; now: string }[]; newest: boolean }> {
    const from: Begun[] = [], there: { branch: string; now: string }[] = []
    let now: string | undefined, came = false
    for (const o of all) {
      const its = o.at ?? (await save(space, r, o.chat, how))?.now
      if (!its || await has(at, its, how) === undefined) { if (o.at) from.push({ chat: o.chat, files: [], gone: true }); continue }
      if (its === o.in || await inside(at, its, tip, how)) { came = true; continue } // it is there with the newest state
      there.push({ branch: o.branch, now: its })
      const both = now === undefined ? { to: its } : await together(at, now, its, `Take in ${o.branch}`, how)
      if ("to" in both) now = both.to
      from.push({ chat: o.chat, files: "to" in both ? [] : both.files })
    }
    if (now === undefined) return { now: tip, from, there, newest: true }
    const helps = all.some((o) => o.at !== undefined && !o.newest), both = !helps ? await together(at, now, tip, `Take in ${r.base}`, how) : { to: now }
    if ("files" in both) from.push({ chat: null, files: both.files })
    return { now: "to" in both ? both.to : now, from, there, newest: !helps && (came || all.some((o) => o.newest)) }
  }

  /** What the folder's address has, where that doesn't go together with what the folder has. */
  const elsewhere = (r: Repository) => `elsewhere/${r.base}`
  /** The copy with this number, made once. `older`: the person knows that the newest state can't be had, and wants it from what there is. Without that, nothing is made then. `begin`: from what the task had saved, or "new" from the newest state, with what the tasks in `from` did. */
  async function make(space: string, r: Repository, chat: string, w: Fields, how: Signal): Promise<object> {
    const nr = Number(w.nr), branch = branchOf(w.branch), { job, work, note } = copyOf(space, chat), before = there(space, chat)
    if (before?.nr === nr) return before
    const at = await store(space, r, how), { tip, older, apart, at: where } = await alone(at, () => refresh(at, r, how)), saved = `refs/tasks/${chat}`
    const others = othersOf(w.from), first = w.begin === "saved" ? undefined : await begins(space, r, at, tip, others, how)
    let head = first?.now ?? tip, now = head, newest = first?.newest ?? true
    const beside = first?.there ?? []
    if (!first) for (const t of others) { const its = t.at ?? await has(at, `refs/tasks/${t.chat}/now`, how); if (its && await has(at, its, how)) beside.push({ branch: t.branch, now: its }) }
    if (w.begin === "saved") {
      const was = { head: await has(at, `${saved}/head`, how), now: await has(at, `${saved}/now`, how) }
      // If all of it came in meanwhile, it goes on from there.
      if (was.head && was.now && !await inside(at, was.now, tip, how)) { head = was.head; now = was.now; newest = false }
    }
    // Nobody begins from older code without knowing. Its person hears of it, and says whether to.
    if (older !== undefined && newest && w.older !== true) return { older, at: where, last: (await git(["-C", at, "log", "-1", "--format=%s", tip], how)).trim() }
    if (apart) { beside.push({ branch: elsewhere(r), now: apart.now }); first?.from.push({ chat: null, files: apart.files, branch: elsewhere(r) }) }
    const extra = listed(r)
    await desks.end(space, chat)
    fs.mkdirSync(job, { recursive: true, mode: 0o700 })
    for (const old of fs.readdirSync(job)) if (/^new-/.test(old)) fs.rmSync(path.join(job, old), { recursive: true, force: true })
    fs.rmSync(note, { force: true })
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 })
    const fresh = path.join(job, `new-${randomBytes(6).toString("hex")}`)
    // Everything, and no file is shared with the store: what is changed in a copy stays in it.
    await git(["init", "-q", "--template=", "--", fresh], how)
    await git(["-C", fresh, "fetch", "-q", "--no-tags", "--no-write-fetch-head", at, "+refs/base/*:refs/remotes/origin/*", `+${now}:refs/fenir/now`, `+${head}:refs/fenir/head`, ...beside.map((t) => `+${t.now}:refs/remotes/${t.branch}`)], { ...how, reach: ["file"], set: ["uploadpack.allowAnySHA1InWant=true"] })
    const name = r.folder ? await maybe(near(folderOf(r.folder), ["config", "user.name"], how)) : await maybe(git(["config", "--global", "user.name"], { ...how, own: true }))
    const email = r.folder ? await maybe(near(folderOf(r.folder), ["config", "user.email"], how)) : await maybe(git(["config", "--global", "user.email"], { ...how, own: true }))
    const to = await pushesTo(r, how), set = async (k: string, v: string) => { await git(["-C", fresh, "config", k, v], how) }
    await set("user.name", !o.shared && name || "Fenir")
    await set("user.email", !o.shared && email || "fenir@localhost")
    if (to) await git(["-C", fresh, "remote", "add", "origin", withoutSecrets(to)], how)
    exclude(fresh, extra.map((x) => x.to))
    fs.renameSync(fresh, work)
    // Its files are only written in the box, so nothing that Git does for them happens out here.
    await desks.ask(space, chat, { do: "begin", branch, head, now }, how.signal)
    for (const x of extra) await desks.ask(space, chat, { do: "put", path: x.to, bytes: fs.readFileSync(x.from).toString("base64") }, how.signal)
    if (first) await git(["-C", at, "update-ref", `${saved}/from`, head], how)
    const made = { nr, branch, head, ...(first?.from.length ? { from: first.from } : {}), ...(older === undefined ? {} : { older }) }
    writeDurable(note, JSON.stringify(made))
    return made
  }

  /** Takes over all that a task has, committed or not. Without a copy, what was taken before counts. */
  async function save(space: string, r: Repository, chat: string, how: Signal): Promise<{ head: string; now: string } | undefined> {
    const at = await store(space, r, how), mine = `refs/tasks/${chat}`
    if (!there(space, chat)) {
      const [head, now] = [await has(at, `${mine}/head`, how), await has(at, `${mine}/now`, how)]
      return head && now ? { head, now } : undefined
    }
    return alone(`${space}/${chat}`, async () => {
      const file = `out-${randomBytes(6).toString("hex")}`, known = (await git(["-C", at, "for-each-ref", "--format=%(objectname)", "refs/base", mine], how)).split("\n").filter(Boolean)
      const said = object(await desks.ask(space, chat, { do: "save", file, known, words: "What wasn't committed yet" }, how.signal), "saved"), head = commitOf(said.head), now = commitOf(said.now)
      if (said.file) {
        const from = path.join(jobOf(o.dir, space, chat), "tmp", file), taken = path.join(path.dirname(at), file)
        try {
          take(from, taken, most())
          await alone(at, () => git(["-C", at, "fetch", "-q", "--no-tags", "--no-write-fetch-head", taken, `+refs/fenir/*:refs/in/${chat}/*`], { ...how, reach: ["file"], set: ["transfer.fsckObjects=true"] }))
        } catch (e) { throw e instanceof Failed ? new CantDo(`Git doesn't take what is in the copy: ${e.message}`) : e } finally { fs.rmSync(taken, { force: true }); fs.rmSync(from, { force: true }) }
      }
      // What it says is a word from inside the box. It counts if there are such commits.
      for (const c of [head, now]) if (!await has(at, c, how)) throw new CantDo("What is in the copy couldn't be taken over")
      await git(["-C", at, "update-ref", "--stdin"], { ...how, input: `update ${mine}/head ${head}\nupdate ${mine}/now ${now}\n` })
      return { head, now }
    })
  }

  /** Where the task's work parts from the branch it goes back to. */
  const from = async (at: string, r: Repository, now: string, how: Signal) => (await maybe(git(["-C", at, "merge-base", `refs/base/${r.base}`, now], how))) ?? (await git(["-C", at, "hash-object", "-t", "tree", "--stdin"], { ...how, input: "" })).trim()
  const diff = ["-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-textconv", "--find-renames", "--no-color"]

  async function changes(space: string, r: Repository, chat: string, how: Signal): Promise<object> {
    const s = await save(space, r, chat, how), at = await store(space, r, how)
    if (!s) return { now: null, files: [], commits: [], more: 0, loose: false }
    const start = await from(at, r, s.now, how), raw = (await git(["-C", at, ...diff, "--raw", "--numstat", "-z", start, s.now], how)).split("\0")
    const files = new Map<string, { path: string; was?: string; how: string; added: number | null; removed: number | null }>()
    for (let i = 0; i < raw.length - 1; i++) {
      const word = raw[i]!
      if (word.startsWith(":")) {
        const kind = word.split(" ")[4]![0]!, one = raw[++i]!, two = kind === "R" || kind === "C" ? raw[++i]! : undefined, p = two ?? one
        files.set(p, { path: p, ...(two === undefined ? {} : { was: one }), how: ({ A: "added", C: "added", D: "deleted", R: "renamed" } as Record<string, string>)[kind] ?? "changed", added: null, removed: null })
      } else {
        const [added, removed, ...rest] = word.split("\t") as [string, string, ...string[]], p = rest.join("\t"), name = p || (i += 2, raw[i]!), f = files.get(name)
        if (f && added !== "-") { f.added = Number(added); f.removed = Number(removed) }
      }
    }
    const all = [...files.values()], commits = (await git(["-C", at, "log", "--format=%H%x00%s", "-50", s.head, `^${start}`].filter((x) => x !== `^${start}` || s.head !== start), how).catch(() => "")).split("\n").filter(Boolean).map((l) => { const [id, words] = l.split("\0") as [string, string]; return { id, words } })
    return { now: s.now, files: all.slice(0, mostFiles), more: Math.max(0, all.length - mostFiles), commits: s.head === start ? [] : commits, loose: s.now !== s.head }
  }
  /** Of one file, to look at. Of all of them, as `part`s of its bytes, however large it is and whatever its files are written in. */
  async function patch(space: string, r: Repository, w: Fields, how: Signal, part: Parameters<Doing>[2]["part"]): Promise<object> {
    const at = await store(space, r, how), now = commitOf(w.now), start = await from(at, r, now, how), files = w.path === undefined ? [] : [w.path, ...(w.was === undefined ? [] : [w.was])].map((p) => `:(literal)${text(p, "path")}`)
    if (!files.length) { await git(["-C", at, ...diff, "--binary", start, now], { ...how, to: (bytes) => part(bytes.toString("base64")) }); return {} }
    const all = await git(["-C", at, ...diff, start, now, "--", ...files], { ...how, cut: 4 * longestPatch })
    return { patch: all.slice(0, longestPatch), cut: all.length > longestPatch }
  }

  /** What `now` would be on top of what the person's folder has. Only that counts: what is new where the folder is from isn't theirs to get with it. Throws if both changed the same lines. */
  async function joined(at: string, r: Repository, now: string, title: string, how: Signal): Promise<{ to: string; done: boolean }> {
    const tip = await alone(at, () => inFolder(at, r, how))
    if (await inside(at, now, tip, how)) return { to: tip, done: true }
    if (await inside(at, tip, now, how)) return { to: now, done: false }
    const both = await together(at, tip, now, title, how)
    if ("files" in both) throw new CantDo(inTheWay(r, both.files))
    return { to: both.to, done: false }
  }
  const inTheWay = (r: Repository, files: string[]) => `${r.base} was changed meanwhile in the same places: ${files.slice(0, 20).join(", ")}${files.length > 20 ? ` and ${files.length - 20} more` : ""}. The task has to take in its newest state first`

  /** Into the branch it began from, in the person's folder. Asked again, it finds that it is there. */
  async function bring(space: string, r: Repository, w: Fields, how: Signal): Promise<object> {
    if (!r.folder) throw new CantDo("This repository has no folder on Fenir's computer. Push it instead")
    const at = await store(space, r, how), folder = folderOf(r.folder), now = commitOf(w.now), branch = branchOf(w.branch), out = `refs/out/${branch}`
    const own = (await maybe(near(folder, ["config", "--get-regexp", "^filter\\..*\\.(smudge|process)$"], how)) ?? "").split("\n").filter((l) => l && !/^\S+ git-lfs /.test(l))
    const checked = (await maybe(near(folder, ["symbolic-ref", "--short", "HEAD"], how))) === r.base && (await maybe(near(folder, ["rev-parse", "--is-bare-repository"], how))) !== "true"
    const fetch = (ref: string) => near(folder, ["fetch", "-q", "--no-tags", "--no-write-fetch-head", "--", at, ref], how)
    if (checked && own.length) {
      // What they did on that branch themselves stays.
      const tip = await maybe(near(folder, ["rev-parse", "-q", "--verify", `refs/heads/${branch}^{commit}`], how)), last = await has(at, out, how)
      if (tip && tip !== last && !(await has(at, tip, how) && await inside(at, tip, now, how))) throw new CantDo(`The branch ${branch} in your folder has commits that the task doesn't have. Give it another name there first`)
      // A program of theirs would run on what the task wrote, before they looked at it there.
      const going = `refs/going/${branch}`
      await git(["-C", at, "update-ref", going, now], how)
      await fetch(`+${going}:refs/heads/${branch}`).catch((e) => { throw e instanceof Failed ? new CantDo(e.message) : e })
      await git(["-C", at, "update-ref", out, now], how) // only now is it what was put there
      return { into: branch, why: "This repository runs programs of its own on files that Git writes, so only the branch is there. Merge it yourself." }
    }
    const { to, done } = await joined(at, r, now, text(w.title, "title"), how)
    if (done && await maybe(near(folder, ["merge-base", "--is-ancestor", now, `refs/heads/${r.base}`], how)) !== undefined) return { into: r.base }
    await git(["-C", at, "update-ref", out, to], how)
    try {
      if (!checked) await fetch(`${out}:refs/heads/${r.base}`)
      else {
        await fetch(`+${out}:refs/fenir/in`)
        await near(folder, ["merge", "-q", "--ff-only", "--no-stat", "--no-autostash", "refs/fenir/in"], how)
      }
    } catch (e) {
      if (!(e instanceof Failed)) throw e
      throw new CantDo(/would be overwritten|not possible|unmerged|index/i.test(e.said) ? "Some of these files were changed in the folder and aren't committed there. Commit or put aside those changes first" : `The folder doesn't take it: ${e.message}`)
    }
    return { into: r.base }
  }

  /** Looks first, so that asking again after an unknown end pushes nothing twice. */
  async function push(space: string, r: Repository, w: Fields, how: Signal): Promise<{ to: string; branch: string }> {
    if (o.shared) throw new CantDo("Only Fenir's owner can push from here")
    const at = await store(space, r, how), to = await pushesTo(r, how), now = commitOf(w.now), branch = branchOf(w.branch), ref = `refs/heads/${branch}`, mark = `refs/pushed/${branch}`
    if (!to) throw new CantDo("This repository has no address to push to")
    if (w.to !== undefined && w.to !== withoutSecrets(to)) throw new CantDo(`This repository is pushed to ${withoutSecrets(to)} now, which isn't what was asked about`)
    if (branch === r.base) throw new CantDo("A task pushes its own branch only")
    const is = async () => (await far(["ls-remote", "--", to, ref], to, { ...how, ms: 60_000 })).split("\t")[0]!.trim()
    const wrong = (e: unknown): never => { throw e instanceof Failed ? new CantDo(`${withoutSecrets(to)} didn't take it: ${e.message}`) : e }
    const there = await is().catch(wrong), done = { to: withoutSecrets(to), branch }
    if (there !== now) {
      // Someone else's commits in this branch are never overwritten.
      const last = await has(at, mark, how) ?? ""
      if (there && there !== last && !(await has(at, there, how) && await inside(at, there, now, how))) throw new CantDo("Someone else changed this branch meanwhile, so it isn't overwritten")
      try { await far(["-C", at, "push", "-q", "--no-verify", `--force-with-lease=${ref}:${there}`, "--", to, `${now}:${ref}`], to, how) } catch (e) {
        if (!(e instanceof Failed)) throw e
        const after = await is().catch(() => undefined)
        if (after === undefined) throw new Error("unknown", { cause: e }) // perhaps it was taken
        if (after !== now) wrong(e)
      }
    }
    await git(["-C", at, "update-ref", mark, now], how)
    return done
  }
  type Pull = { url: string; number: number; state: string; headRefOid: string }
  const cwd = () => o.dir
  async function pulls(slug: string, branch: string, how: Signal): Promise<Pull | undefined> {
    const all = JSON.parse(await gh(["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--limit", "10", "--json", "url,number,state,headRefOid"], { ...how, cwd: cwd(), ms: 60_000 })) as Pull[]
    return all.find((p) => p.state === "OPEN") ?? all.find((p) => p.state === "MERGED")
  }
  /** Whether it can be merged, as GitHub says: MERGEABLE, CONFLICTING, or UNKNOWN while it finds out. */
  const mergeable = async (slug: string, number: number, how: Signal) => (JSON.parse(await gh(["pr", "view", String(number), "--repo", slug, "--json", "mergeable"], { ...how, cwd: cwd(), ms: 60_000 })) as { mergeable: string }).mergeable
  async function pull(space: string, r: Repository, w: Fields, how: Signal): Promise<object> {
    const { to, branch } = await push(space, r, w, how), slug = onGithub(to)
    if (!slug) return { to, branch, url: null }
    const by = `https://github.com/${slug}/compare/${r.base}...${branch}?expand=1`
    let there: Pull | undefined
    try { there = await pulls(slug, branch, how) } catch (e) { if (e instanceof CantDo || e instanceof Failed) return { to, branch, url: null, by, why: e.message }; throw e }
    if (there?.state === "OPEN") return { to, branch, url: there.url, number: there.number }
    try { await gh(["pr", "create", "--repo", slug, "--head", branch, "--base", r.base, "--title", text(w.title, "title"), "--body-file", "-"], { ...how, cwd: cwd(), input: text(w.body, "body"), ms: 120_000 }) } catch (e) {
      if (!(e instanceof Failed)) throw e
      const after = await pulls(slug, branch, how) // if this fails too, nobody knows
      if (after?.state !== "OPEN") return { to, branch, url: null, by, why: e.message }
    }
    const made = await pulls(slug, branch, how)
    return { to, branch, url: made?.url ?? null, ...(made ? { number: made.number } : { by }) }
  }
  /** Looks whether it still goes together with what is there now. Throws with the files if not. */
  async function goesIn(space: string, r: Repository, to: string, now: string, how: Signal): Promise<void> {
    const at = await store(space, r, how), ref = `refs/far/${r.base}`
    try { await alone(at, () => far(["-C", at, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--", to, `+refs/heads/${r.base}:${ref}`], to, { ...how, ms: 60_000 })) } catch (e) { how.signal?.throwIfAborted(); if (e instanceof Failed || (e as Error).name === "TimeoutError") return; throw e } // GitHub looks too
    const both = await together(at, ref, now, "Tried", how)
    if ("files" in both) throw new CantDo(inTheWay(r, both.files))
  }
  /** The pull request of this branch, if what was looked at is still all that is in it. */
  async function merge(space: string, r: Repository, w: Fields, how: Signal): Promise<object> {
    if (o.shared) throw new CantDo("Only Fenir's owner can merge from here")
    const to = await pushesTo(r, how), slug = onGithub(to), branch = branchOf(w.branch), now = commitOf(w.now)
    if (!slug) throw new CantDo("It isn't on GitHub, so there is no pull request to merge")
    const there = await pulls(slug, branch, how)
    if (!there) throw new CantDo("There is no pull request for this branch yet")
    if (there.headRefOid !== now) throw new CantDo("The pull request doesn't have the newest changes. Push them first")
    const kinds = there.state === "MERGED" ? [] : ["--squash", "--merge", "--rebase"]
    if (kinds.length) await goesIn(space, r, to!, now, how)
    for (let n = 0, waited = 0, could = false; n < kinds.length;) try {
      await gh(["pr", "merge", String(there.number), "--repo", slug, kinds[n]!, "--match-head-commit", now], { ...how, cwd: cwd(), ms: 120_000 })
      break
    } catch (e) {
      if (!(e instanceof Failed)) throw e
      if ((await pulls(slug, branch, how))?.state === "MERGED") break
      // Another one came in just before, or GitHub hasn't looked at this one again yet. That passes by itself, and until it does nothing was merged. A Stop ends it.
      let again = /base branch was modified/i.test(e.said)
      if (!again && /not mergeable/i.test(e.said)) {
        const now = await mergeable(slug, there.number, how)
        again = now === "UNKNOWN" || (now === "MERGEABLE" && !could) // it can have found out just now. If not, a rule of the repository is against it
        could = now === "MERGEABLE"
      }
      if (again) { await pause(Math.min(30, ++waited) * (o.pauseMs ?? 1000), undefined, { signal: how.signal }); await goesIn(space, r, to!, now, how); continue }
      if (kinds[++n] === undefined || !/not allowed|not enabled/i.test(e.said)) throw new CantDo(`GitHub doesn't merge it: ${e.message}`)
    }
    return { url: there.url, number: there.number, into: r.base }
  }

  /** What GitHub says to one question, with the sign-in of this computer's owner. It only reads, and is asked for nobody else. */
  async function github(w: Fields, how: Signal): Promise<object> {
    if (o.shared) throw new CantDo("Only Fenir's owner is signed in to GitHub here")
    const path = text(w.path, "path"), same = w.same === undefined ? undefined : text(w.same, "same")
    if (!/^repos\/[\w.-]+\/[\w.-]+\/[\w./-]+(\?[\w.:=&-]+)?$/.test(path) || /(^|\/)\.\.?(\/|\?|$)/.test(path) || (same !== undefined && !/^[\x21-\x7e]{1,200}$/.test(same))) text(undefined, "path")
    let said: string
    try { said = await gh(["api", "--hostname", "github.com", "-X", "GET", "-i", ...(same ? ["-H", `If-None-Match: ${same}`] : []), path], { ...how, cwd: cwd(), ms: 50_000 }) } catch (e) {
      if (e instanceof Missing) return { signedIn: false }
      if (!(e instanceof Failed)) throw e
      if (e.code === 4) return { signedIn: false } // its code for that
      if (!e.out.startsWith("HTTP/")) throw e
      said = e.out // what isn't a yes counts as a failure there, also that nothing changed
    }
    const end = /\r?\n\r?\n/.exec(said), head = said.slice(0, end?.index ?? said.length).split(/\r?\n/), body = end ? said.slice(end.index + end[0].length).trim() : ""
    return {
      status: Number(head[0]!.split(" ")[1]), headers: Object.fromEntries(head.slice(1).map((l) => { const at = l.indexOf(":"); return [l.slice(0, at).toLowerCase(), l.slice(at + 1).trim()] })),
      // A check can bring long reports, which nobody reads here.
      body: body.startsWith("{") || body.startsWith("[") ? JSON.parse(body, (k, v) => (k === "text" || k === "summary" ? undefined : v)) : null,
    }
  }

  /**
   * Whether the changes of one task go together with those of others. Nothing but the store knows of it, and no copy changes.
   * `live`: one that is at work, so what it has now counts, and not what was last taken over.
   */
  async function compare(space: string, r: Repository, chat: string, w: Fields, how: Signal): Promise<object> {
    const at = await store(space, r, how), mine = await save(space, r, chat, how), base = await has(at, `refs/base/${r.base}`, how), all: object[] = []
    for (const x of list(w.with, "with", (one) => object(one, "one"))) {
      const other = isId(x.chat) ? x.chat : text(undefined, "chat"), ref = `refs/tasks/${other}`
      if (x.live === true) await save(space, r, other, how).catch((e) => { if (!(e instanceof CantDo)) throw e })
      const now = await has(at, `${ref}/now`, how)
      // It changed nothing, or all of it came in.
      if (!now || now === await has(at, `${ref}/from`, how)) continue
      if (base && await inside(at, now, base, how)) { all.push({ chat: other, now, inside: mine !== undefined && await inside(at, now, mine.now, how), files: [], came: true }); continue }
      const both = mine ? await together(at, mine.now, now, "Tried", how) : { files: [] }
      all.push({ chat: other, now, inside: mine !== undefined && await inside(at, now, mine.now, how), files: "files" in both ? both.files : [] })
    }
    return { now: mine?.now ?? null, all }
  }

  /** Hands a copy the newest state of the branch that it began from, and what the tasks in `also` have. */
  async function update(space: string, r: Repository, chat: string, w: Fields, how: Signal): Promise<object> {
    const at = await store(space, r, how), file = `in-${randomBytes(6).toString("hex")}`, others = othersOf(w.also), refs = `refs/with/${chat}`, here: Other[] = []
    const { older, apart } = await alone(at, () => refresh(at, r, how)), said = older === undefined ? {} : { older }
    for (const old of (await git(["-C", at, "for-each-ref", "--format=%(refname)", refs], how)).split("\n").filter(Boolean)) await git(["-C", at, "update-ref", "-d", old], how)
    for (const t of others) {
      const now = (await save(space, r, t.chat, how))?.now
      if (now) { await git(["-C", at, "update-ref", `${refs}/${t.branch}`, now], how); here.push(t) }
    }
    if (apart) await git(["-C", at, "update-ref", `${refs}/${elsewhere(r)}`, apart.now], how)
    const names = [...here.map((t) => t.branch), ...(apart ? [elsewhere(r)] : [])]
    // Written in the box as well, so that a name planted there leads nowhere.
    const bundle = path.join(path.dirname(at), file)
    try {
      const known = there(space, chat)?.head
      const size = await git(["-C", at, "bundle", "create", "-q", bundle, `refs/base/${r.base}`, ...names.map((b) => `${refs}/${b}`), ...(known ? ["--not", known] : [])], how).then(() => fs.statSync(bundle).size, () => 0)
      if (!size) return { behind: 0, also: here.map((t) => ({ chat: t.chat, behind: 0 })), ...said }
      const fd = fs.openSync(bundle, "r"), part = Buffer.alloc(1 << 20)
      try { for (let n; (n = fs.readSync(fd, part, 0, part.length, null)) > 0;) await desks.ask(space, chat, { do: "add", file, bytes: part.subarray(0, n).toString("base64") }, how.signal) } finally { fs.closeSync(fd) }
      const x = object(await desks.ask(space, chat, { do: "update", file, base: r.base, refs, also: names }, how.signal), "update"), behind = list(x.also, "also", Number)
      return { behind: x.behind, also: here.map((t, i) => ({ chat: t.chat, behind: behind[i]! })), ...said, ...(apart ? { apart: { branch: elsewhere(r), behind: behind.at(-1)!, files: apart.files } } : {}) }
    } finally { fs.rmSync(bundle, { force: true }) }
  }

  // A command of a task can run on another computer of its person's. Its Fenir has a store and
  // a copy too. What passes between the two is a file of commits, in parts, through the server,
  // which keeps none of it. The one here stays the task's own copy.

  /** What is known here already, so that it isn't sent. */
  async function known(space: string, r: Repository, chat: unknown, how: Signal): Promise<object> {
    const at = await store(space, r, how)
    return { copy: isId(chat) && there(space, chat) !== undefined, known: [...new Set((await git(["-C", at, "for-each-ref", "--format=%(objectname)", "--sort=-committerdate", "--count=200"], how)).split("\n").filter(Boolean))] }
  }
  /** Gives a state away, part by part, without what the other one knows. */
  async function pack(space: string, r: Repository, w: Fields, how: Signal, part: (x: unknown) => Promise<void>): Promise<object> {
    const at = await store(space, r, how), commit = commitOf(w.commit), there = list(w.known, "known", commitOf), not: string[] = []
    if (!await has(at, commit, how)) throw new CantDo("That state isn't here anymore")
    for (const c of there) if (await has(at, c, how)) not.push(c)
    const name = randomBytes(6).toString("hex"), ref = `refs/out/trip-${name}`, file = path.join(path.dirname(at), `out-${name}`)
    if (there.includes(commit)) return { sent: false }
    try {
      await git(["-C", at, "update-ref", ref, commit], how)
      // Two states can be the same commit, or one all in the other. Then there is nothing to send.
      if (not.length && !(await git(["-C", at, "rev-list", "-1", commit, "--not", ...not], how)).trim()) return { sent: false }
      await git(["-C", at, "bundle", "create", "-q", file, ref, ...(not.length ? ["--not", ...not] : [])], how)
      if (fs.statSync(file).size > most()) throw new CantDo("It is too large to send")
      const fd = fs.openSync(file, "r"), some = Buffer.alloc(512 << 10) // the server hands each on over a held connection
      try { for (let n, from = 0; (n = fs.readSync(fd, some, 0, some.length, null)) > 0; from += n) await part({ from, bytes: some.subarray(0, n).toString("base64") }) } finally { fs.closeSync(fd) }
      return { sent: true }
    } finally { fs.rmSync(file, { force: true }); await maybe(git(["-C", at, "update-ref", "-d", ref], { signal: closing.signal })).catch(() => {}) }
  }
  /** Gives the listed files away, part by part. */
  async function give(r: Repository, part: (x: unknown) => Promise<void>): Promise<object> {
    const all = listed(r), some = Buffer.alloc(512 << 10)
    for (const [nr, x] of all.entries()) {
      const fd = fs.openSync(x.from, "r")
      try { for (let n, from = 0; (n = fs.readSync(fd, some, 0, some.length, null)) > 0 || from === 0; from += n) { await part({ nr, from, bytes: some.subarray(0, n).toString("base64") }); if (!n) break } } finally { fs.closeSync(fd) }
    }
    return { files: all.map((x) => x.to) }
  }
  /** Where such files wait for a new copy. No command can reach this, and it goes when the task's folder does. */
  const waits = (space: string, chat: string, nr: unknown) => path.join(jobOf(o.dir, space, chat), `listed-${Number(nr)}`)
  function given(space: string, chat: string, w: Fields): object {
    const at = waits(space, chat, w.nr), from = Number(w.from)
    fs.mkdirSync(path.dirname(at), { recursive: true, mode: 0o700 })
    if (from === 0) fs.rmSync(at, { force: true })
    if (from !== (fs.existsSync(at) ? fs.statSync(at).size : 0)) throw new CantDo("What was sent didn't arrive whole")
    fs.appendFileSync(at, Buffer.from(typeof w.bytes === "string" ? w.bytes : text(undefined, "bytes"), "base64"), { mode: 0o600 })
    return {}
  }
  const comes = (space: string, w: Fields) => { const trip = isId(w.trip) ? w.trip : text(undefined, "trip"); return path.join(o.dir, "code", space, `trip-${trip}`) }
  /** One part of what comes from the other computer. The first one begins it anew. */
  async function part(space: string, r: Repository, w: Fields, how: Signal): Promise<object> {
    await store(space, r, how)
    const file = comes(space, w), bytes = Buffer.from(text(w.bytes, "bytes"), "base64"), from = Number(w.from)
    if (from === 0) fs.rmSync(file, { force: true })
    if (from !== (fs.existsSync(file) ? fs.statSync(file).size : 0) || from + bytes.length > most()) throw new CantDo("What was sent didn't arrive whole")
    fs.appendFileSync(file, bytes, { mode: 0o600 })
    return {}
  }
  /** All of it is here. Read as what a box gives: with nothing of it run. */
  async function arrived(space: string, r: Repository, w: Fields, chat: string, how: Signal): Promise<string> {
    const at = await store(space, r, how), commit = commitOf(w.commit), file = comes(space, w)
    if (fs.existsSync(file)) try {
      await alone(at, () => git(["-C", at, "fetch", "-q", "--no-tags", "--no-write-fetch-head", file, `+refs/out/*:refs/in/${chat}/*`], { ...how, reach: ["file"], set: ["transfer.fsckObjects=true"] }))
    } catch (e) { throw e instanceof Failed ? new CantDo(`Git doesn't take what was sent: ${e.message}`) : e } finally { fs.rmSync(file, { force: true }) }
    if (!await has(at, commit, how)) throw new CantDo("What was sent didn't arrive whole")
    return at
  }
  /** One state as a file in the box of a copy, which has `known`. None if it is all in there, such as an earlier state. */
  async function handIn(at: string, space: string, chat: string, commit: string, known: string[], how: Signal): Promise<{ file?: string }> {
    if (known.length && !(await git(["-C", at, "rev-list", "-1", commit, "--not", ...known], how)).trim()) return {}
    const file = `in-${randomBytes(6).toString("hex")}`, ref = `refs/out/${file}`, bundle = path.join(path.dirname(at), file)
    try {
      await git(["-C", at, "update-ref", ref, commit], how)
      await git(["-C", at, "bundle", "create", "-q", bundle, ref, ...(known.length ? ["--not", ...known] : [])], how)
      const fd = fs.openSync(bundle, "r"), some = Buffer.alloc(1 << 20)
      try { for (let n; (n = fs.readSync(fd, some, 0, some.length, null)) > 0;) await desks.ask(space, chat, { do: "add", file, bytes: some.subarray(0, n).toString("base64") }, how.signal) } finally { fs.closeSync(fd) }
      return { file }
    } finally { fs.rmSync(bundle, { force: true }); await maybe(git(["-C", at, "update-ref", "-d", ref], { signal: closing.signal })).catch(() => {}) }
  }
  /**
   * On the other computer: its copy gets exactly this state. What Git ignores stays, such as what a build before left.
   * `was`: another command of the task runs there, and this is what was there a moment ago. Then only what differs changes, and nothing that it changed since is lost.
   */
  async function lay(space: string, r: Repository, chat: string, w: Fields, how: Signal): Promise<object> {
    const at = await arrived(space, r, w, chat, how), commit = commitOf(w.commit), { job, work, note } = copyOf(space, chat), before = there(space, chat), files = list(w.files ?? [], "files", (f) => text(f, "file"))
    await git(["-C", at, "update-ref", "--stdin"], { ...how, input: `update refs/tasks/${chat}/head ${commit}\nupdate refs/tasks/${chat}/now ${commit}\n` })
    if (before && w.was !== undefined) {
      const was = commitOf(w.was)
      if (was !== commit) try { await desks.ask(space, chat, { do: "take", was, now: commit, ...await handIn(at, space, chat, commit, [was], how) }, how.signal) } catch (e) {
        const again = changing(e)
        if (!again) throw e
        return { late: true, ...again }
      }
      return { fresh: false }
    }
    if (before) {
      const same = before.head === commit
      await desks.ask(space, chat, { do: "lay", commit, ...(same ? {} : await handIn(at, space, chat, commit, [before.head], how)) }, how.signal)
    } else {
      await desks.end(space, chat)
      fs.mkdirSync(job, { recursive: true, mode: 0o700 })
      for (const old of fs.readdirSync(job)) if (/^new-/.test(old)) fs.rmSync(path.join(job, old), { recursive: true, force: true })
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 })
      const fresh = path.join(job, `new-${randomBytes(6).toString("hex")}`)
      await git(["init", "-q", "--template=", "--", fresh], how)
      await git(["-C", fresh, "fetch", "-q", "--no-tags", "--no-write-fetch-head", at, `+refs/tasks/${chat}/now:refs/fenir/now`], { ...how, reach: ["file"] })
      for (const [k, v] of [["user.name", "Fenir"], ["user.email", "fenir@localhost"]] as const) await git(["-C", fresh, "config", k, v], how)
      exclude(fresh, files)
      fs.renameSync(fresh, work)
      await desks.ask(space, chat, { do: "lay", commit }, how.signal)
      for (const [nr, file] of files.entries()) await desks.ask(space, chat, { do: "put", path: file, bytes: fs.readFileSync(waits(space, chat, nr)).toString("base64") }, how.signal)
    }
    writeDurable(note, JSON.stringify({ nr: 0, branch: branchOf(w.branch), head: commit }))
    for (const name of fs.readdirSync(job)) if (/^listed-/.test(name)) fs.rmSync(path.join(job, name), { force: true })
    return { fresh: !before }
  }
  /** Here again: what a command changed there since `start` comes into the task's copy, beside what was done in it meanwhile. What was changed in the same places here stays as it is, and the other version is there as a commit. `late`: it changes all the time just now, and `files` are those that came all the same. */
  async function bringBack(space: string, r: Repository, chat: string, w: Fields, how: Signal): Promise<object> {
    const at = await arrived(space, r, w, chat, how), start = commitOf(w.start), now = commitOf(w.commit)
    if (!there(space, chat)) throw new CantDo("The task's copy was cleared meanwhile")
    const same = async (a: string, b: string) => (await git(["-C", at, "rev-parse", `${a}^{tree}`], how)).trim() === (await git(["-C", at, "rev-parse", `${b}^{tree}`], how)).trim()
    // As two that began from there, whatever was committed since.
    const since = async (c: string) => (await git(["-C", at, "commit-tree", `${c}^{tree}`, "-p", start, "-m", "Since then"], { ...how, set: nobody })).trim()
    const none = { files: [], more: 0, apart: [], restApart: 0 }, paths = (out: string) => out.split("\0").filter(Boolean)
    if (await same(start, now)) return none
    /** All that came, without the files that don't go together. By file, so that a name has one meaning on both sides. */
    const without = async (mine: string): Promise<{ tree: string; apart: string[] }> => {
      const changed = async (to: string) => paths(await git(["-C", at, "diff", "--name-only", "--no-renames", "-z", start, to], how)), ours = await changed(mine), theirs = await changed(now)
      const said = (await git(["-C", at, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", "-X", "no-renames", await since(mine), await since(now)], how).catch((e) => { if (e instanceof Failed && e.code === 1 && e.out) return e.out; throw e })), [merged, ...clash] = paths(said)
      const meets = (x: string, y: string) => x.startsWith(`${y}/`) || y.startsWith(`${x}/`), apart = theirs.filter((f) => clash.some((c) => c === f || meets(c, f)) || ours.some((o) => meets(o, f)))
      const index = path.join(at, `index-${randomBytes(6).toString("hex")}`), env = { GIT_INDEX_FILE: index }, good = theirs.filter((f) => !apart.includes(f))
      try {
        await git(["-C", at, "read-tree", mine], { ...how, env })
        const there = new Map(paths(await git(["-C", at, "ls-tree", "-r", "-z", merged!], { ...how, most: 256 << 20 })).map((l) => [l.slice(l.indexOf("\t") + 1), l.slice(0, l.indexOf("\t")).split(" ")] as const)), zero = "0".repeat(now.length)
        await git(["-C", at, "update-index", "-z", "--index-info"], { ...how, env, input: good.map((f) => { const e = there.get(f); return `${e ? `${e[0]} ${e[2]}` : `0 ${zero}`}\t${f}\0` }).join("") })
        return { tree: (await git(["-C", at, "write-tree"], { ...how, env })).trim(), apart }
      } finally { fs.rmSync(index, { force: true }); fs.rmSync(`${index}.lock`, { force: true }) }
    }
    let first: string | undefined
    const kept: string[] = []
    for (let tries = 0; ; tries++) {
      const mine = (await save(space, r, chat, how))!.now
      first ??= mine
      const clean = await git(["-C", at, "merge-tree", "--write-tree", "--name-only", "--no-messages", await since(mine), await since(now)], how).catch((e) => { if (e instanceof Failed && e.code === 1) return undefined; throw e })
      const { tree, apart } = clean === undefined ? await without(mine) : { tree: clean.trim().split("\n")[0]!, apart: [] }
      // With the other version behind it, so that this comes into the copy too.
      const to = (await git(["-C", at, "commit-tree", tree, "-p", mine, ...(apart.length ? ["-p", now] : []), "-m", "From the other computer"], { ...how, set: nobody })).trim()
      // A try that was cut short can have brought some of them already.
      const differ = async (a: string, b: string) => paths(await git(["-C", at, "diff", "--name-only", "--no-renames", "-z", a, b], how)), theirs = new Set(await differ(start, now)), files = (await differ(first, to)).filter((f) => theirs.has(f))
      const said = { files: files.slice(0, 20), more: Math.max(0, files.length - 20), apart: apart.slice(0, 20), restApart: Math.max(0, apart.length - 20) }
      if (!apart.length && await same(mine, to)) return { ...said, kept }
      try { await desks.ask(space, chat, { do: "take", was: mine, now: to, ...await handIn(at, space, chat, to, [mine], how) }, how.signal); return { ...said, kept } } catch (e) {
        const again = changing(e)
        if (!again) throw e
        kept.push(...again.kept)
        if (tries < 4) continue
        // Whoever asked tries again later, and hears what is here by now.
        const mine = (await save(space, r, chat, how))!.now, open = new Set(await differ(mine, to)), here = (await differ(first, mine)).filter((f) => theirs.has(f) && !open.has(f))
        return { late: true, files: here.slice(0, 20), more: Math.max(0, here.length - 20), kept }
      }
    }
  }

  const clear = (space: string, chat: string) => alone(`${space}/${chat}`, async () => {
    await desks.end(space, chat)
    const folder = jobOf(o.dir, space, chat)
    if (!fs.existsSync(folder)) return
    await forgetGrants(folder)
    await openUp(folder)
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
  /** Removes what is left of tasks and repositories that are gone. `all`: those that there are. */
  async function tidy(space: string, all: { id: string; chats: string[] }[], how: Signal): Promise<object> {
    const names = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []), stores = path.join(o.dir, "code", space), chats = new Set(all.flatMap((r) => r.chats))
    for (const job of names(path.join(o.dir, "jobs", space))) if (!chats.has(job) && fs.existsSync(copyOf(space, job).note)) await clear(space, job)
    for (const name of names(stores)) {
      const at = path.join(stores, name), r = all.find((x) => `${x.id}.git` === name)
      if (!r) { if (name.endsWith(".git")) await alone(at, async () => fs.rmSync(at, { recursive: true, force: true, maxRetries: 5 })); continue }
      for (const ref of (await git(["-C", at, "for-each-ref", "--format=%(refname)", "refs/tasks", "refs/in", "refs/with"], how)).split("\n").filter(Boolean)) if (!r.chats.includes(ref.split("/")[2]!)) await git(["-C", at, "update-ref", "-d", ref], how)
    }
    return {}
  }

  const doing: Doing = async (space, what, { signal, part: hand }) => {
    const w = object(what, "what"), how = { signal: AbortSignal.any([signal, closing.signal]) }
    running++
    home = list(w.home ?? [], "home", (n) => text(n, "network"))
    portion = w.portion === undefined ? usualPortion : parsePortion(w.portion)
    try {
      if (w.do === "tidy") return await tidy(space, list(w.repositories, "repositories", (x) => { const r = object(x, "repository"); return { id: isId(r.id) ? r.id : text(undefined, "id"), chats: list(r.chats, "chats", (c) => text(c, "chat")) } }), how)
      if (w.do === "look") return await look(w, how)
      if (w.do === "github") return await github(w, how)
      const r0 = object(w.repository, "repository"), r: Repository = { id: isId(r0.id) ? r0.id : text(undefined, "id"), base: branchOf(r0.base), files: list(r0.files ?? [], "files", (f) => text(f, "file")), ...(r0.folder ? { folder: text(r0.folder, "folder") } : { address: text(r0.address, "address") }) }
      if (w.do === "patch") return await patch(space, r, w, how, hand)
      if (w.do === "where") { const to = await pushesTo(r, how); return { to: to ? withoutSecrets(to) : null } }
      if (w.do === "bring") return await bring(space, r, w, how)
      if (w.do === "push") return await push(space, r, w, how)
      if (w.do === "pull") return await pull(space, r, w, how)
      if (w.do === "merge") return await merge(space, r, w, how)
      if (w.do === "known") return await known(space, r, w.chat, how)
      if (w.do === "pack") return await pack(space, r, w, how, hand)
      if (w.do === "part") return await part(space, r, w, how)
      if (w.do === "give") return await give(r, hand)
      const chat = isId(w.chat) ? w.chat : text(undefined, "chat")
      switch (w.do) {
        case "make": return await alone(`${space}/${chat}`, () => make(space, r, chat, w, how))
        case "save": return await save(space, r, chat, how) ?? null
        case "changes": return await changes(space, r, chat, how)
        case "update": return await update(space, r, chat, w, how)
        case "given": return given(space, chat, w)
        case "lay": return await alone(`${space}/${chat}/trip`, () => lay(space, r, chat, w, how))
        case "take": return await alone(`${space}/${chat}/trip`, () => bringBack(space, r, chat, w, how))
        case "compare": return await compare(space, r, chat, w, how)
        case "file": {
          const x = object(w.file, "file")
          if (!["read", "write", "edit", "search"].includes(x.do as string)) throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
          return await desks.ask(space, chat, x, how.signal)
        }
        // Only after all of it was taken over, which the server sees to.
        case "clear": await clear(space, chat); return {}
        default: throw new CantDo("This computer's Fenir is older than the server's, and doesn't know this")
      }
    } finally { running-- }
  }
  return { doing, clear, desks, busy: () => running > 0 || desks.busy(), async close(): Promise<void> { closing.abort(); await desks.close() } }
}
