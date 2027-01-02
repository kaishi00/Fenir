// What happens to a repository on Fenir's computer: copies for tasks, what comes out of them, and what goes back.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { setTimeout as pause } from "node:timers/promises"
import { CantDo, NoBox } from "../src/asks.ts"
import { addressOf, onGithub, openCode, take } from "../src/code.ts"
import { git } from "../src/git.ts"
import { openJobs } from "../src/jobs.ts"
import { openRecords } from "../src/records.ts"
import { folder, homeFolder, until, windows } from "./helpers.ts"

const signal = new AbortController().signal
const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Ana", "-c", "user.email=ana@example.org", "-c", "commit.gpgSign=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
type Any = any // eslint-disable-line

/** Ana's folder with a small repository, and a runner. */
function kitchen(t: TestContext, o: { shared?: boolean } = {}) {
  const at = path.join(homeFolder(t), "kitchen"), dir = path.join(homeFolder(t), "runner"), marks = homeFolder(t)
  fs.mkdirSync(path.join(at, "src"), { recursive: true })
  fs.mkdirSync(dir)
  g(at, "init", "-q", "-b", "main")
  g(at, "config", "user.name", "Ana")
  g(at, "config", "user.email", "ana@example.org")
  fs.writeFileSync(path.join(at, "src", "tea.txt"), "one\ntwo\nthree\n")
  fs.writeFileSync(path.join(at, ".gitignore"), "ignored\n")
  fs.writeFileSync(path.join(at, ".env"), "KEY=1\n")
  g(at, "add", "src", ".gitignore")
  g(at, "commit", "-q", "-m", "Begin")
  const code = openCode({ dir, idleMs: 60_000, pauseMs: 5, ...o }), repository = { id: "r1", folder: at, base: "main", files: [".env"] }
  t.after(() => code.close())
  const run = (what: object, until = signal) => code.doing("s-ana", { repository, ...what }, { signal: until, part: async () => {} }) as Promise<Any>
  const h = {
    at, dir, marks, run, repository, code,
    make: (chat: string, nr = 1, begin = "new") => run({ do: "make", chat, nr, branch: `fenir/${chat}`, begin }),
    file: (chat: string, x: object, until?: AbortSignal) => run({ do: "file", chat, file: x }, until),
    work: (chat: string) => path.join(dir, "jobs", "s-ana", chat, "work"),
  }
  return h
}
/** Git on Windows ends lines in its own way, if it is set up like that. */
const textOf = (file: string) => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n")
const refuses = (x: Promise<unknown>, why: RegExp) => assert.rejects(x, (e: Error) => { assert.ok(e instanceof CantDo, `${e}`); assert.match(e.message, why); return true })

describe("a repository on Fenir's computer", () => {
  test("is looked at before it is added", { tags: ["code.repository"] }, async (t) => {
    const h = kitchen(t)
    assert.deepEqual(await h.run({ do: "look", folder: path.join(h.at, "src") }), { folder: fs.realpathSync.native(h.at), base: "main", name: "kitchen", remote: null })
    await refuses(h.run({ do: "look", folder: h.marks }), /no Git repository/)
    await refuses(h.run({ do: "look", folder: "kitchen" }), /whole path/)
    for (const own of [h.dir, path.join(h.dir, "jobs", "nowhere"), `${h.dir}${path.sep}jobs${path.sep}..`]) assert.deepEqual(await h.run({ do: "look", folder: own }), { own: true }, own)
    await refuses(h.run({ do: "look", folder: h.at, base: "other" }), /no branch "other"/)
    await refuses(openCode({ dir: h.dir, shared: true }).doing("s-ben", { do: "look", folder: h.at }, { signal, part: async () => {} }), /Only Fenir's owner/)
  })

  test("only addresses that Git reaches over the network count as one", { tags: ["code.repository"] }, () => {
    for (const x of ["https://github.com/a/b", "git@github.com:a/b.git", "ssh://git@host/a"]) addressOf(x)
    for (const x of ["ext::sh -c touch%20x", "file:///etc", "/etc", "--upload-pack=x", "-u@host:x", "http://github.com/a/b", "https://-x", "a@b:-x", "git://x/y"]) assert.throws(() => addressOf(x), CantDo, x)
    assert.deepEqual(["https://github.com/a/b.git", "git@github.com:a/b", "https://x@github.com/a/b/", "https://example.org/a/b"].map(onGithub), ["a/b", "a/b", "a/b", undefined])
  })
})

describe("a task's copy", () => {
  test("goes with a deleted chat, also while something works in it, and the others stay", { tags: ["code.copy"] }, async (t) => {
    const h = kitchen(t), jobs = openJobs({ dir: h.dir, records: openRecords(path.join(h.dir, "records")), clear: h.code.clear }), ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"] as const
    for (const id of ids) { await h.make(id); await h.file(id, { do: "write", path: "cup.txt", text: "cup\n" }) }
    fs.mkdirSync(path.join(h.work(ids[0]), "shut"), { mode: 0o000 })
    await jobs.doing("s-ana", { do: "drop", job: ids[0] }, { signal, part: async () => {} })
    assert.deepEqual(fs.readdirSync(path.join(h.dir, "jobs", "s-ana")), [ids[1]])
    assert.match((await h.file(ids[1], { do: "read", path: "cup.txt" })).text, /cup/)
  })

  test("keeps a file of the person out of what is saved, until somebody changes it or puts another in its place", { tags: ["code.copy", "file.take"] }, async (t) => {
    const h = kitchen(t), id = "t1", none = { open: () => [], all: () => [] } as unknown as Parameters<typeof openJobs>[0]["records"]
    const { doing } = openJobs({ dir: h.dir, records: none, desks: { ask: async () => { throw new NoBox("There is none here") }, keep: () => () => {} } })
    await h.make(id)
    const give = (name: string) => doing("s-ana", { do: "take", job: id, file: "f1", name, size: 3, from: 0, bytes: Buffer.from("old").toString("base64") }, { signal, part: async () => {} }), at = (name: string) => path.join(h.work(id), name)
    const saved = async () => { const { now } = await h.run({ do: "save", chat: id }); return g(h.work(id), "ls-tree", "--name-only", "-r", now).split("\n").filter((f) => /^(\.fenir|[a-d]\b)/.test(f)) }
    for (const name of ["a 1.csv", "b.csv", "c.csv"]) await give(name)
    fs.writeFileSync(at(".fenir-coming-notes"), "mine")
    assert.deepEqual(await saved(), [".fenir-coming-notes"])
    const { atime, mtime } = fs.statSync(at("a 1.csv"))
    await pause(20)
    fs.writeFileSync(at("a 1.csv"), "new") // as large as before, and it says that it is as old
    fs.utimesSync(at("a 1.csv"), atime, mtime)
    fs.rmSync(at("b.csv"))
    await saved()
    fs.writeFileSync(at("b.csv"), "its own")
    assert.deepEqual(await saved(), [".fenir-coming-notes", "a 1.csv", "b.csv"])
  })
  test("is made again as it was saved after its files were cleared", { tags: ["code.copy"] }, async (t) => {
    const h = kitchen(t), jobs = openJobs({ dir: h.dir, records: openRecords(path.join(h.dir, "records")), clear: h.code.clear }), id = "11111111-1111-4111-8111-111111111111"
    await h.make(id)
    await h.file(id, { do: "write", path: "cup.txt", text: "cup\n" })
    await h.run({ do: "save", chat: id })
    await jobs.doing("s-ana", { do: "clear", job: id }, { signal, part: async () => {} })
    assert.ok(!fs.existsSync(h.work(id)))
    await h.make(id, 2, "saved")
    assert.match((await h.file(id, { do: "read", path: "cup.txt" })).text, /cup/)
    assert.equal(textOf(path.join(h.work(id), "src", "tea.txt")), "one\ntwo\nthree\n")
  })

  test("two tasks change one repository at once, and the person's folder stays as it is", { tags: ["code.copy"] }, async (t) => {
    const h = kitchen(t)
    await Promise.all([h.make("t1"), h.make("t2")])
    assert.equal(g(h.work("t1"), "branch", "--show-current"), "fenir/t1")
    assert.equal(fs.readFileSync(path.join(h.work("t1"), ".env"), "utf8"), "KEY=1\n")
    assert.equal(g(h.work("t1"), "log", "-1", "--format=%an %s"), "Ana Begin")
    assert.equal(g(h.work("t1"), "config", "user.email"), "ana@example.org")
    assert.deepEqual(await h.file("t1", { do: "edit", path: "src/tea.txt", old: "two\n", new: "TWO\n2b\n" }), { times: 1, removed: 1, added: 2, line: 2 })
    await h.file("t2", { do: "write", path: "new/cup.txt", text: "cup\n" })
    assert.deepEqual((await h.run({ do: "changes", chat: "t1" })).files, [{ path: "src/tea.txt", how: "changed", added: 2, removed: 1 }])
    const two = await h.run({ do: "changes", chat: "t2" })
    assert.deepEqual([two.files, two.commits, two.loose], [[{ path: "new/cup.txt", how: "added", added: 1, removed: 0 }], [], true])
    assert.match((await h.run({ do: "patch", now: two.now, path: "new/cup.txt" })).patch, /\+cup/)
    assert.equal(g(h.at, "status", "--porcelain"), "?? .env")
    assert.equal(textOf(path.join(h.at, "src", "tea.txt")), "one\ntwo\nthree\n")
    // Made once only.
    const before = fs.statSync(h.work("t1")).ino
    await h.make("t1")
    assert.equal(fs.statSync(h.work("t1")).ino, before)
  })

  test("the tools read, search, write and change its files, and nothing else", { tags: ["code.files"] }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    assert.deepEqual(await h.file("t1", { do: "read", path: "src/tea.txt", from: 2, lines: 1 }), { text: "2\ttwo", from: 2, to: 2, total: 3 })
    assert.deepEqual(await h.file("t1", { do: "search", text: "t(wo|en)" }), { text: "src/tea.txt:2:two", found: 1, shown: 1 })
    assert.deepEqual(await h.file("t1", { do: "search", files: "*.txt" }), { text: "src/tea.txt", found: 1, shown: 1 })
    await refuses(h.file("t1", { do: "read", path: "../copy.json" }), /Only files in the repository/)
    await refuses(h.file("t1", { do: "read", path: "src" }), /a folder/)
    await refuses(h.file("t1", { do: "read", path: "nothing" }), /no such file/)
    await refuses(h.file("t1", { do: "edit", path: "src/tea.txt", old: "e\n", new: "" }), /there 2 times/)
    await refuses(h.file("t1", { do: "edit", path: "src/tea.txt", old: "four", new: "" }), /isn't in the file/)
    // A link that leads out of the copy finds the box's wall.
    fs.symlinkSync(path.join(h.at, "src", "tea.txt"), path.join(h.work("t1"), "way-out"))
    fs.symlinkSync(h.dir, path.join(h.work("t1"), "runner"))
    await h.file("t1", { do: "write", path: "way-out", text: "x" }).catch(() => {})
    fs.writeFileSync(path.join(h.dir, "identity.json"), "{}")
    // On Windows a job may read what is beside its own folder, and change nothing there.
    for (const file of ["identity.json", ...(windows ? [] : ["jobs/s-ana/t1/copy.json"])]) await refuses(h.file("t1", { do: "read", path: `runner/${file}` }), /no such file|didn't work/)
    await h.file("t1", { do: "write", path: "runner/jobs/s-ana/t1/copy.json", text: "x" }).catch(() => {})
    assert.notEqual(fs.readFileSync(path.join(h.dir, "jobs", "s-ana", "t1", "copy.json"), "utf8"), "x")
    assert.equal(textOf(path.join(h.at, "src", "tea.txt")), "one\ntwo\nthree\n")
  })

  test("one that was cleared comes back with all its changes, committed or not", { tags: ["code.rebuilt"] }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    await h.file("t1", { do: "write", path: "a.txt", text: "a\n" })
    g(h.work("t1"), "add", "a.txt")
    g(h.work("t1"), "commit", "-q", "-m", "Add a")
    await h.file("t1", { do: "write", path: "b.txt", text: "b\n" })
    const { now } = await h.run({ do: "save", chat: "t1" })
    await h.run({ do: "clear", chat: "t1" })
    assert.ok(!fs.existsSync(h.work("t1")))
    assert.equal((await h.run({ do: "changes", chat: "t1" })).now, now, "they can still be seen")
    await h.make("t1", 2, "saved")
    assert.equal(g(h.work("t1"), "log", "-1", "--format=%s"), "Add a")
    assert.equal(g(h.work("t1"), "status", "--porcelain"), "?? b.txt")
  })

  test("what is planted in a copy never runs outside it", { tags: ["code.planted"] }, async (t) => {
    const h = kitchen(t), mark = path.join(h.marks, "ran"), run = `touch '${mark}' 2>/dev/null || true`
    await h.make("t1")
    const work = h.work("t1"), hooks = path.join(work, ".git", "hooks")
    fs.mkdirSync(hooks, { recursive: true })
    for (const name of ["post-checkout", "pre-commit", "post-merge", "pre-push", "reference-transaction", "post-index-change", "fsmonitor"]) fs.writeFileSync(path.join(hooks, name), `#!/bin/sh\n${run}\n`, { mode: 0o755 })
    g(work, "config", "core.fsmonitor", path.join(hooks, "fsmonitor"))
    g(work, "config", "diff.x.textconv", `${run};cat`)
    g(work, "config", "filter.x.clean", `${run};cat`)
    g(work, "config", "filter.x.smudge", `${run};cat`)
    g(work, "config", "core.sshCommand", run)
    // The person's own folder runs hooks from a folder in the repository, as some tools set it up.
    g(h.at, "config", "core.hooksPath", ".hooks")
    fs.rmSync(mark, { force: true })
    await h.file("t1", { do: "write", path: ".gitattributes", text: "* filter=x diff=x\n" })
    await h.file("t1", { do: "write", path: "src/tea.txt", text: "changed\n" })
    for (const name of ["post-merge", "post-checkout"]) { await h.file("t1", { do: "write", path: `.hooks/${name}`, text: `#!/bin/sh\n${run}\n` }); fs.chmodSync(path.join(work, ".hooks", name), 0o755) }
    const all = await h.run({ do: "changes", chat: "t1" })
    assert.equal(all.files.length, 4)
    await h.run({ do: "patch", now: all.now })
    assert.deepEqual(await h.run({ do: "bring", now: all.now, branch: "fenir/t1", title: "Tea" }), { into: "main" })
    assert.equal(textOf(path.join(h.at, "src", "tea.txt")), "changed\n")
    await h.run({ do: "clear", chat: "t1" })
    assert.ok(!fs.existsSync(mark))
    // With a program of the person's own that Git would hand the files to, only the branch comes in.
    g(h.at, "config", "filter.x.smudge", `${run};cat`)
    await h.make("t2")
    await h.file("t2", { do: "write", path: "src/tea.txt", text: "again\n" })
    const { now } = await h.run({ do: "changes", chat: "t2" })
    assert.equal((await h.run({ do: "bring", now, branch: "fenir/t2", title: "Tea" })).into, "fenir/t2")
    assert.ok(!fs.existsSync(mark))
  })

  test("a file in place of its changes that leads elsewhere is not taken over", { tags: ["code.planted"] }, (t) => {
    const at = folder(t), to = path.join(at, "to")
    fs.writeFileSync(path.join(at, "secret"), "secret")
    fs.symlinkSync(path.join(at, "secret"), path.join(at, "link"))
    if (!windows) execFileSync("mkfifo", [path.join(at, "pipe")])
    for (const name of windows ? ["link"] : ["link", "pipe"]) assert.throws(() => take(path.join(at, name), to), name)
    assert.ok(!fs.existsSync(to))
    take(path.join(at, "secret"), to)
    assert.equal(fs.readFileSync(to, "utf8"), "secret")
  })
})

describe("what a task made", () => {
  test("comes into the person's folder on top of what happened there meanwhile", { tags: ["code.good"] }, async (t) => {
    const h = kitchen(t)
    await Promise.all([h.make("t1"), h.make("t2"), h.make("t3")])
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    await h.file("t2", { do: "write", path: "two.txt", text: "2\n" })
    await h.file("t3", { do: "write", path: "one.txt", text: "other\n" })
    const bring = async (chat: string) => h.run({ do: "bring", now: (await h.run({ do: "save", chat })).now, branch: `fenir/${chat}`, title: `Task ${chat}` })
    assert.deepEqual(await bring("t1"), { into: "main" })
    assert.deepEqual(await bring("t2"), { into: "main" })
    const tip = g(h.at, "rev-parse", "HEAD")
    assert.deepEqual(await bring("t2"), { into: "main" }, "again changes nothing")
    assert.equal(g(h.at, "rev-parse", "HEAD"), tip)
    assert.deepEqual(["one.txt", "two.txt"].map((f) => textOf(path.join(h.at, f))), ["1\n", "2\n"])
    await refuses(bring("t3"), /changed meanwhile in the same places/)
    // It takes in the newest state, and then it goes.
    assert.ok((await h.run({ do: "update", chat: "t3" })).behind > 0)
    fs.rmSync(path.join(h.work("t3"), "one.txt"))
    g(h.work("t3"), "merge", "-q", "origin/main")
    await h.file("t3", { do: "write", path: "one.txt", text: "both\n" })
    assert.deepEqual((await h.run({ do: "changes", chat: "t3" })).files, [{ path: "one.txt", how: "changed", added: 1, removed: 1 }])
    // Unsaved work of the person is never overwritten.
    fs.writeFileSync(path.join(h.at, "one.txt"), "mine\n")
    await refuses(bring("t3"), /aren't committed there/)
    assert.equal(textOf(path.join(h.at, "one.txt")), "mine\n")
    g(h.at, "checkout", "-q", "one.txt")
    await bring("t3")
    assert.equal(textOf(path.join(h.at, "one.txt")), "both\n")
  })

  test("where only the branch comes in, what the person did on it stays", { tags: ["code.good"] }, async (t) => {
    const h = kitchen(t), branch = "fenir/t1", bring = async () => h.run({ do: "bring", now: (await h.run({ do: "save", chat: "t1" })).now, branch, title: "One" })
    g(h.at, "config", "filter.mine.smudge", "cat")
    await h.make("t1")
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    assert.equal((await bring()).into, branch)
    await h.file("t1", { do: "write", path: "one.txt", text: "2\n" })
    assert.equal((await bring()).into, branch, "what Fenir put there is replaced")
    assert.equal(g(h.at, "show", `${branch}:one.txt`), "2")
    // One that couldn't be brought in, because the branch is open elsewhere, can be later.
    g(h.at, "worktree", "add", "-q", path.join(h.at, "..", "beside"), branch)
    await h.file("t1", { do: "write", path: "one.txt", text: "2b\n" })
    await refuses(bring(), /./)
    g(h.at, "worktree", "remove", path.join(h.at, "..", "beside"))
    await h.file("t1", { do: "write", path: "one.txt", text: "2c\n" })
    assert.equal((await bring()).into, branch)
    g(h.at, "checkout", "-q", branch)
    g(h.at, "commit", "-q", "--allow-empty", "-m", "Mine")
    g(h.at, "checkout", "-q", "main")
    const mine = g(h.at, "rev-parse", branch)
    await h.file("t1", { do: "write", path: "one.txt", text: "3\n" })
    await refuses(bring(), /has commits that the task doesn't have/)
    assert.equal(g(h.at, "rev-parse", branch), mine)
  })

  test("a search counts all that there is, however much", { tags: ["code.files"] }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    const long = `tea ${"x".repeat(200)}\n`
    fs.writeFileSync(path.join(h.work("t1"), "many.txt"), long.repeat(400_000)) // more than 64 MB of matches
    const all = await h.file("t1", { do: "search", text: "^tea" })
    assert.deepEqual([all.found, all.shown], [400_000, 100])
    assert.equal((await h.file("t1", { do: "search", text: "nowhere to be found" })).found, 0)
  })

  test("a search that nobody waits for any more ends, and the next one has its turn", { tags: ["code.files"] }, async (t) => {
    const h = kitchen(t), stop = new AbortController()
    await h.make("t1")
    fs.writeFileSync(path.join(h.work("t1"), "slow.txt"), `${"x".repeat(5000)}\n`.repeat(20_000))
    const slow = h.file("t1", { do: "search", text: "(x+x+)+\\1y" }, stop.signal), began = Date.now()
    slow.catch(() => {})
    await new Promise((f) => setTimeout(f, 1000))
    stop.abort()
    await assert.rejects(slow, { name: "AbortError" })
    assert.equal((await h.file("t1", { do: "read", path: "src/tea.txt" })).total, 3)
    assert.ok(Date.now() - began < 20_000)
  })

  test("a line that is too long for one answer is read in parts", { tags: ["code.copy"] }, async (t) => {
    const h = kitchen(t), long = Array.from({ length: 6000 }, (_, i) => String(i)).join(",")
    await h.make("t1")
    fs.writeFileSync(path.join(h.work("t1"), "long.json"), `first\n${long}\nlast\n`)
    assert.deepEqual(await h.file("t1", { do: "read", path: "long.json" }), { text: "1\tfirst", from: 1, to: 1, total: 3 })
    let all = "", next: number | undefined = 1, last: Record<string, any> = {}
    while (next) { last = await h.file("t1", { do: "read", path: "long.json", from: 2, character: next }); all += String(last.text).split("\n")[0]!.replace(/^2\t/, ""); next = last.next }
    assert.equal(all, long)
    assert.equal(last.to, 3)
  })

  test("a name with a tab in it keeps its counts", { tags: ["code.good"], skip: windows }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    await h.file("t1", { do: "write", path: "a\tb.txt", text: "1\n2\n" })
    assert.deepEqual((await h.run({ do: "changes", chat: "t1" })).files, [{ path: "a\tb.txt", how: "added", added: 2, removed: 0 }])
  })

  test("a long file is shown as far as it goes", { tags: ["code.good"] }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    fs.writeFileSync(path.join(h.work("t1"), "long.txt"), "0123456789\n".repeat(2_000_000))
    const { now } = await h.run({ do: "save", chat: "t1" }), shown = await h.run({ do: "patch", now, path: "long.txt" })
    assert.deepEqual([shown.patch.length, shown.cut], [400_000, true])
  })

  test("with another branch checked out there, that one stays as it is", { tags: ["code.good"] }, async (t) => {
    const h = kitchen(t)
    await h.make("t1")
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    g(h.at, "checkout", "-q", "-b", "mine")
    assert.deepEqual(await h.run({ do: "bring", now: (await h.run({ do: "save", chat: "t1" })).now, branch: "fenir/t1", title: "One" }), { into: "main" })
    assert.ok(!fs.existsSync(path.join(h.at, "one.txt")))
    assert.equal(g(h.at, "show", "main:one.txt"), "1")
  })
})

/** Where Ana's folder is from: "GitHub", with its program, on this computer. */
function github(t: TestContext, h: ReturnType<typeof kitchen>) {
  const home = folder(t), far = path.join(home, "far", "ana", "kitchen.git"), state = path.join(home, "pulls.json"), before = { HOME: process.env.HOME, PATH: process.env.PATH }
  fs.mkdirSync(path.dirname(far), { recursive: true })
  g(h.at, "clone", "-q", "--bare", h.at, far)
  fs.writeFileSync(state, "[]")
  fs.mkdirSync(path.join(home, "bin"))
  fs.writeFileSync(path.join(home, "ssh"), `#!/bin/sh\nfor last; do :; done\ncd '${path.join(home, "far")}' && exec sh -c "$last"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(home, "bin", "gh"), `#!${process.execPath}\n${`
    const fs = require("node:fs"), { execFileSync } = require("node:child_process"), a = process.argv.slice(2), all = JSON.parse(fs.readFileSync(STATE)), of = (n) => a[a.indexOf(n) + 1]
    const oid = (b) => execFileSync("git", ["-C", FAR, "rev-parse", "refs/heads/" + b], { encoding: "utf8" }).trim()
    if (fs.existsSync(STATE + ".down")) { console.error("no network"); process.exit(1) }
    if (a[1] === "list") console.log(JSON.stringify(all.filter((p) => p.head === of("--head")).map((p) => ({ ...p, headRefOid: oid(p.head) }))))
    if (a[1] === "create") all.push({ number: all.length + 1, url: "https://github.com/ana/kitchen/pull/" + (all.length + 1), state: "OPEN", head: of("--head"), title: of("--title"), body: fs.readFileSync(0, "utf8") })
    const busy = STATE + ".busy", left = fs.existsSync(busy) ? fs.readFileSync(busy, "utf8").split(" ") : []
    if (a[1] === "view") console.log(JSON.stringify({ mergeable: left[0] === "modified" ? "MERGEABLE" : left[0] ?? "MERGEABLE" }))
    if (a[1] === "merge" && left.length) { if (left[0] !== "CONFLICTING") left.length > 1 ? fs.writeFileSync(busy, left.slice(1).join(" ")) : fs.rmSync(busy); console.error(left[0] === "modified" ? "GraphQL: Base branch was modified. Review and try the merge again." : "GraphQL: Pull Request is not mergeable"); process.exit(1) }
    if (a[1] === "merge") { if (a.includes("--squash")) { console.error("Squash merges are not allowed"); process.exit(1) } all[Number(a[2]) - 1].state = "MERGED" }
    fs.writeFileSync(STATE, JSON.stringify(all))
  `.replaceAll("STATE", JSON.stringify(state)).replaceAll("FAR", JSON.stringify(far))}`, { mode: 0o755 })
  fs.writeFileSync(path.join(home, ".gitconfig"), `[core]\n\tsshCommand = ${path.join(home, "ssh")}\n`)
  Object.assign(process.env, { HOME: home, PATH: `${path.join(home, "bin")}${path.delimiter}${before.PATH}` })
  t.after(() => Object.assign(process.env, before))
  g(h.at, "remote", "add", "origin", "git@github.com:ana/kitchen.git")
  return { far, state, pulls: () => JSON.parse(fs.readFileSync(state, "utf8")) as Any[] }
}

test("what GitHub says is asked with its owner's sign-in, for reading only, and not at all where others use this computer", { tags: ["event.look"], skip: windows && "the stand-in for GitHub is a script for a Unix shell" }, async (t) => {
  const h = kitchen(t), { state } = github(t, h), bin = path.join(path.dirname(state), "bin", "gh"), asks = (path: string, more: object = {}) => h.run({ do: "github", path, ...more })
  const says = (out: string, code: number) => fs.writeFileSync(bin, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(state)}, JSON.stringify(process.argv.slice(2))); process.stdout.write(${JSON.stringify(out)}); process.exitCode = ${code}\n`, { mode: 0o755 })
  says('HTTP/2.0 200 OK\r\nEtag: "x"\r\nDate: Mon, 04 Jan 2027 12:00:00 GMT\r\n\r\n{"check_runs":[{"name":"build","output":{"title":"Good","text":"long"}}]}', 0)
  assert.deepEqual(await asks("repos/ana/kitchen/commits/abc/check-runs?per_page=100", { same: '"w"' }), { status: 200, headers: { etag: '"x"', date: "Mon, 04 Jan 2027 12:00:00 GMT" }, body: { check_runs: [{ name: "build", output: { title: "Good" } }] } })
  assert.deepEqual(JSON.parse(fs.readFileSync(state, "utf8")), ["api", "--hostname", "github.com", "-X", "GET", "-i", "-H", 'If-None-Match: "w"', "repos/ana/kitchen/commits/abc/check-runs?per_page=100"])
  says('HTTP/2.0 304 Not Modified\r\nEtag: "x"\r\n\r\n', 1)
  assert.deepEqual(await asks("repos/ana/kitchen/pulls/1"), { status: 304, headers: { etag: '"x"' }, body: null })
  says("", 4)
  assert.deepEqual(await asks("repos/ana/kitchen/pulls/1"), { signedIn: false })
  says("", 1) // no network
  await assert.rejects(asks("repos/ana/kitchen/pulls/1"))
  fs.rmSync(state)
  for (const bad of ["user", "repos/ana/../../user", "repos/../user/x", "--input=x", "repos/ana/kitchen/pulls/1 -X", "repos/ana/kitchen/./x", "graphql"]) await assert.rejects(asks(bad), bad)
  await assert.rejects(asks("repos/ana/kitchen/pulls/1", { same: "x\r\nAuthorization: y" }))
  const others = kitchen(t, { shared: true })
  await assert.rejects(others.run({ do: "github", path: "repos/ana/kitchen/pulls/1" }), /Only Fenir's owner/)
  assert.ok(!fs.existsSync(state), "the program wasn't even started")
})

describe("tasks that build on each other", { tags: ["code.after"] }, () => {
  /** A task that changed some files, committed, and is as its server saved it. */
  const did = async (h: ReturnType<typeof kitchen>, chat: string, files: Record<string, string>, more: object = {}) => {
    await h.run({ do: "make", chat, nr: 1, branch: `fenir/${chat}`, begin: "new", ...more })
    for (const [path, text] of Object.entries(files)) await h.file(chat, { do: "write", path, text })
    g(h.work(chat), "add", "-A")
    g(h.work(chat), "commit", "-q", "-m", `What ${chat} did`)
    return (await h.run({ do: "save", chat })).now as string
  }
  const from = (...chats: string[]) => ({ from: chats.map((chat) => ({ chat, branch: `fenir/${chat}` })) })
  const after = (h: ReturnType<typeof kitchen>, chat: string, more: object) => h.run({ do: "make", chat, nr: 1, branch: `fenir/${chat}`, begin: "new", ...more })

  test("one begins with what the others did, in their order, also with what wasn't committed", async (t) => {
    const h = kitchen(t)
    await did(h, "a", { "a.txt": "a\n" })
    await h.file("a", { do: "write", path: "loose.txt", text: "loose\n" })
    await did(h, "b", { "b.txt": "b\n" })
    const made = await after(h, "c", from("a", "b"))
    assert.deepEqual(made.from, [{ chat: "a", files: [] }, { chat: "b", files: [] }])
    assert.deepEqual(["a.txt", "b.txt", "loose.txt"].map((f) => textOf(path.join(h.work("c"), f))), ["a\n", "b\n", "loose\n"])
    assert.equal(g(h.work("c"), "status", "--porcelain"), "")
    assert.deepEqual(await after(h, "c", from("a", "b")), made) // asked again, the same
    assert.ok(!fs.existsSync(path.join(h.at, "a.txt")))
  })

  test("one that is given what another had at some moment gets that on the newest state, and hears if it isn't there any more", { tags: ["code.given"] }, async (t) => {
    const h = kitchen(t), was = await did(h, "a", { "a.txt": "a\n" })
    await did(h, "a", { "later.txt": "later\n" })
    fs.writeFileSync(path.join(h.at, "new.txt"), "new\n")
    g(h.at, "add", ".")
    g(h.at, "commit", "-qm", "New")
    const made = await after(h, "b", { from: [{ chat: "a", branch: "fenir/a", at: was, newest: true }, { chat: "x", branch: "fenir/x", at: "1".repeat(40), newest: true }] })
    assert.deepEqual(made.from, [{ chat: "a", files: [] }, { chat: "x", files: [], gone: true }])
    assert.deepEqual(["a.txt", "later.txt", "new.txt"].map((f) => fs.existsSync(path.join(h.work("b"), f))), [true, false, true])
  })

  test("what doesn't go together is left out, named with its files, and there to be merged", async (t) => {
    const h = kitchen(t)
    await did(h, "a", { "src/tea.txt": "one\nA\nthree\n" })
    await did(h, "b", { "src/tea.txt": "one\nB\nthree\n", "b.txt": "b\n" })
    await did(h, "c", { "c.txt": "c\n" })
    const made = await after(h, "d", from("a", "b", "c"))
    assert.deepEqual(made.from, [{ chat: "a", files: [] }, { chat: "b", files: ["src/tea.txt"] }, { chat: "c", files: [] }])
    assert.equal(textOf(path.join(h.work("d"), "src", "tea.txt")), "one\nA\nthree\n")
    assert.deepEqual(["b.txt", "c.txt"].map((f) => fs.existsSync(path.join(h.work("d"), f))), [false, true])
    assert.equal(g(h.work("d"), "show", "fenir/b:b.txt"), "b")
    // Cleared and made again, it can still be merged.
    await h.run({ do: "save", chat: "d" })
    await h.run({ do: "clear", chat: "d" })
    await h.run({ do: "make", chat: "d", nr: 2, branch: "fenir/d", begin: "saved", ...from("a", "b", "c") })
    assert.equal(g(h.work("d"), "show", "fenir/b:b.txt"), "b")
  })

  test("what came in meanwhile isn't taken twice, and one that did nothing isn't named", async (t) => {
    const h = kitchen(t), a = await did(h, "a", { "src/tea.txt": "one\nA\nthree\n" })
    await did(h, "b", { "b.txt": "b\n" })
    fs.writeFileSync(path.join(h.at, "src", "tea.txt"), "one\nA\nthree\n") // as a pull request whose commits became one
    g(h.at, "commit", "-aqm", "A, in one")
    fs.writeFileSync(path.join(h.at, "src", "tea.txt"), "one\nA2\nthree\n")
    g(h.at, "commit", "-aqm", "And on")
    const made = await after(h, "c", { from: [{ chat: "a", branch: "fenir/a", in: a }, { chat: "b", branch: "fenir/b" }, { chat: "none", branch: "fenir/none" }] })
    assert.deepEqual(made.from, [{ chat: "b", files: [] }])
    assert.deepEqual([textOf(path.join(h.work("c"), "src", "tea.txt")), textOf(path.join(h.work("c"), "b.txt"))], ["one\nA2\nthree\n", "b\n"])
  })

  test("what is new where the others began from is there too, and where it doesn't go together with theirs, that is said", async (t) => {
    const h = kitchen(t)
    await did(h, "a", { "a.txt": "a\n" })
    await did(h, "b", { "src/tea.txt": "one\nB\nthree\n" })
    const commit = (path_: string, text: string, words: string) => { fs.writeFileSync(path.join(h.at, path_), text); g(h.at, "add", "-A"); g(h.at, "commit", "-qm", words) }
    commit("new.txt", "new\n", "Something else, by the person")
    const made = await after(h, "c", from("a", "b"))
    assert.deepEqual(made.from, [{ chat: "a", files: [] }, { chat: "b", files: [] }])
    assert.deepEqual(["a.txt", "new.txt", "src/tea.txt"].map((f) => textOf(path.join(h.work("c"), f))), ["a\n", "new\n", "one\nB\nthree\n"])
    assert.equal(g(h.work("c"), "merge-base", "--is-ancestor", "origin/main", "HEAD"), "")
    commit("src/tea.txt", "one\nmine\nthree\n", "The same place, by the person")
    const then = await after(h, "d", from("a", "b"))
    assert.deepEqual(then.from, [{ chat: "a", files: [] }, { chat: "b", files: [] }, { chat: null, files: ["src/tea.txt"] }])
    assert.equal(textOf(path.join(h.work("d"), "src", "tea.txt")), "one\nB\nthree\n")
    assert.equal(g(h.work("d"), "show", "origin/main:src/tea.txt"), "one\nmine\nthree") // there to be merged
  })

  test("a helper begins as its task was when it started it, and its changes get there with an update", async (t) => {
    const h = kitchen(t), at = await did(h, "a", { "a.txt": "a\n" })
    await h.file("a", { do: "write", path: "later.txt", text: "later\n" })
    fs.writeFileSync(path.join(h.at, "new.txt"), "new\n"); g(h.at, "add", "-A"); g(h.at, "commit", "-qm", "New, which its task doesn't have either")
    await did(h, "h", { "h.txt": "h\n" }, { from: [{ chat: "a", branch: "fenir/a", at }] })
    assert.deepEqual(["a.txt", "later.txt", "new.txt"].map((f) => fs.existsSync(path.join(h.work("h"), f))), [true, false, false])
    const more = await h.run({ do: "update", chat: "a", also: [{ chat: "h", branch: "fenir/h" }, { chat: "none", branch: "fenir/none" }] })
    assert.deepEqual(more, { behind: 1, also: [{ chat: "h", behind: 1 }] })
    g(h.work("a"), "merge", "-q", "--no-edit", "fenir/h")
    assert.equal(textOf(path.join(h.work("a"), "h.txt")), "h\n")
    assert.deepEqual((await h.run({ do: "update", chat: "a", also: [{ chat: "h", branch: "fenir/h" }] })).also, [{ chat: "h", behind: 0 }])
  })

  test("changes of several are tried together without touching any of them", async (t) => {
    const h = kitchen(t), a = await did(h, "a", { "src/tea.txt": "one\nA\nthree\n" })
    await did(h, "b", { "b.txt": "b\n" })
    await did(h, "c", { "src/tea.txt": "one\nC\nthree\n" }, from("b"))
    await h.make("idle")
    await h.file("a", { do: "write", path: "src/tea.txt", text: "one\ntwo\nthree\n" }) // not saved yet
    const with_ = (live: boolean) => ({ do: "compare", chat: "c", with: [{ chat: "a", live }, { chat: "b", live: false }, { chat: "idle", live: true }, { chat: "none", live: false }] })
    const saved = (await h.run(with_(false))).all
    assert.deepEqual(saved.map((x: Any) => [x.chat, x.inside, x.files]), [["a", false, ["src/tea.txt"]], ["b", true, []]])
    assert.equal(saved[0].now, a)
    assert.deepEqual((await h.run(with_(true))).all[0].files, []) // as its file is now, it changes nothing there
    for (const chat of ["a", "c"]) assert.match(g(h.work(chat), "log", "-1", "--format=%s"), new RegExp(`What ${chat} did`))
  })

  test("another person's task with that name gives nothing", async (t) => {
    const h = kitchen(t)
    await did(h, "a", { "a.txt": "a\n" })
    const ben = (what: object) => h.code.doing("s-ben", { repository: h.repository, ...what }, { signal, part: async () => {} }) as Promise<Any>
    assert.equal((await ben({ do: "make", chat: "b", nr: 1, branch: "fenir/b", begin: "new", ...from("a") })).from, undefined)
    assert.deepEqual(await ben({ do: "update", chat: "b", also: [{ chat: "a", branch: "fenir/a" }] }), { behind: 0, also: [] })
    assert.deepEqual((await ben({ do: "compare", chat: "b", with: [{ chat: "a", live: true }] })).all, [])
  })

  test("what can't come in says in which files", async (t) => {
    const h = kitchen(t), a = await did(h, "a", { "src/tea.txt": "one\nA\nthree\n" }), b = await did(h, "b", { "src/tea.txt": "one\nB\nthree\n" })
    assert.deepEqual(await h.run({ do: "bring", now: a, branch: "fenir/a", title: "A" }), { into: "main" })
    await refuses(h.run({ do: "bring", now: b, branch: "fenir/b", title: "B" }), /main was changed meanwhile in the same places: src\/tea\.txt\./)
  })
})

test("Git goes on for as long as it says something, and ends when it stands still", { tags: ["code.push"], skip: windows }, async (c) => {
  const signal = AbortSignal.timeout(30_000), says = (text: string) => git(["-c", `alias.x=!${text}`, "x"], { signal, idle: 1000 })
  assert.equal(await says("for i in 1 2 3 4 5 6; do echo $i >&2; sleep 0.3; done; echo ok"), "ok\n")
  const began = Date.now(), t = folder(c), pid = () => (fs.existsSync(path.join(t, "pid")) ? Number(fs.readFileSync(path.join(t, "pid"), "utf8")) : 0), runs = () => { try { process.kill(pid(), 0); return !/^State:\s+Z/m.test(process.platform === "linux" ? fs.readFileSync(`/proc/${pid()}/status`, "utf8") : "") } catch { return false } }
  // What it started, as ssh is, goes with it.
  await assert.rejects(says(`sleep 20 & echo $! > '${t}/pid'; wait`), /stood still/)
  await until("what it started to end", () => !runs())
  fs.rmSync(path.join(t, "pid"))
  const stop = new AbortController(), one = git(["-c", `alias.x=!sleep 20 & echo $! > '${t}/pid'; wait`, "x"], { signal: stop.signal })
  one.catch(() => {})
  await until("the second one", () => pid() > 0 && runs())
  stop.abort()
  await assert.rejects(one, { name: "AbortError" })
  await until("that to end as well", () => !runs())
  assert.ok(Date.now() - began < 15_000)
  await assert.rejects(says("printf 'Counting objects: 50%% (1/2)\\rremote: Compressing objects: 100%% (2/2), done.\\nfatal: no access\\n' >&2; exit 3"), (e: Error) => e.message === "fatal: no access")
})

describe("what a copy begins from", { tags: ["code.newest"], skip: windows && "the stand-in for GitHub is a script for a Unix shell" }, () => {
  /** Someone else pushed to where Ana's folder is from. */
  const pushed = (t: TestContext, far: string, files: Record<string, string>) => {
    const other = path.join(folder(t), "other")
    g(path.dirname(far), "clone", "-q", far, other)
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(other, name), text)
    g(other, "add", ".")
    g(other, "commit", "-q", "-m", "Someone else")
    g(other, "push", "-q", "origin", "main")
  }
  /** What answers in place of GitHub, as often as `times` says. */
  const broken = (hub: { far: string }, says: string, times = 1000) => {
    const at = path.dirname(path.dirname(path.dirname(hub.far))), ssh = path.join(at, "ssh"), whole = fs.readFileSync(ssh, "utf8"), count = path.join(at, "count")
    fs.writeFileSync(count, "")
    fs.writeFileSync(ssh, whole.replace("\n", `\nprintf x >> '${count}'\nif [ $(wc -c < '${count}') -le ${times} ]; then echo '${says}' >&2; exit 255; fi\n`))
    return { tried: () => fs.statSync(count).size, whole: () => fs.writeFileSync(ssh, whole) }
  }
  const has = (h: ReturnType<typeof kitchen>, chat: string, name: string) => fs.existsSync(path.join(h.work(chat), name))

  for (const [what, says, tries] of [["the network is away", "ssh: Could not resolve host github.com", 3], ["signing in fails", "git@github.com: Permission denied (publickey).", 1], ["the repository is gone", "ERROR: Repository not found.", 1]] as const)
    test(`none is made from older code when ${what}, until someone says so`, async (t) => {
      const h = kitchen(t), hub = github(t, h)
      pushed(t, hub.far, { "news.txt": "news\n" })
      const b = broken(hub, says), x = await h.make("t1")
      assert.equal(x.head, undefined)
      assert.match(x.older, new RegExp(says.split(": ").at(-1)!.replace(/[().]/g, "\\$&")))
      assert.equal(x.last, "Begin")
      assert.ok(!fs.existsSync(h.work("t1")))
      assert.equal(b.tried(), tries)
      // They said so.
      const made = await h.run({ do: "make", chat: "t1", nr: 1, branch: "fenir/t1", begin: "new", older: true })
      assert.ok(made.head && made.older)
      assert.ok(!has(h, "t1", "news.txt"))
      // It is there again meanwhile, so it isn't needed.
      b.whole()
      const fine = await h.run({ do: "make", chat: "t2", nr: 1, branch: "fenir/t2", begin: "new", older: true })
      assert.equal(fine.older, undefined)
      assert.ok(has(h, "t2", "news.txt"))
    })

  test("a connection that breaks is tried again", async (t) => {
    const h = kitchen(t), hub = github(t, h)
    pushed(t, hub.far, { "news.txt": "news\n" })
    broken(hub, "kex_exchange_identification: Connection reset by peer", 2)
    assert.equal((await h.make("t1")).older, undefined)
    assert.ok(has(h, "t1", "news.txt"))
  })

  test("what both the folder and its address have is in it, and the same each time", async (t) => {
    const h = kitchen(t), hub = github(t, h)
    pushed(t, hub.far, { "news.txt": "news\n" })
    fs.writeFileSync(path.join(h.at, "mine.txt"), "mine\n")
    g(h.at, "add", "mine.txt")
    g(h.at, "commit", "-q", "-m", "Mine")
    const { head } = await h.make("t1")
    assert.ok(has(h, "t1", "news.txt") && has(h, "t1", "mine.txt"))
    assert.equal((await h.make("t2")).head, head)
    assert.equal((await h.run({ do: "update", chat: "t1" })).behind, 0)
    // It comes in on top of both.
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    assert.deepEqual(await h.run({ do: "bring", now: (await h.run({ do: "save", chat: "t1" })).now, branch: "fenir/t1", title: "One" }), { into: "main" })
    assert.deepEqual(["one.txt", "news.txt", "mine.txt"].filter((f) => !fs.existsSync(path.join(h.at, f))), [])
  })

  test("where the two changed the same lines, it says so and has the other one there to merge", async (t) => {
    const h = kitchen(t), hub = github(t, h)
    pushed(t, hub.far, { "src/tea.txt": "theirs\n" })
    fs.writeFileSync(path.join(h.at, "src", "tea.txt"), "mine\n")
    g(h.at, "commit", "-aqm", "Mine")
    const made = await h.make("t1")
    assert.deepEqual(made.from, [{ chat: null, files: ["src/tea.txt"], branch: "elsewhere/main" }])
    assert.equal(textOf(path.join(h.work("t1"), "src", "tea.txt")), "mine\n")
    assert.equal(g(h.work("t1"), "show", "elsewhere/main:src/tea.txt"), "theirs")
    const x = await h.run({ do: "update", chat: "t1" })
    assert.deepEqual([x.behind, x.apart], [0, { branch: "elsewhere/main", behind: 1, files: ["src/tea.txt"] }])
  })

  test("a folder that is from another folder begins with what that one has", async (t) => {
    const h = kitchen(t), { far } = github(t, h)
    pushed(t, far, { "news.txt": "news\n" })
    for (const [n, from] of [far, path.relative(h.at, far), `file://${far}`].entries()) {
      g(h.at, "remote", "set-url", "origin", from)
      const made = await h.make(`t${n}`)
      assert.ok(made.head && made.older === undefined, from)
      assert.ok(has(h, `t${n}`, "news.txt"), from)
    }
  })

  test("a folder's branch can be from another remote, and from a branch with another name", async (t) => {
    const h = kitchen(t), { far } = github(t, h)
    g(h.at, "remote", "add", "up", far)
    g(h.at, "push", "-q", far, "main:trunk")
    pushed(t, far, { "news.txt": "news\n" })
    g(far, "update-ref", "refs/heads/trunk", "refs/heads/main")
    g(far, "update-ref", "refs/heads/main", "refs/heads/main~1")
    g(h.at, "config", "branch.main.remote", "up")
    g(h.at, "config", "branch.main.merge", "refs/heads/trunk")
    g(h.at, "remote", "remove", "origin")
    const made = await h.make("t1")
    assert.ok(made.head && made.older === undefined)
    assert.ok(has(h, "t1", "news.txt"))
  })

  test("a branch that follows another one of the same folder begins with what that one has", async (t) => {
    const h = kitchen(t), repository = { ...h.repository, base: "topic" }
    github(t, h)
    g(h.at, "branch", "--track", "topic", "main")
    fs.writeFileSync(path.join(h.at, "news.txt"), "news\n")
    g(h.at, "add", "news.txt")
    g(h.at, "commit", "-q", "-m", "News")
    const made = await h.run({ do: "make", repository, chat: "t1", nr: 1, branch: "fenir/t1", begin: "new" })
    assert.ok(made.head && made.older === undefined)
    assert.ok(has(h, "t1", "news.txt"))
  })

  test("an address can be a path beside the folder's own files", async (t) => {
    const h = kitchen(t), { far } = github(t, h)
    pushed(t, far, { "news.txt": "news\n" })
    fs.cpSync(far, path.join(h.at, "repos", "upstream.git"), { recursive: true })
    g(h.at, "remote", "set-url", "origin", "repos/upstream.git")
    const made = await h.make("t1")
    assert.ok(made.head && made.older === undefined)
    assert.ok(has(h, "t1", "news.txt"))
  })

  test("only what the person's folder has is there after a task's changes came in", async (t) => {
    const h = kitchen(t), { far } = github(t, h)
    await h.make("t1")
    pushed(t, far, { "news.txt": "news\n", "src/tea.txt": "theirs\n" })
    await h.file("t1", { do: "write", path: "src/tea.txt", text: "mine\n" })
    assert.deepEqual(await h.run({ do: "bring", now: (await h.run({ do: "save", chat: "t1" })).now, branch: "fenir/t1", title: "Tea" }), { into: "main" })
    assert.equal(textOf(path.join(h.at, "src", "tea.txt")), "mine\n")
    assert.ok(!fs.existsSync(path.join(h.at, "news.txt")))
  })

  test("two with no history in common don't go together, and it says so", async (t) => {
    const h = kitchen(t), { far } = github(t, h)
    g(h.at, "checkout", "-q", "--orphan", "other")
    g(h.at, "commit", "-q", "-m", "Another beginning")
    g(h.at, "push", "-q", "-f", far, "other:main")
    g(h.at, "checkout", "-q", "main")
    const made = await h.make("t1")
    assert.ok(made.head)
    assert.match(JSON.stringify(made.from), /no history in common/)
  })

  test("one whose answer was lost says again that it is from older code", async (t) => {
    const h = kitchen(t)
    broken(github(t, h), "ssh: Could not resolve host github.com")
    const make = () => h.run({ do: "make", chat: "t1", nr: 1, branch: "fenir/t1", begin: "new", older: true }), one = await make()
    assert.ok(one.older)
    assert.deepEqual(await make(), one)
  })

  test("a branch that only the folder has is its newest state", async (t) => {
    const h = kitchen(t)
    github(t, h)
    g(h.at, "branch", "mine")
    const made = await h.run({ do: "make", repository: { ...h.repository, base: "mine" }, chat: "t1", nr: 1, branch: "fenir/t1", begin: "new" })
    assert.ok(made.head && made.older === undefined)
  })

  test("a task gets its own work back without the network, and hears what may be older", async (t) => {
    const h = kitchen(t), hub = github(t, h)
    await h.make("t1")
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    await h.run({ do: "save", chat: "t1" })
    await h.run({ do: "clear", chat: "t1" })
    broken(hub, "ssh: Could not resolve host github.com")
    const made = await h.make("t1", 2, "saved")
    assert.ok(made.head && made.older)
    assert.ok(has(h, "t1", "one.txt"))
    assert.match((await h.run({ do: "update", chat: "t1" })).older, /resolve host/)
    // One that goes on from what another one did has that, too.
    const next = await h.run({ do: "make", chat: "t2", nr: 1, branch: "fenir/t2", begin: "new", from: [{ chat: "t1", branch: "fenir/t1" }] })
    assert.ok(next.head && next.older)
    assert.ok(has(h, "t2", "one.txt"))
    // One that was only given what that one had once is as new as any other, so someone has to say so first.
    const at = (await h.run({ do: "save", chat: "t1" })).now as string, given = (more: object = {}) => h.run({ do: "make", chat: "t3", nr: 1, branch: "fenir/t3", begin: "new", from: [{ chat: "t1", branch: "fenir/t1", at, newest: true }], ...more })
    assert.deepEqual([(await given()).head, (await given({ older: true })).head !== undefined, has(h, "t3", "one.txt")], [undefined, true, true])
  })

  test("what an address had before counts only once someone says so", async (t) => {
    const h = kitchen(t), hub = github(t, h), repository = { id: "r2", address: "git@github.com:ana/kitchen.git", base: "main", files: [] }, make = (chat: string, more: object = {}) => h.run({ do: "make", repository, chat, nr: 1, branch: `fenir/${chat}`, begin: "new", ...more })
    const b = broken(hub, "ssh: Could not resolve host github.com")
    await refuses(make("t0", { older: true }), /can't be read/)
    b.whole()
    await make("t1")
    broken(hub, "ssh: Could not resolve host github.com")
    assert.equal((await make("t2")).head, undefined)
    assert.ok((await make("t2", { older: true })).head)
  })
})

describe("what is pushed", { skip: windows && "the stand-ins for GitHub are scripts for a Unix shell" }, () => {
  test("goes to the repository's address, becomes a pull request once, and is merged as it was seen", { tags: ["code.push"] }, async (t) => {
    const h = kitchen(t), hub = github(t, h), branch = "fenir/t1"
    await h.make("t1")
    assert.equal(g(h.work("t1"), "config", "remote.origin.url"), "git@github.com:ana/kitchen.git")
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    const { now } = await h.run({ do: "save", chat: "t1" }), it = { branch, now, title: "One", body: "Adds one" }
    await refuses(h.run({ do: "merge", ...it }), /no pull request/)
    assert.deepEqual(await h.run({ do: "push", ...it }), { to: "git@github.com:ana/kitchen.git", branch })
    assert.equal(g(hub.far, "rev-parse", branch), now)
    const made = { to: "git@github.com:ana/kitchen.git", branch, url: "https://github.com/ana/kitchen/pull/1", number: 1 }
    assert.deepEqual(await h.run({ do: "pull", ...it }), made)
    assert.deepEqual(await h.run({ do: "pull", ...it }), made, "again makes no second one")
    assert.deepEqual(hub.pulls().map((p) => [p.title, p.body]), [["One", "Adds one"]])
    // More came since: what was looked at isn't what would be merged.
    await h.file("t1", { do: "write", path: "one.txt", text: "2\n" })
    const later = (await h.run({ do: "save", chat: "t1" })).now
    await refuses(h.run({ do: "merge", ...it, now: later }), /newest changes/)
    await h.run({ do: "push", ...it, now: later })
    fs.writeFileSync(`${hub.state}.down`, "")
    await assert.rejects(h.run({ do: "merge", ...it, now: later }))
    fs.rmSync(`${hub.state}.down`)
    assert.deepEqual(await h.run({ do: "merge", ...it, now: later }), { url: made.url, number: 1, into: "main" })
    assert.deepEqual(await h.run({ do: "merge", ...it, now: later }), { url: made.url, number: 1, into: "main" })
  })

  test("is looked at again once something else came in before it", { tags: ["code.push"] }, async (t) => {
    const h = kitchen(t), hub = github(t, h), now: string[] = [], other = path.join(folder(t), "other")
    for (const [chat, file] of [["t1", "one.txt"], ["t2", "src/tea.txt"]] as const) {
      await h.make(chat)
      await h.file(chat, { do: "write", path: file, text: "1\n" })
      now.push((await h.run({ do: "save", chat })).now)
      await h.run({ do: "pull", now: now.at(-1), branch: `fenir/${chat}`, title: chat, body: "" })
    }
    fs.writeFileSync(`${hub.state}.busy`, "CONFLICTING")
    await refuses(h.run({ do: "merge", now: now[0], branch: "fenir/t1", title: "", body: "" }), /GitHub doesn't merge it/)
    // However often, as long as it only isn't decided yet.
    fs.writeFileSync(`${hub.state}.busy`, ["modified", ...Array(8).fill("UNKNOWN"), "modified"].join(" "))
    assert.equal((await h.run({ do: "merge", now: now[0], branch: "fenir/t1", title: "", body: "" })).number, 1)
    g(h.at, "clone", "-q", hub.far, other)
    fs.writeFileSync(path.join(other, "src", "tea.txt"), "2\n")
    g(other, "commit", "-aqm", "Someone else")
    g(other, "push", "-q", "origin", "main")
    await refuses(h.run({ do: "merge", now: now[1], branch: "fenir/t2", title: "", body: "" }), /main was changed meanwhile in the same places: src\/tea\.txt/)
    assert.deepEqual(hub.pulls().map((p) => p.state), ["MERGED", "OPEN"])
  })

  test("never overwrites what someone else pushed, nor the branch that work begins from", { tags: ["code.push"] }, async (t) => {
    const h = kitchen(t), hub = github(t, h), other = path.join(folder(t), "other")
    await h.make("t1")
    await h.file("t1", { do: "write", path: "one.txt", text: "1\n" })
    const { now } = await h.run({ do: "save", chat: "t1" })
    g(h.at, "clone", "-q", hub.far, other)
    g(other, "checkout", "-q", "-b", "fenir/t1")
    g(other, "commit", "-q", "--allow-empty", "-m", "Someone else")
    g(other, "push", "-q", "origin", "fenir/t1")
    await refuses(h.run({ do: "push", now, branch: "fenir/t1" }), /Someone else/)
    await refuses(h.run({ do: "push", now, branch: "main" }), /its own branch/)
    // What is new there counts when the next task begins, though Ana's folder doesn't have it.
    g(other, "checkout", "-q", "main")
    fs.writeFileSync(path.join(other, "news.txt"), "news\n")
    g(other, "add", ".")
    g(other, "commit", "-q", "-m", "News")
    g(other, "push", "-q", "origin", "main")
    await h.make("t2")
    assert.ok(fs.existsSync(path.join(h.work("t2"), "news.txt")))
    assert.ok(!fs.existsSync(path.join(h.at, "news.txt")))
  })
})
