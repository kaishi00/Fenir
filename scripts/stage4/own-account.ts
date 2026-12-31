// Checks an installation made by scripts/setup/server.sh that nobody has set up yet: what its owner's
// commands run as, everyone else's too on Linux, and that they can't read the household's data. It leaves people called Ana, Ben and Gia behind, so
// only for a computer that is thrown away. Run it from the account that ran the setup:
//   node scripts/stage4/own-account.ts <set-up code>
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"

const [code] = process.argv.slice(2), base = "http://127.0.0.1:8420", data = process.platform === "darwin" ? "/Library/Application Support/Fenir" : "/var/lib/fenir"
if (!code) throw new Error("Usage: own-account.ts <set-up code>")
let key = ""
async function ask(method: string, at: string, body?: unknown): Promise<any> {
  const r = await fetch(base + at, { method, signal: AbortSignal.timeout(30_000), headers: key ? { authorization: `Bearer ${key}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })
  const answer = await r.json()
  assert.equal(r.status, 200, `${method} ${at}: ${JSON.stringify(answer)}`)
  return answer
}
key = (await ask("POST", "/v1/set-up", { code, name: "Ana", password: "Ana's own password", device: "check", keep: "secret" })).secret
let { space } = await ask("GET", "/v1/me")

/** Without a computer's name, so on Fenir's own. */
async function run(level: "contained" | "trusted", command: string) {
  const { id } = await ask("POST", `/v1/spaces/${space}/commands`, { job: "check", command, shell: "bash", level, hosts: [], timeoutMs: 30_000 })
  for (const end = Date.now() + 60_000; ; await new Promise((r) => setTimeout(r, 200))) {
    const v = await ask("GET", `/v1/spaces/${space}/commands/${id}`)
    if (v.state === "settled") return v
    assert.ok(Date.now() < end, `${command} is still ${v.state}`)
  }
}
for (const level of ["contained", "trusted"] as const) {
  const hello = await run(level, "id -un")
  assert.deepEqual([hello.outcome, hello.output?.head.trim()], [{ kind: "ended", exitCode: 0 }, os.userInfo().username], level)
  for (const command of [`ls "${data}"`, `cat "${data}/server.db"`, `echo x > "${data}/x"`, "echo x >> /opt/fenir/packages/server/src/main.ts"]) {
    const v = await run(level, command)
    assert.ok(v.outcome.kind === "ended" && v.outcome.exitCode !== 0, `${level}: ${command} gave ${JSON.stringify(v)}`)
  }
}
const runners = (await ask("GET", "/v1/runners")).runners as { kind: string; connection: string }[]
// The household's hasn't started yet, since nobody has needed it.
assert.deepEqual(runners.map((r) => [r.kind, r.connection]).sort(), [...(process.platform === "linux" ? [["household", "disconnected"]] : []), ["local", "connected"]])

if (process.platform === "linux") {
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
  const as = (who: typeof ben, command: string) => { key = who.key; space = who.space; return run("contained", command) }
  const hello = await as(ben, "id -un; echo ben > mine; pwd")
  const [account, work] = hello.output.head.trim().split("\n")
  assert.deepEqual([hello.outcome, account], [{ kind: "ended", exitCode: 0 }, "fenir-home"])
  assert.deepEqual((await as(ben, "cat mine")).output.head.trim(), "ben")
  for (const command of [`ls "${data}"`, `cat "${data}/server.db"`, `ls "${mine}"`, `cat "${left}"`, `cat "${work}/mine"`, "ls /var/lib/fenir-home/runner/records", `ls "${work}"`, "cat /var/lib/fenir-home/runner/identity.json", "curl -s -m 5 http://127.0.0.1:8420/v1/house", "echo x >> /opt/fenir/packages/runner/src/main.ts"]) {
    const v = await as(gia, command)
    assert.ok(v.outcome.kind === "ended" && v.outcome.exitCode !== 0, `Gia: ${command} gave ${JSON.stringify(v)}`)
  }
  // Only its own account can look into the share, so this asks as root.
  const share = (name: string) => spawnSync("sudo", ["-n", "cat", `/sys/fs/cgroup/system.slice/fenir-household.service/person-${gia.space}/${name}`], { encoding: "utf8" }).stdout
  const sleeps = as(gia, "sleep 3")
  for (const end = Date.now() + 20_000; !share("cgroup.procs"); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, "Gia's command has no share of its own")
  assert.match(share("memory.max"), /^\d+$/m)
  await sleeps
  fs.rmSync(left)
  console.log("Everyone else's run as fenir-home, and one person's couldn't reach another's, the owner's or the server's.")
}
console.log(`The owner's commands run as ${os.userInfo().username}, and none could read or change the server's data or its program.`)
