// Works on the files of one job, inside its box, for the tools of a bot that codes. It
// gets one request a line and answers with one. All it can reach is what the box lets it,
// so nothing here has to keep anyone out. It uses nothing but Node and Git, since only
// this one file of Fenir's is open in there.
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { Readable } from "node:stream"
import { setTimeout as pause } from "node:timers/promises"

/** Said to the bot. Nothing was changed. */
class No extends Error {}
const work = process.cwd(), temporary = process.env.TMPDIR ?? process.env.TEMP!
const mostLines = 400, mostCharacters = 16_000, widest = 500, mostFound = 100, largest = 5_000_000

function git(args: string[], env: Record<string, string> = {}, ok: number[] = [0], from?: string): Promise<string> {
  return new Promise((done, fail) => {
    const child = execFile("git", ["-c", "core.quotePath=false", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd: work, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env }, maxBuffer: 64 << 20, windowsHide: true }, (e, out, err) => {
      const code = e ? (typeof e.code === "number" ? e.code : -1) : 0
      ok.includes(code) ? done(out) : fail(new No(err.trim().slice(-1000) || e!.message.slice(0, 1000)))
    })
    child.stdin!.on("error", () => {})
    if (from !== undefined) fs.createReadStream(from).pipe(child.stdin!)
  })
}
/** On Windows, "git" is a small program that starts the real one, which would go on when only the small one is ended. */
let real: Promise<string> | undefined
const program = (): Promise<string> => real ??= process.platform !== "win32" ? Promise.resolve("git") : git(["--exec-path"]).then((at) => path.join(at.trim(), "git.exe")).then((at) => (fs.existsSync(at) ? at : "git")).catch((e) => { real = undefined; throw e })
/** What ends a search that goes on, by the request's number. */
const ends = new Map<number, () => void>()
/** Each line, or whatever `end` ends, as it comes. There can be any number of them, each of any length. */
async function each(n: number, args: string[], end: string, take: (one: string) => void): Promise<void> {
  const file = await program()
  if (stopped.has(n)) throw new No("It was stopped.")
  return new Promise((done, fail) => {
    const child = spawn(file, ["-c", "core.quotePath=false", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], { cwd: work, stdio: ["ignore", "pipe", "pipe"], windowsHide: true })
    let rest = "", err = ""
    ends.set(n, () => { child.kill("SIGKILL"); child.stdout.destroy(); child.stderr.destroy() })
    child.stdout.setEncoding("utf8").on("data", (text: string) => {
      const [first, ...more] = text.split(end) as [string, ...string[]]
      rest += first
      for (const one of more) { if (rest) take(rest); rest = one }
    })
    child.stderr.on("data", (d) => { err = (err + d).slice(-1000) })
    child.on("error", fail).on("close", (code) => { ends.delete(n); if (rest) take(rest); code === 0 || code === 1 ? done() : fail(new No(err.trim() || "It was stopped.")) })
  })
}
function place(p: unknown): string {
  if (typeof p !== "string" || !p || p.includes("\0")) throw new No('"path" is a file in the repository, such as src/main.ts.')
  const at = path.resolve(work, p)
  if (at !== work && !at.startsWith(work + path.sep)) throw new No("Only files in the repository's folder can be reached.")
  return at
}
const cut = (line: string) => (line.length > widest ? `${line.slice(0, widest)}… (${line.length - widest} more characters)` : line)
const count = (text: string) => (text === "" ? 0 : text.split("\n").length - Number(text.endsWith("\n")))

function open(p: unknown): { at: string; text: string } {
  const at = place(p)
  let bytes: Buffer
  try {
    const s = fs.statSync(at)
    if (s.isDirectory()) throw new No("That is a folder. Search with files to see what is in it.")
    if (!s.isFile() || s.size > largest) throw new No(s.isFile() ? `It has ${s.size} bytes, which is too much for this. Use a command.` : "That isn't a file.")
    bytes = fs.readFileSync(at)
  } catch (e) { throw (e as NodeJS.ErrnoException).code === "ENOENT" ? new No("There is no such file.") : e }
  if (bytes.subarray(0, 8000).includes(0)) throw new No(`It isn't text. It has ${bytes.length} bytes.`)
  return { at, text: bytes.toString("utf8") }
}
/** Beside it first, so that a file is never half written. */
function save(at: string, text: string): void {
  let real = at, mode: number | undefined
  try { real = fs.realpathSync(at); mode = fs.statSync(real).mode } catch { fs.mkdirSync(path.dirname(at), { recursive: true }) }
  const beside = `${real}.fenir-${process.pid}`
  try { fs.writeFileSync(beside, text, mode === undefined ? {} : { mode }); fs.renameSync(beside, real) } catch (e) { fs.rmSync(beside, { force: true }); throw e }
}

type Asked = Record<string, unknown>
/** Files that are being handed over, by the number they were opened with. */
const handing = new Map<number, { fd: number; size: number }>()
/** Whether two files of the same size hold the same. */
function sameIn(one: string, other: string): boolean {
  const open: number[] = []
  try {
    for (const f of [one, other]) open.push(fs.openSync(f, "r"))
    const [a, b] = [Buffer.alloc(1 << 20), Buffer.alloc(1 << 20)]
    for (let n; (n = fs.readSync(open[0]!, a));) if (fs.readSync(open[1]!, b, 0, n, null) !== n || !a.subarray(0, n).equals(b.subarray(0, n))) return false
    return true
  } catch { return false } finally { for (const f of open) fs.closeSync(f) }
}
/** Which file it is and when it last changed, if it is there. Nobody can set the last of these times, so an edit always shows. */
const sameAs = (at: string): string | undefined => { const f = fs.lstatSync(at, { bigint: true, throwIfNoEntry: false }); return f && `${f.ino} ${f.size} ${f.mtimeNs} ${f.ctimeNs}` }
/** Where a copy of a repository says what Git leaves out only here. */
function excludes(): string | undefined {
  const info = path.join(work, ".git", "info")
  return fs.existsSync(info) && fs.realpathSync(info) === path.join(fs.realpathSync(work), ".git", "info") ? path.join(info, "exclude") : undefined
}
const hidden = "# Fenir put this here: "
/** Has Git leave out a file that Fenir put here, as long as it is as it came. */
function hide(name: string): void {
  const at = excludes()
  if (!at) return
  const list = fs.openSync(at, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW ?? 0))
  try { fs.writeSync(list, `\n${hidden}${JSON.stringify({ name, same: sameAs(path.join(work, name)) })}\n/${name.replace(/[\\*?[\] ]/g, "\\$&").replace(/[\r\n]/g, "?")}\n`) } finally { fs.closeSync(list) }
}
/** What was changed since, or is another file by now, is work like any other. */
function showChanged(): void {
  const at = excludes()
  if (!at || !fs.lstatSync(at, { throwIfNoEntry: false })?.isFile()) return
  const lines = fs.readFileSync(at, "utf8").split("\n"), left: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.startsWith(hidden)) try {
      const { name, same } = JSON.parse(lines[i]!.slice(hidden.length)) as { name: string; same: string }
      if (sameAs(path.join(work, name)) !== same) { i++; continue }
    } catch {} // somebody else wrote that
    left.push(lines[i]!)
  }
  if (left.length === lines.length) return
  const next = path.join(path.dirname(at), `exclude-${randomUUID()}`)
  try { fs.writeFileSync(next, left.join("\n"), { flag: "wx" }); fs.renameSync(next, at) } finally { fs.rmSync(next, { force: true }) }
}
/** What came in as a file of commits. */
async function fetched(name: unknown): Promise<void> {
  const file = path.join(temporary, String(name))
  try { await git(["fetch", "-q", "--no-tags", "--no-write-fetch-head", file, "+refs/out/*:refs/fenir/in/*"]) } finally { fs.rmSync(file, { force: true }) }
}
const does: Record<string, (x: Asked) => unknown> = {
  read(x) {
    const { text } = open(x.path), all = text.split("\n"), total = count(text), from = Math.max(1, Number(x.from) || 1), most = Math.min(mostLines, Math.max(1, Number(x.lines) || mostLines))
    if (from > total && total > 0) throw new No(`It has ${total} lines.`)
    const some: string[] = [], at = Math.max(1, Number(x.character) || 1) - 1
    let next: number | undefined
    for (let i = from, size = 0; i < from + most && i <= total; i++) {
      const whole = all[i - 1]!.replace(/\r$/, "").slice(i === from ? at : 0)
      if ((size += whole.length) > mostCharacters && some.length) break
      some.push(`${i}\t${whole.slice(0, mostCharacters)}`)
      if (whole.length > mostCharacters) { next = at + mostCharacters + 1; break }
    }
    return { text: some.join("\n"), from, to: from + some.length - 1, total, ...(next ? { next } : {}) }
  },
  write(x) {
    if (typeof x.text !== "string") throw new No('"text" is what the file is to hold.')
    const at = place(x.path), was = fs.existsSync(at) ? open(x.path).text : undefined
    save(at, x.text)
    return { was: was === undefined ? null : count(was), now: count(x.text) }
  },
  edit(x) {
    const { at, text } = open(x.path)
    let { old, new: now } = x as { old: string; new: string }
    if (typeof old !== "string" || !old || typeof now !== "string") throw new No('"old" is the text that is there, and "new" what comes in its place.')
    if (!text.includes(old) && text.includes("\r\n")) [old, now] = [old, now].map((s) => s.replace(/\r?\n/g, "\r\n")) as [string, string]
    const parts = text.split(old), times = parts.length - 1
    if (!times) throw new No('"old" isn\'t in the file like that. Read it again, and copy it exactly, spaces too, without the line numbers.')
    if (times > 1 && x.all !== true) throw new No(`"old" is there ${times} times. Give more of what is around it, or say "all".`)
    if (old === now) throw new No('"old" and "new" are the same.')
    save(at, parts.join(now))
    return { times, removed: count(old) * times, added: count(now) * times, line: count(parts[0]!) + Number(parts[0]!.endsWith("\n") || !parts[0]) }
  },
  /** Opens a file that the person gets. Commands can change the folder at any moment, but what is opened here is never more than they could read themselves. */
  hand(x) {
    const said = JSON.stringify(String(x.path).slice(0, 200)), none = new No(`There is no file ${said} in this chat's folder`), at = path.resolve(work, String(x.path))
    let fd: number
    try {
      if (!fs.realpathSync.native(at).startsWith(fs.realpathSync.native(work) + path.sep)) throw none
      if (fs.statSync(at).isDirectory()) throw new No(`${said} is a folder. Pack it into one file first`)
      fd = fs.openSync(at, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0)) // a pipe would wait for someone to write into it
    } catch (e) { throw e instanceof No ? e : none }
    try {
      const is = fs.fstatSync(fd)
      if (!is.isFile()) throw none
      if (is.nlink !== 1) throw new No(`${said} is in more than one place on this computer. Make a copy of it, and give that`)
      handing.set(Number(x.n), { fd, size: is.size })
      return { id: x.n, size: is.size }
    } catch (e) { fs.closeSync(fd); throw e }
  },
  /** The next part of it. */
  piece(x) {
    const f = handing.get(Number(x.id))
    if (!f) throw new No("It isn't open any more")
    const part = Buffer.alloc(Math.min(1 << 20, Math.max(0, f.size - Number(x.from))))
    return { bytes: part.toString("base64", 0, fs.readSync(f.fd, part, 0, part.length, Number(x.from))) }
  },
  handed(x) { const f = handing.get(Number(x.id)); handing.delete(Number(x.id)); if (f) fs.closeSync(f.fd); return {} },
  /** One part of a file that its person gave the bot. With the last one it gets its place, never that of another file. Gives how it is called here, and whether it was here already. */
  bring(x) {
    const from = path.join(temporary, String(x.file)), repository = excludes(), aside = path.join(repository ? path.join(work, ".git") : work, `.fenir-coming-${randomUUID()}`), name = String(x.name)
    if (x.end === true) { fs.rmSync(from, { force: true }); return {} }
    fs.writeFileSync(from, Buffer.from(String(x.bytes), "base64"), { flag: x.from === 0 ? "wx" : "a" })
    const size = fs.statSync(from).size
    if (size !== x.size) return { size }
    let made = false
    try {
      const { name: first, ext } = path.parse(name)
      for (let i = 1; ; i++) {
        const as = i === 1 ? name : `${first} (${i})${ext}`, at = path.join(work, as), there = fs.lstatSync(at, { throwIfNoEntry: false })
        if (there) { if (there.isFile() && there.size === size && sameIn(from, at)) return { name: as, had: true }; continue }
        // All of it or nothing has that name, also if this ends in between. What is left then stays until the folder is
        // cleared, since nothing could say for sure that it isn't somebody's by now. In a repository it is never work.
        fs.closeSync(fs.openSync(aside, "wx"))
        made = true
        fs.copyFileSync(from, aside)
        try { fs.linkSync(aside, at) } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "EEXIST") throw e
          if (fs.lstatSync(at, { throwIfNoEntry: false })) throw e
          fs.renameSync(aside, at) // a disk without links
        }
        fs.rmSync(aside, { force: true })
        if (repository) hide(as) // it isn't the bot's work, and must not be sent along with that
        return { name: as, had: false }
      }
    } finally { for (const f of made ? [from, aside] : [from]) fs.rmSync(f, { force: true }) }
  },
  async search(x) {
    const files = typeof x.files === "string" && x.files ? [`:(glob)${x.files.includes("/") ? x.files : `**/${x.files}`}`] : []
    if (typeof x.text !== "string" || !x.text) {
      const names = new Set<string>()
      await each(Number(x.n), ["ls-files", "-z", "-co", "--exclude-standard", "--", ...files], "\0", (name) => names.add(name))
      const all = [...names].sort()
      return { text: all.slice(0, 200).join("\n"), found: all.length, shown: Math.min(200, all.length) }
    }
    const some: string[] = []
    let found = 0
    await each(Number(x.n), ["grep", "-nIE", "--untracked", "-e", x.text, "--", ...files], "\n", (one) => { if (++found <= mostFound) some.push(cut(one.replace(/\r$/, ""))) })
    return { text: some.join("\n"), found, shown: some.length }
  },

  /** A new copy has no files yet. Whatever wasn't committed in the one before comes back as that. */
  async begin(x) {
    const { branch, head, now } = x as Record<string, string>
    await git(["checkout", "-q", "-f", "-B", branch!, now!])
    if (now !== head) await git(["reset", "-q", "--mixed", head!])
    return {}
  },
  /** Puts all there is, committed or not, into one file that is taken out of here. Nothing changes for whoever works here. */
  async save(x) {
    const head = (await git(["rev-parse", "HEAD"])).trim(), index = path.join(temporary, `${x.file}.index`), at = (await git(["rev-parse", "--git-path", "index"])).trim(), env = { GIT_INDEX_FILE: index }
    let now = head
    showChanged()
    try {
      if (fs.existsSync(path.resolve(work, at))) fs.copyFileSync(path.resolve(work, at), index)
      // A file that goes or changes while Git reads it makes all of it fail, though there is nothing wrong.
      for (let tries = 0; ; tries++) try { await git(["add", "-A"], env); break } catch (e) { if (tries >= 50 || !/No such file|unable to (stat|index)|failed to insert|unstable|changed|short read|adding files failed|lock/i.test((e as Error).message)) throw e; await pause(Math.min(200, 10 * (tries + 1))) }
      const tree = (await git(["write-tree"], env)).trim()
      // The same work has the same name each time, since what someone allows is for exactly one state.
      const when = `${(await git(["log", "-1", "--format=%ct", head])).trim()} +0000`
      if (tree !== (await git(["rev-parse", "HEAD^{tree}"])).trim()) now = (await git(["commit-tree", tree, "-p", head, "-m", String(x.words)], { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when })).trim()
    } finally { fs.rmSync(index, { force: true }); fs.rmSync(`${index}.lock`, { force: true }) }
    await git(["update-ref", "refs/fenir/head", head])
    await git(["update-ref", "refs/fenir/now", now])
    const known: string[] = []
    for (const id of x.known as string[]) if (await git(["cat-file", "-e", `${id}^{commit}`]).then(() => true, () => false)) known.push(id)
    const news = Number((await git(["rev-list", "--count", head, now, "--not", ...known])).trim()) > 0
    if (news) await git(["bundle", "create", "-q", path.join(temporary, String(x.file)), "refs/fenir/head", "refs/fenir/now", "--not", ...known])
    return { head, now, file: news }
  },
  /** A file that the person wants to have in here, though it isn't in Git. */
  put(x) { const at = place(x.path); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, Buffer.from(x.bytes as string, "base64")); return {} },
  /** One more part of a file that comes in here. */
  add(x) { fs.appendFileSync(path.join(temporary, String(x.file)), Buffer.from(x.bytes as string, "base64")); return {} },
  /** Exactly this state, without whatever else a command left, apart from what Git ignores. For a copy on another computer than the task's own. */
  async lay(x) {
    if (x.file) await fetched(x.file)
    await git(["checkout", "-q", "-f", "--detach", String(x.commit)])
    await git(["clean", "-q", "-f", "-d"])
    return {}
  },
  /** What was changed on another computer, if those files are still as they `was`. Others may change meanwhile, as under a command that runs. Only files change, nothing is committed. */
  async take(x) {
    if (x.file) await fetched(x.file)
    const own = `take-${randomUUID()}`, just = () => new No("It was changed just now.")
    const all = (await git(["diff", "--name-status", "--no-renames", "-z", String(x.was), String(x.now)])).split("\0"), files: string[] = [], come = new Set<string>()
    for (let i = 0; i + 1 < all.length; i += 2) { files.push(all[i + 1]!); if (all[i] !== "D") come.add(all[i + 1]!) }
    // What each file is before all of them are looked at, so that one changed after that is noticed when it is taken away.
    const none = /^(ENOENT|ENOTDIR|EEXIST|ENOTEMPTY|EBUSY|EPERM|EACCES)$/, tried = <T,>(f: () => T): T => { try { return f() } catch (e) { throw none.test((e as NodeJS.ErrnoException).code ?? "") ? just() : e } }
    const is = (at: string) => { try { const f = fs.lstatSync(at, { bigint: true }); return { folder: f.isDirectory(), same: `${f.ino} ${f.size} ${f.mtimeNs} ${f.mode}` } } catch (e) { if (/^(ENOENT|ENOTDIR)$/.test((e as NodeJS.ErrnoException).code!)) return undefined; throw e } }, before = new Map(files.map((f) => { const at = is(path.join(work, f)); return [f, at?.folder ? undefined : at?.same] })) // a folder has to be gone by then
    const { now } = await does.save!({ file: `${own}.now`, known: [x.was], words: "What wasn't committed yet" }) as { now: string }
    fs.rmSync(path.join(temporary, `${own}.now`), { force: true })
    const meanwhile = (await git(["diff", "--name-only", "--no-renames", "-z", String(x.was), now])).split("\0").filter(Boolean)
    // A folder there can be a file here by now, so what lies in one counts too.
    if (files.some((f) => meanwhile.some((m) => m === f || m.startsWith(`${f}/`) || f.startsWith(`${m}/`)))) throw just()
    // Beside the work, and on the same disk, so that each comes and goes in one step.
    const aside = path.resolve(work, (await git(["rev-parse", "--git-path", own])).trim()), index = path.join(temporary, `${own}.index`), names = path.join(temporary, `${own}.names`), old = path.join(aside, "old")
    /** In one step, and never over something that is there. */
    const put = (from: string, to: string) => tried(() => {
      fs.mkdirSync(path.dirname(to), { recursive: true })
      if (fs.lstatSync(from).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to)
      else try { fs.linkSync(from, to) } catch (e) { if (/^(EEXIST|ENOENT|ENOTDIR)$/.test((e as NodeJS.ErrnoException).code ?? "")) throw e; fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL) } // some disks have no links
      fs.rmSync(from, { force: true })
    })
    fs.mkdirSync(path.join(aside, "new"), { recursive: true })
    try {
      if (come.size) {
        fs.writeFileSync(names, [...come].map((f) => `${f}\0`).join(""))
        await git(["read-tree", String(x.now)], { GIT_INDEX_FILE: index })
        await git(["checkout-index", "-q", "-z", "--stdin", `--prefix=${path.relative(work, path.join(aside, "new")).split(path.sep).join("/")}/`], { GIT_INDEX_FILE: index }, [0], names)
      }
      // First what goes, since a file can come where a folder was.
      for (const f of [...files.filter((f) => !come.has(f)), ...come]) {
        const at = path.join(work, f), there = is(at), comes = come.has(f)
        // The place of another repository has no file to bring, and what is in there isn't this one's.
        if (comes ? !is(path.join(aside, "new", f)) : there?.folder) continue
        if (there?.folder) throw new No(`${f} is a folder here with other files in it.`)
        if (there?.same !== before.get(f)) throw just()
        if (there) tried(() => fs.renameSync(at, old))
        /** What was taken away is back, unless something newer is there. If that was changed too, it lies beside it. */
        const back = () => { if (!is(old)) return; const changed = is(old)!.same !== there?.same; try { put(old, at) } catch { if (changed) try { put(old, `${at}.${own}`) } catch { const kept = `${aside}.kept`; fs.renameSync(old, kept); throw new No(`${f} was changed just now, and its folder went. That version is kept as ${path.relative(work, kept)}.`) } } }
        try {
          if (is(old)?.same !== there?.same) throw just()
          if (comes) put(path.join(aside, "new", f), at)
        } catch (e) { back(); throw e }
        // Whoever had it open could still write until now.
        if (is(old)?.same !== there?.same) { back(); throw just() }
        fs.rmSync(old, { force: true })
        if (!comes) for (let up = path.dirname(at); up !== work; up = path.dirname(up)) try { fs.rmdirSync(up) } catch { break }
      }
    } finally { for (const f of [index, `${index}.lock`, names]) fs.rmSync(f, { force: true }); fs.rmSync(aside, { recursive: true, force: true }) }
    return { files: files.slice(0, 20), more: Math.max(0, files.length - 20) }
  },
  /** The newest state of the branch that this one began from, and of other tasks, as a file that was put here. */
  async update(x) {
    const file = path.join(temporary, String(x.file))
    try { await git(["fetch", "-q", "--no-write-fetch-head", file, "+refs/base/*:refs/remotes/origin/*", `+${x.refs}/*:refs/remotes/*`]) } finally { fs.rmSync(file, { force: true }) }
    const behind = async (name: string) => Number((await git(["rev-list", "--count", `HEAD..refs/remotes/${name}`])).trim())
    // What was all here before isn't in the file.
    return { behind: await behind(`origin/${x.base}`), also: await Promise.all((x.also as string[]).map((name) => behind(name).catch(() => 0))) }
  },
}

/** What is added to a file, until a zero ends it, or it is gone. */
async function* follow(file: string): AsyncGenerator<Buffer> {
  const from = fs.openSync(file, "r"), some = Buffer.alloc(1 << 16)
  for (let at = 0, quiet = 0; ;) {
    const n = fs.readSync(from, some, 0, some.length, at)
    if (!n) {
      if (++quiet % 100 === 0 && !fs.existsSync(file)) return
      await pause(Math.min(100, 5 + quiet))
      continue
    }
    at += n
    quiet = 0
    const end = some.subarray(0, n).indexOf(0)
    yield Buffer.from(some.subarray(0, end < 0 ? n : end))
    if (end >= 0) return
  }
}
let line = Promise.resolve()
const stopped = new Set<number>()
createInterface({ input: process.argv[2] ? Readable.from(follow(process.argv[2])) : process.stdin }).on("line", (l) => {
  const x = JSON.parse(l) as Asked & { n: number; do: string }
  // Nobody waits for it any more. Only a search ends then, since all else has to be whole.
  if (x.do === "stop") { stopped.add(x.n); ends.get(x.n)?.(); return }
  // One after the other: two edits of one file must not cross.
  line = line.then(async () => {
    let said: object
    if (stopped.has(x.n) && x.do === "search") said = { none: "It was stopped." }
    else try { said = { result: await does[x.do]!(x) } } catch (e) { said = e instanceof No ? { none: e.message } : { none: `That didn't work: ${(e as Error).message}` } }
    stopped.delete(x.n)
    process.stdout.write(`${JSON.stringify({ n: x.n, ...said })}\n`)
  })
}).on("close", () => { void line.then(() => process.exit(0)) })
process.stdout.write('{"n":0}\n')
