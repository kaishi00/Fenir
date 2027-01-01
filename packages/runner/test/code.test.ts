// What happens to a repository on Fenir's computer: copies for tasks, what comes out of them, and what goes back.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { describe, test, type TestContext } from "node:test"
import { CantDo } from "../src/asks.ts"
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
  const code = openCode({ dir, idleMs: 60_000, ...o }), repository = { id: "r1", folder: at, base: "main", files: [".env"] }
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
    await refuses(h.run({ do: "look", folder: h.dir }), /Fenir's own/)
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
    if (a[1] === "merge") { if (a.includes("--squash")) { console.error("Squash merges are not allowed"); process.exit(1) } all[Number(a[2]) - 1].state = "MERGED" }
    fs.writeFileSync(STATE, JSON.stringify(all))
  `.replaceAll("STATE", JSON.stringify(state)).replaceAll("FAR", JSON.stringify(far))}`, { mode: 0o755 })
  fs.writeFileSync(path.join(home, ".gitconfig"), `[core]\n\tsshCommand = ${path.join(home, "ssh")}\n`)
  Object.assign(process.env, { HOME: home, PATH: `${path.join(home, "bin")}${path.delimiter}${before.PATH}` })
  t.after(() => Object.assign(process.env, before))
  g(h.at, "remote", "add", "origin", "git@github.com:ana/kitchen.git")
  return { far, state, pulls: () => JSON.parse(fs.readFileSync(state, "utf8")) as Any[] }
}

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
