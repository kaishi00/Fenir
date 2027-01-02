// Checks the command `fenir` on Windows as people use it, after own-account.ts left Ana, Ben and Gia there. For windows-owner.ps1, and only
// for a computer that is thrown away:
//   node scripts/stage4/fenir-command.ts <fenir.exe>
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

const program = process.argv[2]!, base = "http://127.0.0.1:8420", empty = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-command-"))
// Programs of the folder that it is called in, which must not take the place of Windows' own.
for (const name of ["powershell.exe", "powershell.cmd", "node.exe"]) fs.writeFileSync(path.join(empty, name), "not a program")
function fenir(...words: string[]): { code: number | null; said: string } {
  const r = spawnSync(program, words, { encoding: "utf8", cwd: empty, input: "\n", timeout: 120_000 })
  return { code: r.status, said: `${r.stdout}${r.stderr}${r.error ?? ""}` }
}
const post = async (at: string, body: unknown, key = ""): Promise<{ status: number; answer: any }> => { const r = await fetch(base + at, { method: "POST", headers: key ? { authorization: `Bearer ${key}` } : {}, body: JSON.stringify(body) }); return { status: r.status, answer: await r.json() } }
const signIn = (name: string, password: string) => post("/v1/sign-in", { name, password, device: "check", keep: "secret" })
const nameOf = async (key: string): Promise<string> => ((await (await fetch(`${base}/v1/me`, { headers: { authorization: `Bearer ${key}` } })).json()) as { name: string }).name

const status = fenir("status")
assert.ok(status.code === 0 && /Fenir .+ runs at/.test(status.said), status.said)
assert.match(fenir("code").said, /set up already/)
for (const wrong of [["nonsense"], ["remove", "--approved"], ["remove", "--data", "x"]]) { const r = fenir(...wrong); assert.ok(r.code === 1 && r.said.includes("fenir password"), r.said) }

// Nothing that is typed is a command, whoever reads it on the way.
const left = path.join(empty, "left.txt")
for (const name of [`Ben&echo x>${left}`, `Ben" & echo x>"${left}`, `$(Set-Content '${left}' x)`, "100% %PATH% ^ | <x", "Ben\\", "Jürgen O'Neil"]) {
  const r = fenir("password", name)
  assert.ok(r.code !== 0 && r.said.includes("Nobody here is called") && !r.said.includes("#"), `${name}: ${r.said}`)
  assert.equal(fs.existsSync(left), false, name)
}

for (const none of ["", " ", "\n", "Be\nn"]) { const r = fenir("password", none); assert.ok(r.code !== 0 && !r.said.includes("#"), `${JSON.stringify(none)}: ${r.said}`) }

const db = new DatabaseSync(path.join(process.env.ProgramData!, "Fenir", "server.db"), { readOnly: true }), id = (name: string) => (db.prepare("SELECT id FROM people WHERE name = ?").get(name) as { id: string }).id
const script = path.join(path.dirname(program), "..", fs.readdirSync(path.join(path.dirname(program), "..")).filter((f) => /^\d{8}-\d{6}$/.test(f)).sort().at(-1)!, "scripts", "setup", "fenir.ps1")
const approved = (...words: string[]): { code: number | null; said: string } => { const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "approved", ...words.map((w) => `+${Buffer.from(w).toString("base64")}`)], { encoding: "utf8", input: "\n" }); return { code: r.status, said: `${r.stdout}${r.stderr}` } }

// A name that is nearly someone's is nobody's, and the same one without the mistake is theirs.
const invited = await post("/v1/invites", { name: "Mary Ann", role: "member" }, (await signIn("Ana", "Ana's own password")).answer.secret)
assert.equal((await post("/v1/join", { code: invited.answer.code, password: "Mary Ann's own password", device: "check", keep: "secret" })).status, 200)
for (const by of [fenir, approved]) {
  for (const near of [["Mary\nAnn"], ["Mary", "\n", "Ann"], ["Mary  Ann"]]) { const r = by("password", ...near); assert.ok(r.code !== 0 && !r.said.includes("#"), `${JSON.stringify(near)}: ${r.said}`) }
  const r = by("password", "Mary Ann")
  assert.ok(r.code === 0 && /Mary Ann can choose a new password/.test(r.said) && /\/join#\S+/.test(r.said), r.said)
}

// One person's new password is theirs alone, also by the part that an administrator approves.
for (const [name, other, said] of [["Ben", "Gia", fenir("password", "Ben").said], ["Gia", "Ben", approved("password", id("Gia")).said]] as const) {
  const code = /\/join#(\S+)/.exec(said)?.[1]
  assert.ok(code, said)
  const before = name === "Ben" ? "Gia's own password" : "Ben's new password"
  const r = await post("/v1/join", { code, password: `${name}'s new password`, device: "check", keep: "secret" })
  assert.equal(r.status, 200, JSON.stringify(r.answer))
  assert.equal(await nameOf(r.answer.secret), name)
  assert.equal((await signIn(name, `${name}'s own password`)).status === 200, false)
  assert.equal((await signIn(name, `${name}'s new password`)).status, 200)
  assert.equal((await signIn(other, before)).status, 200, `${other}'s password changed too`)
}
assert.equal((await signIn("Ana", "Ana's own password")).status, 200)
db.close()
console.log("The command fenir does what it says, to the one it was asked for.")
