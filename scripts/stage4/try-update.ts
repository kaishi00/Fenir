// For a computer that is thrown away, where a release is installed whose list of keys holds one made here. Tries updates as
// they happen: the server's folder gets what the server puts there, and what may replace programs does the rest by itself.
//   node scripts/stage4/try-update.ts key <folder>               gives an unpacked release a key of its own, before it is packed
//   node scripts/stage4/try-update.ts go <folder> <scratch>      with that release installed: one that doesn't start, one that does, and three that were cut off
// A change that has nothing to do with updates only tries one that works. CI does all of it every day, and before a release.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createPrivateKey, generateKeyPairSync } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { list } from "../release/list.ts"
import { signed } from "../../packages/server/src/newer/release.ts"
import type { Said } from "../../packages/server/src/newer/apply.ts"

const [what, release, scratch] = process.argv.slice(2), windows = process.platform === "win32"
if (!release || (what === "go" && !scratch)) throw new Error("Usage: key <folder> | go <folder> <scratch>")
const keyFile = `${path.resolve(release)}.key`
if (what === "key") {
  const k = generateKeyPairSync("ed25519"), file = path.join(release, "packages/server/src/newer/release.ts"), of = fs.readFileSync(file, "utf8")
  const now = of.replace(/^export const keys: string\[\] = \[.*\]$/m, `export const keys: string[] = ["${k.publicKey.export({ format: "der", type: "spki" }).toString("base64")}"]`)
  assert.notEqual(now, of)
  fs.writeFileSync(file, now)
  fs.writeFileSync(keyFile, k.privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600 })
} else if (what === "go") {
  const key = createPrivateKey(fs.readFileSync(keyFile)), { system } = JSON.parse(fs.readFileSync(path.join(release, "release.json"), "utf8")) as { system: string }
  const data = windows ? path.join(process.env.ProgramData!, "Fenir") : process.platform === "darwin" ? "/Library/Application Support/Fenir" : "/var/lib/fenir"
  const account = process.platform === "darwin" ? "_fenir" : "fenir", place = windows ? path.join(process.env.ProgramFiles!, "Fenir", "update") : "/opt/fenir-update"
  const put = (file: string, name: string) => {
    const at = path.join(data, "update"), to = path.join(at, name)
    if (windows) { fs.mkdirSync(at, { recursive: true }); fs.copyFileSync(file, `${to}.new`); fs.renameSync(`${to}.new`, to); return }
    execFileSync("sudo", ["install", "-d", "-o", account, "-g", account, "-m", "700", at])
    execFileSync("sudo", ["install", "-o", account, "-g", account, "-m", "600", file, `${to}.new`])
    execFileSync("sudo", ["mv", `${to}.new`, to])
  }
  const said = (): Said | undefined => { try { return JSON.parse(fs.readFileSync(path.join(place, "said.json"), "utf8")) as Said } catch { return undefined } }
  const house = async () => (await (await fetch("http://127.0.0.1:8420/v1/house")).json()) as { setUp: boolean }
  const installed = () => {
    if (!windows) return (JSON.parse(fs.readFileSync("/opt/fenir/release.json", "utf8")) as { version: string }).version
    const at = execFileSync("powershell.exe", ["-NoProfile", "-Command", "(Get-ScheduledTask -TaskPath '\\Fenir\\' -TaskName Server).Actions[0].WorkingDirectory"], { encoding: "utf8" }).trim()
    return (JSON.parse(fs.readFileSync(path.join(at, "release.json"), "utf8")) as { version: string }).version
  }
  const packed = new Set<string>()
  let folder = "" // one copy of the release, which becomes each version in turn
  /** The same release as another version, packed once. Packs little, since that took longer than all the rest. */
  async function pack(version: string, breaks: boolean, files: string, file: string): Promise<void> {
    const to = path.join(scratch!, `fenir-${version}-${system}`), main = "packages/server/src/main.ts", from = performance.now()
    if (folder) for (let tries = 0; ; tries++) {
      try { fs.renameSync(folder, to); break } catch (e) {
        if (!windows || tries === 30) throw e // what looks for viruses there still has a file open
        await new Promise((r) => setTimeout(r, 1000))
      }
    } else {
      fs.cpSync(release!, to, { recursive: true, verbatimSymlinks: true })
      fs.rmSync(path.join(to, "node_modules", "@fenir"), { recursive: true, force: true }) // made by installing it on Windows
    }
    folder = to
    fs.writeFileSync(path.join(folder, "release.json"), fs.readFileSync(path.join(release!, "release.json"), "utf8").replace(/"version":\s*"[^"]*"/, `"version":"${version}"`))
    fs.writeFileSync(path.join(folder, main), fs.readFileSync(path.join(release!, main), "utf8") + (breaks ? '\nif (process.argv.includes("serve")) throw new Error("broken on purpose")\n' : ""))
    fs.mkdirSync(files, { recursive: true })
    // Only Linux' tar hears XZ_OPT.
    const how = windows ? ["--options", "zip:compression-level=1", "-acf"] : process.platform === "darwin" ? ["--options", "xz:compression-level=0", "-cJf"] : ["-cJf"]
    execFileSync(windows ? path.join(process.env.SystemRoot!, "System32", "tar.exe") : "tar", [...how, path.join(files, file), "-C", scratch!, path.basename(folder)], { env: { ...process.env, XZ_OPT: "-0 -T0" } })
    await list(version, "abc", files)
    packed.add(version)
    console.log(`${version}: packed in ${((performance.now() - from) / 1000).toFixed()} s`)
  }
  async function update(version: string, breaks: boolean, by = key, now = true): Promise<string> {
    const files = path.join(scratch!, `files-${version}`), file = `fenir-${version}-${system}.${windows ? "zip" : "tar.xz"}`
    if (!packed.has(version)) await pack(version, breaks, files, file)
    const of = fs.readFileSync(path.join(files, "fenir.json"), "utf8"), before = said()?.at, wanted = path.join(files, "wanted.json")
    fs.writeFileSync(wanted, JSON.stringify({ version, file, now, of, signature: signed(of, by) })) // what `ask` in apply.ts writes
    put(path.join(files, file), file)
    put(wanted, "wanted.json")
    for (const end = Date.now() + 600_000; ;) {
      const s = said()
      if (s && s.at !== before) { console.log(`${version}: ${s.outcome}`); return s.outcome }
      if (Date.now() > end) throw new Error(`Nothing came of ${version}`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  const sh = (script: string, ...more: string[]) => execFileSync("sudo", ["sh", "-c", script, "sh", data, ...more], { encoding: "utf8" })
  const ps = (script: string) => execFileSync("powershell.exe", ["-NoProfile", "-Command", `$ErrorActionPreference = 'Stop'; ${script}`], { encoding: "utf8" }).trim()
  const inside = (kind: string): string[] => (windows ? fs.existsSync(path.join(data, kind)) ? fs.readdirSync(path.join(data, kind)) : [] : sh('ls "$1/$2" 2>/dev/null || true', kind).split("\n").filter(Boolean))
  const program = () => ps("(Get-ScheduledTask -TaskPath '\\Fenir\\' -TaskName Server).Actions[0].WorkingDirectory")
  /** What Windows' set-up keeps of the version before until the new one runs. */
  const kept = () => ps(`$app = (Get-ScheduledTask -TaskPath '\\Fenir\\' -TaskName Server).Actions[0].WorkingDirectory
    $tasks = @(Get-ScheduledTask -TaskPath '\\Fenir\\' | ForEach-Object { @{ name = $_.TaskName; xml = (Export-ScheduledTask -TaskPath '\\Fenir\\' -TaskName $_.TaskName) } })
    ConvertTo-Json -Compress -Depth 4 @{ app = $app; change = (Join-Path $app 'packages\\server\\src\\newer\\change.ts'); copy = ''; tasks = $tasks }`)
  /** As if the power had gone during the last update: its version answers everything with an error, and nobody has seen that yet. `ran`: it had started before. `gone`: the copy is there no longer. */
  function cutOff(what: "new" | "ran" | "gone", before: string): void {
    const all = inside("copies"), broken = `if (process.argv.includes("serve")) {
  (await import("node:http")).createServer((_, r) => { r.statusCode = 500; r.end() }).listen(8420, "127.0.0.1")
  await new Promise(() => {})
}
`
    assert.equal(all.length, 1)
    const copy = all[0]!
    if (windows) {
      assert.ok(fs.existsSync(path.join(data, "copies", copy, "ran")), "the server says that it runs")
      if (what !== "ran") fs.rmSync(path.join(data, "copies", copy, ...(what === "new" ? ["ran"] : [])), { recursive: true })
      const main = path.join(program(), "packages/server/src/main.ts")
      fs.writeFileSync(main, broken + fs.readFileSync(main, "utf8"))
      fs.writeFileSync(path.join(process.env.ProgramFiles!, "Fenir", "trying.json"), JSON.stringify({ ...JSON.parse(before) as object, copy }))
      ps("Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -match 'server\\\\src\\\\main\\.ts\"? serve' } | ForEach-Object { Stop-Process -Force -Id $_.ProcessId }")
    } else {
      sh('test -f "$1/copies/$2/ran"', copy)
      if (what !== "ran") sh(`rm -r "$1/copies/$2${what === "new" ? "/ran" : ""}"`, copy)
      sh('cd /opt/fenir/packages/server/src; { printf %s "$2"; cat main.ts; } > main.new; cat main.new > main.ts; rm main.new; echo "$3" > /opt/fenir.before/trying', broken, copy)
      sh(process.platform === "darwin" ? "launchctl bootout system/dev.fenir.server" : "systemctl stop fenir")
    }
  }
  /** Changes the databases while the server runs, as its own account. */
  function change(what: string): void {
    const app = windows ? program() : "/opt/fenir", code = `import fs from "node:fs"
      process.chdir(process.argv[1])
      const storage = await import(process.argv[2]), open = (file) => storage.open(file, [])
      ${what}`
    const args = ["--input-type=module", "-e", code, data, pathToFileURL(path.join(app, "packages/server/src/storage.ts")).href]
    if (windows) execFileSync(process.execPath, args)
    else execFileSync("sudo", ["-u", account, "/opt/fenir/node", ...args], { cwd: "/" })
  }
  /** What was saved before the first of them is there after each. */
  const stays = () => change(`if (!open("server.db").prepare("SELECT 1 FROM settings WHERE name = 'update-hours'").get()) throw new Error("What was saved is gone")`)
  /** Whether what GitHub tests here could break more about an update than whether it works at all. If that can't be told, it could. */
  function matters(): boolean {
    if (!["pull_request", "push"].includes(process.env.GITHUB_EVENT_NAME ?? "")) return true
    try {
      return /^(packages\/server\/src\/(newer\/|storage\.ts)|scripts\/(setup|release|stage4)\/|\.github\/workflows\/ci\.yml)/m.test(execFileSync("git", ["diff", "--name-only", "HEAD^1", "HEAD"], { encoding: "utf8" }))
    } catch { return true }
  }
  const was = installed(), people = (await house()).setUp
  async function one(): Promise<void> {
    assert.equal(await update("0.0.7", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp], ["0.0.7", people])
    console.log("Only one update was tried, since nothing about updates changed. CI tries all of them every day.")
  }
  async function all(): Promise<void> {
    assert.equal(await update("0.0.2", false, generateKeyPairSync("ed25519").privateKey), "failed") // someone else's signature
    assert.equal(installed(), was)
    assert.equal(await update("0.0.2", false, key, false), "work") // nobody asked for it in this server, and by itself is off
    assert.equal(installed(), was)
    // By itself and at any hour, as the owner would have chosen it on the page.
    change(`open("server.db").prepare("INSERT INTO settings (name, value) VALUES ('update-hours', ?)").run(JSON.stringify({ alone: true, from: "00:00", to: "00:00" }))`)
    if (windows) {
      // A command is left from own-account.ts, and its runner only says what became of it once its person signs in, which nobody can do here.
      assert.equal(await update("0.0.2", false, key, false), "work")
      change(`for (const s of fs.readdirSync("spaces")) if (fs.existsSync("spaces/" + s + "/space.db")) open("spaces/" + s + "/space.db").exec("UPDATE commands SET state = 'settled', outcome = '{\\"kind\\":\\"unknown\\",\\"why\\":\\"record-lost\\"}' WHERE state <> 'settled'")`)
    }
    assert.equal(await update("0.0.3", true, key, false), "back")
    assert.deepEqual([installed(), (await house()).setUp], [was, people])
    stays()
    const before = windows ? kept() : ""
    assert.equal(await update("0.0.4", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp], ["0.0.4", people])
    stays()
    // What was set aside says whether the version before came back in between.
    const aside = inside("aside").length
    cutOff("new", before)
    assert.equal(await update("0.0.5", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp, inside("aside").length], ["0.0.5", people, aside + 1])
    stays()
    cutOff("ran", before)
    assert.equal(await update("0.0.6", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp, inside("aside").length], ["0.0.6", people, aside + 1])
    stays()
    cutOff("gone", before)
    assert.equal(await update("0.0.7", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp, inside("aside").length], ["0.0.7", people, aside + 1])
    stays()
  }
  try { await (matters() ? all() : one()) } catch (e) {
    try { console.log(windows ? fs.readFileSync(path.join(place, "log.txt"), "utf8") : execFileSync("sudo", ["cat", path.join(place, "log.txt")], { encoding: "utf8" })) } catch { /* there is none */ }
    throw e
  } finally { if (folder) fs.rmSync(folder, { recursive: true, force: true }) }
}
