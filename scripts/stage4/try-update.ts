// For a computer that is thrown away, where a release is installed whose list of keys holds one made here. Tries updates as
// they happen: the server's folder gets what the server puts there, and what may replace programs does the rest by itself.
//   node scripts/stage4/try-update.ts key <folder>               gives an unpacked release a key of its own, before it is packed
//   node scripts/stage4/try-update.ts go <folder> <scratch>      with that release installed: one that doesn't start, and one that does
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createPrivateKey, generateKeyPairSync } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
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
  async function update(version: string, breaks: boolean, by = key, now = true): Promise<string> {
    const files = path.join(scratch!, `files-${version}`), name = `fenir-${version}-${system}`, folder = path.join(scratch!, name)
    fs.mkdirSync(files, { recursive: true })
    fs.cpSync(release!, folder, { recursive: true, verbatimSymlinks: true })
    fs.rmSync(path.join(folder, "node_modules", "@fenir"), { recursive: true, force: true }) // made by installing it on Windows
    fs.writeFileSync(path.join(folder, "release.json"), fs.readFileSync(path.join(release!, "release.json"), "utf8").replace(/"version":\s*"[^"]*"/, `"version":"${version}"`))
    if (breaks) fs.appendFileSync(path.join(folder, "packages/server/src/main.ts"), '\nif (process.argv.includes("serve")) throw new Error("broken on purpose")\n')
    const file = `${name}.${windows ? "zip" : "tar.xz"}`
    execFileSync(windows ? path.join(process.env.SystemRoot!, "System32", "tar.exe") : "tar", [windows ? "-acf" : "-cJf", path.join(files, file), "-C", scratch!, name], { env: { ...process.env, XZ_OPT: "-0" } })
    fs.rmSync(folder, { recursive: true, force: true })
    await list(version, "abc", files)
    const of = fs.readFileSync(path.join(files, "fenir.json"), "utf8"), before = said()?.at, wanted = path.join(files, "wanted.json")
    fs.writeFileSync(wanted, JSON.stringify({ version, file, now, of, signature: signed(of, by) })) // what `ask` in apply.ts writes
    put(path.join(files, file), file)
    put(wanted, "wanted.json")
    for (const end = Date.now() + 360_000; ;) {
      const s = said()
      if (s && s.at !== before) { console.log(`${version}: ${s.outcome}`); return s.outcome }
      if (Date.now() > end) throw new Error(`Nothing came of ${version}`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  const was = installed()
  try {
    assert.equal(await update("0.0.2", false, generateKeyPairSync("ed25519").privateKey), "failed") // someone else's signature
    assert.equal(installed(), was)
    assert.equal(await update("0.0.2", false, key, false), "work") // nobody asked for it in this server, and by itself is off
    assert.equal(installed(), was)
    // By itself and at any hour, as the owner would have chosen it on the page.
    const hours = `new (require("node:sqlite").DatabaseSync)(process.argv[1]).prepare("INSERT INTO settings (name, value) VALUES ('update-hours', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(JSON.stringify({ alone: true, from: "00:00", to: "00:00" }))`, db = path.join(data, "server.db")
    if (windows) execFileSync(process.execPath, ["-e", hours, db])
    else execFileSync("sudo", ["-u", account, "/opt/fenir/node", "-e", hours, db], { cwd: "/" })
    assert.equal(await update("0.0.3", true, key, false), "back")
    assert.deepEqual([installed(), (await house()).setUp], [was, true])
    assert.equal(await update("0.0.4", false), "installed")
    assert.deepEqual([installed(), (await house()).setUp], ["0.0.4", true])
  } catch (e) {
    try { console.log(windows ? fs.readFileSync(path.join(place, "log.txt"), "utf8") : execFileSync("sudo", ["cat", path.join(place, "log.txt")], { encoding: "utf8" })) } catch { /* there is none */ }
    throw e
  }
}
