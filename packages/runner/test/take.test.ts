// Files that come into a folder in which something else writes at the same moment.
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { CantDo } from "../src/asks.ts"
import { changing } from "../src/code.ts"
import { folder } from "./helpers.ts"

test("what is written just when files come in is never lost: it stays, and they have to wait", { tags: ["computers.files"], timeout: 120_000 }, async (t) => {
  const work = folder(t), temporary = folder(t), g = (...args: string[]) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@localhost", "-c", "core.autocrlf=false", ...args], { cwd: work, encoding: "utf8" }).trim()
  const write = (name: string, text: string) => { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), text) }, read = (name: string) => fs.readFileSync(path.join(work, name), "utf8")
  g("init", "-q"); g("config", "user.name", "A"); g("config", "user.email", "a@localhost"); g("config", "core.autocrlf", "false")
  write("log", "start\n"); write("old/a", "a\n"); write("swap", "file\n")
  g("add", "-A"); g("commit", "-qm", "One")
  const was = g("rev-parse", "HEAD")
  write("log", "start\nfrom there\n"); fs.rmSync(path.join(work, "old"), { recursive: true }); write("old", "a file now\n"); fs.rmSync(path.join(work, "swap")); write("swap/in", "a folder now\n"); write("new/b", "b\n")
  g("add", "-A"); g("commit", "-qm", "Two")
  const now = g("rev-parse", "HEAD"), back = () => { g("checkout", "-q", "-f", "--detach", was); g("clean", "-qfd") }
  const inside = spawn(process.execPath, [path.join(import.meta.dirname, "..", "src", "desk", "inside.mts")], { cwd: work, env: { ...process.env, TMPDIR: temporary, TEMP: temporary }, stdio: ["pipe", "pipe", "inherit"] })
  t.after(async () => { const gone = new Promise((f) => inside.once("close", f)); inside.stdin.end(); await gone })
  const waits = new Map<number, (x: { result?: { files: string[] }; none?: string }) => void>()
  createInterface({ input: inside.stdout }).on("line", (l) => { const x = JSON.parse(l); waits.get(x.n)?.(x) })
  let n = 0
  const take = () => new Promise<{ result?: { files: string[] }; none?: string }>((f) => { waits.set(++n, f); inside.stdin.write(`${JSON.stringify({ n, do: "take", was, now })}\n`) })
  back()
  const first = await take()
  assert.equal(first.none, undefined)
  assert.deepEqual(first.result!.files.sort(), ["log", "new/b", "old", "old/a", "swap", "swap/in"])
  assert.deepEqual([read("log"), read("old"), read("swap/in"), read("new/b"), g("status", "--porcelain", "--ignored").includes("take")], ["start\nfrom there\n", "a file now\n", "a folder now\n", "b\n", false])
  assert.equal(fs.readdirSync(path.join(work, ".git")).some((x) => x.startsWith("take-")), false)
  let waited = 0
  for (let round = 0; round < 40; round++) {
    back()
    const before = await new Promise<number>((f) => setTimeout(() => f(Date.now()), 1)), written: string[] = []
    let over = false
    const came = take().finally(() => { over = true })
    while (!over) {
      await new Promise((f) => setTimeout(f, 1 + (round % 7)))
      if (Date.now() - before < round * 2) continue
      const line = `${round}-${written.length}`
      try {
        // Every other time as many editors save: a new file in the place of the old one.
        if (round % 2) { const was = read("log"); fs.writeFileSync(path.join(work, "log.new"), `${was}${line}\n`); if (read("log") !== was) continue; fs.renameSync(path.join(work, "log.new"), path.join(work, "log")) } else fs.appendFileSync(path.join(work, "log"), `${line}\n`)
        written.push(line)
      } catch (e) { assert.match((e as NodeJS.ErrnoException).code!, /EPERM|EBUSY|EACCES|ENOENT/) }
    }
    const { none } = await came, text = fs.readdirSync(work).filter((x) => /^log(\.\d|$)/.test(x)).map(read).join("")
    if (none !== undefined) { waited++; assert.match(none, /just now/) }
    assert.deepEqual(written.filter((l) => !text.includes(`${l}\n`)), [], `${none ?? "they came"}\n${text}`)
  }
  assert.ok(waited > 0)
})

test("what was written to a file while it was taken away is kept, also when its folder is gone by then", { tags: ["computers.files"], timeout: 60_000 }, async (t) => {
  const work = folder(t), temporary = folder(t), g = (...args: string[]) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@localhost", "-c", "core.autocrlf=false", ...args], { cwd: work, encoding: "utf8" }).trim()
  const file = path.join(work, "notes", "log")
  g("init", "-q"); g("config", "user.name", "A"); g("config", "user.email", "a@localhost"); g("config", "core.autocrlf", "false")
  fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, "start\n"); g("add", "-A"); g("commit", "-qm", "One")
  const was = g("rev-parse", "HEAD")
  fs.writeFileSync(file, "start\nfrom there\n"); g("commit", "-qam", "Two")
  const now = g("rev-parse", "HEAD")
  g("checkout", "-q", "-f", "--detach", was)
  // Another program, in exactly that moment: it still writes to the file it had open, and puts a file where the folder was.
  const other = path.join(temporary, "other.mjs")
  fs.writeFileSync(other, `import fs from "node:fs"
const rename = fs.renameSync
fs.renameSync = (from, to) => {
  rename(from, to)
  if (!String(from).endsWith("log")) return
  fs.appendFileSync(to, "late\\n")
  fs.rmSync(${JSON.stringify(path.dirname(file))}, { recursive: true })
  fs.writeFileSync(${JSON.stringify(path.dirname(file))}, "a file now\\n")
}
`)
  const inside = spawn(process.execPath, ["--import", pathToFileURL(other).href, path.join(import.meta.dirname, "..", "src", "desk", "inside.mts")], { cwd: work, env: { ...process.env, TMPDIR: temporary, TEMP: temporary }, stdio: ["pipe", "pipe", "inherit"] })
  t.after(async () => { const gone = new Promise((f) => inside.once("close", f)); inside.stdin.end(); await gone })
  const said = new Promise<{ none?: string }>((f) => { createInterface({ input: inside.stdout }).on("line", (l) => { const x = JSON.parse(l); if (x.n === 1) f(x) }) })
  inside.stdin.write(`${JSON.stringify({ n: 1, do: "take", was, now })}\n`)
  const { none } = await said, kept = /is kept as (.+)\.$/.exec(none ?? "")?.[1]
  assert.ok(kept, none)
  assert.deepEqual(changing(new CantDo(none!)), { kept: [kept] }) // so the rest comes with the next try, and the bot hears where it is
  assert.equal(fs.readFileSync(path.join(work, kept), "utf8"), "start\nlate\n")
  assert.equal(fs.readFileSync(path.join(work, "notes"), "utf8"), "a file now\n")
})
