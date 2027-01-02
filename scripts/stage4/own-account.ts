// Checks an installation made by scripts/setup/server.sh or server.ps1 that nobody has set up yet: what its owner's
// commands run as, everyone else's too on Linux, and that they can't read the household's data. It leaves people called Ana, Ben and Gia behind, so
// only for a computer that is thrown away. Run it from the account that ran the setup:
//   node scripts/stage4/own-account.ts <set-up code>
// With LEAVE set, a command of the owner is still running afterwards.
// On Windows, windows-owner.ps1 runs it: once for an owner whose programs all have an administrator's rights, and then,
// with "again" and the account's name, for an ordinary one.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"

const windows = process.platform === "win32"
const [code, account = os.userInfo().username] = process.argv.slice(2), base = "http://127.0.0.1:8420"
const data = windows ? `${process.env.ProgramData}\\Fenir` : process.platform === "darwin" ? "/Library/Application Support/Fenir" : "/var/lib/fenir"
if (!code) throw new Error("Usage: own-account.ts <set-up code>")
let key = ""
async function ask(method: string, at: string, body?: unknown): Promise<any> {
  const r = await fetch(base + at, { method, signal: AbortSignal.timeout(30_000), headers: key ? { authorization: `Bearer ${key}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })
  const answer = await r.json()
  assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(answer)}`)
  return answer
}
const again = code === "again", ana = { name: "Ana", password: "Ana's own password", device: "check", keep: "secret" }
key = (await ask("POST", again ? "/v1/sign-in" : "/v1/set-up", again ? ana : { ...ana, code })).secret
let { space } = await ask("GET", "/v1/me")

/** Without a computer's name, so on Fenir's own. */
async function run(level: "contained" | "trusted", command: string, hosts: string[] = [], shell = windows ? "powershell" : "bash", ms = 180_000) {
  const { id } = await ask("POST", `/v1/spaces/${space}/commands`, { job: "check", command, shell, level, hosts, timeoutMs: 150_000 })
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 200))) {
    const v = await ask("GET", `/v1/spaces/${space}/commands/${id}`)
    if (v.state === "settled") return v
    assert.ok(Date.now() < end, `${command} is still ${v.state}: ${v.waiting}`)
  }
}
// Only who is signed in at the screen can contain commands on Windows. And where all programs can read the server's data, the runner refuses the others.
for (const level of windows ? [again ? "trusted" : "contained"] as const : ["contained", "trusted"] as const) {
  const hello = await run(level, windows ? "(whoami).Split('\\')[-1]" : "id -un")
  // On Windows, contained ones have an account of their own.
  assert.deepEqual([hello.outcome, hello.output?.head.trim()], [{ kind: "ended", exitCode: 0 }, windows && level === "contained" ? "srt-sandbox" : account], `${level}: ${JSON.stringify(hello)}`)
  const app = `${process.env.ProgramFiles}\\Fenir`
  for (const command of windows ? [`Get-ChildItem '${data}'`, `Get-Content '${data}\\server.db'`, `Set-Content '${data}\\x' x`, `Set-Content '${app}\\x' x`, `Add-Content (Get-ChildItem '${app}\\*\\packages\\server\\src\\main.ts')[0] x`] : [`ls "${data}"`, `cat "${data}/server.db"`, `echo x > "${data}/x"`, "echo x >> /opt/fenir/packages/server/src/main.ts"]) {
    const v = await run(level, command)
    assert.ok(v.outcome.kind === "ended" && v.outcome.exitCode !== 0, `${level}: ${command} gave ${JSON.stringify(v)}`)
  }
}
// Tailscale's real program, as far as it goes without someone who signs in there.
if (process.platform === "linux") {
  await ask("PUT", "/v1/away/tailscale")
  for (const end = Date.now() + 180_000; ; await new Promise((r) => setTimeout(r, 1000))) {
    const t = await ask("GET", "/v1/away/tailscale")
    if (t.step === "sign-in" && /^https:\/\/login\.tailscale\.com\/a\/\w+$/.test(t.link ?? "")) break
    assert.ok(Date.now() < end, `Tailscale isn't ready for signing in: ${JSON.stringify(t)}`)
  }
  console.log("Tailscale is installed and waits for someone to sign in")
}
if (windows && !again) {
  assert.match((await run("trusted", "whoami")).outcome.why, /could read everyone's data/)
  // Its task starts the runner again within a minute, also while what the last one started still runs, and that ends as it should.
  const long = run("contained", "Start-Sleep 80; 'still here'")
  await new Promise((r) => setTimeout(r, 15_000))
  const ended = spawnSync("powershell", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'runner.src.main.ts.? run ' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }"], { encoding: "utf8" })
  assert.match(ended.stdout, /^\d+\s*$/, ended.stderr)
  const { outcome, output } = await long
  assert.deepEqual([outcome, output?.head.trim()], [{ kind: "ended", exitCode: 0 }, "still here"])
}
const runners = (await ask("GET", "/v1/runners")).runners as { kind: string; connection: string }[]
// The household's hasn't started yet, since nobody has needed it.
assert.deepEqual(runners.map((r) => [r.kind, r.connection]).sort(), [["household", "disconnected"], ["local", "connected"]])

// On a Mac or PC they are in a machine that is made now, which takes some minutes. GitHub's usual Macs can't run one.
if (process.platform === "linux" || process.env.HOUSEHOLD) {
  const mine = os.homedir(), left = `${mine}/.fenir-check`
  fs.writeFileSync(left, "x", { mode: 0o644 })
  const joined: { key: string; space: string }[] = []
  const owner = key
  for (const [name, role] of [["Ben", "member"], ["Gia", "guest"]] as const) {
    key = owner
    const { code } = await ask("POST", "/v1/invites", { name, role })
    key = ""
    key = (await ask("POST", "/v1/join", { code, password: `${name}'s own password`, device: "check", keep: "secret" })).secret
    joined.push({ key, space: (await ask("GET", "/v1/me")).space })
  }
  const [ben, gia] = joined as [typeof joined[0], typeof joined[0]]
  const as = (who: typeof ben, command: string, hosts: string[] = []) => { key = who.key; space = who.space; return run("contained", command, hosts, "bash", 900_000) }
  const hello = await as(ben, "id -un; echo ben > mine; pwd")
  const [account, work] = hello.output.head.trim().split("\n")
  assert.deepEqual([hello.outcome, account], [{ kind: "ended", exitCode: 0 }, "fenir-home"])
  assert.deepEqual((await as(ben, "cat mine")).output.head.trim(), "ben")
  for (const command of [`ls "${data}"`, `cat "${data}/server.db"`, `ls "${mine}"`, `cat "${left}"`, `cat "${work}/mine"`, "ls /var/lib/fenir-home/runner/records", `ls "${work}"`, "cat /var/lib/fenir-home/runner/identity.json", "curl -s -m 5 http://127.0.0.1:8420/v1/house", "echo x >> /opt/fenir/packages/runner/src/main.ts"]) {
    const v = await as(gia, command)
    assert.ok(v.outcome.kind === "ended" && v.outcome.exitCode !== 0, `Gia: ${command} gave ${JSON.stringify(v)}`)
  }
  // Out through the filter, which is on this side, and only to the sites that were named.
  assert.match((await as(ben, "curl -s -m 30 -o /dev/null -w '%{http_code}' https://nodejs.org/", ["nodejs.org"])).output.head, /^[23]/)
  assert.notEqual((await as(ben, "curl -s -m 10 https://nodejs.org/")).outcome.exitCode, 0)
  if (process.platform === "linux") {
  // Only its own account can look into the share, so this asks as root.
  const share = (name: string) => spawnSync("sudo", ["-n", "cat", `/sys/fs/cgroup/system.slice/fenir-household.service/person-${gia.space}/${name}`], { encoding: "utf8" }).stdout
  const sleeps = as(gia, "sleep 3")
  for (const end = Date.now() + 20_000; !share("cgroup.procs"); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, "Gia's command has no share of its own")
  assert.match(share("memory.max"), /^\d+$/m)
  await sleeps
  }
  fs.rmSync(left)
  console.log("Everyone else's run as fenir-home, and one person's couldn't reach another's, the owner's or the server's.")
}
if (process.env.LEAVE) { // for trying the removal
  key = (await ask("POST", "/v1/sign-in", ana)).secret
  space = (await ask("GET", "/v1/me")).space
  const { id } = await ask("POST", `/v1/spaces/${space}/commands`, { job: "check", command: windows ? "Start-Sleep 987" : "sleep 987", shell: windows ? "powershell" : "bash", level: "trusted", hosts: [], timeoutMs: 1_000_000 })
  for (const end = Date.now() + 60_000; (await ask("GET", `/v1/spaces/${space}/commands/${id}`)).state !== "running"; await new Promise((r) => setTimeout(r, 200))) assert.ok(Date.now() < end, "The command that should go on didn't start")
}
console.log(`The owner's commands run as ${windows && !again ? "srt-sandbox" : account}, and none could read or change the server's data or its program.`)
