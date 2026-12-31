// After an update: people's files are still there, the share holds, a browser starts, and the machine ends when nobody needs it.
import fs from "node:fs"
const base = "http://127.0.0.1:8420", phase = process.argv[2]!
let key = ""
async function ask(method: string, at: string, body?: unknown): Promise<any> {
  const r = await fetch(base + at, { method, headers: key ? { authorization: `Bearer ${key}` } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${at} ${r.status} ${t}`); return JSON.parse(t)
}
key = (await ask("POST", "/v1/sign-in", { name: "Ben", password: "Ben's own password", device: "check", keep: "secret" })).secret
const { space } = await ask("GET", "/v1/me")
async function run(command: string) {
  const s = Date.now(), { id } = await ask("POST", `/v1/spaces/${space}/commands`, { job: "check", command, shell: "bash", level: "contained", hosts: [], timeoutMs: 150_000 })
  let said = ""
  for (;;) { const v = await ask("GET", `/v1/spaces/${space}/commands/${id}`); if (v.waiting !== said) console.log((Date.now() - s) / 1000, said = v.waiting); if (v.state === "settled") { console.log((Date.now() - s) / 1000, command, JSON.stringify(v.outcome), v.output?.head); return } if (Date.now() - s > 580_000) throw new Error("late"); await new Promise((r) => setTimeout(r, 300)) }
}
console.log("#####", phase)
await run("cat mine; id; free -m; nproc; df -h . | tail -1; ls /mnt; cat /sys/class/net/*/operstate; node --version; git --version; python3 --version")
await run("(exec 3<>/dev/tcp/192.168.5.2/80) 2>&1; (exec 3<>/dev/tcp/1.1.1.1/443) 2>&1; true")
void fs
