// What a server that is told to stop leaves behind, with real processes.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { folder, kill, running, until, windows } from "../../runner/test/helpers.ts"

const skip = windows && "Windows has no signal for it, and the stand-in for Claude Code is started by a shell script"

test("a server that is told to stop ends a Claude Code that waits for someone to sign in", { skip }, async (t) => {
  const at = folder(t), claude = path.join(at, "claude"), pid = path.join(at, "pid")
  fs.writeFileSync(claude, `#!/bin/sh\necho $$ > "${pid}"\nexec "${process.execPath}" "${path.join(import.meta.dirname, "claude-stand-in.ts")}" "${path.join(at, "log")}" "$@"\n`, { mode: 0o755 })
  const server = spawn(process.execPath, [path.join(import.meta.dirname, "..", "src", "main.ts"), "serve", "--dir", path.join(at, "server"), "--port", "0", "--no-downloads", "--claude", claude], { stdio: ["ignore", "pipe", "inherit"] })
  t.after(async () => { if (server.exitCode === null && server.signalCode === null) await kill(server) })
  let out = ""
  server.stdout.on("data", (d) => { out += d })
  await until("the server", () => /Listening on \S+\s/.test(out))
  let secret = ""
  const ask = async (method: string, to: string, body: object): Promise<any> => {
    const res = await fetch(`${/Listening on (\S+)/.exec(out)![1]}${to}`, { method, headers: secret ? { authorization: `Bearer ${secret}` } : {}, body: JSON.stringify(body) }), said = await res.json() as any
    assert.ok(res.ok, said.error)
    return said
  }
  secret = (await ask("POST", "/v1/set-up", { code: /code: (\S+)/.exec(out)![1], name: "Ana", password: "a password of her own", device: "A script", keep: "secret" })).secret
  await ask("PUT", "/v1/claude/plans", { on: true })
  assert.equal((await ask("POST", "/v1/claude/sign-in", {})).open, true)
  const waiting = Number(fs.readFileSync(pid, "utf8"))
  assert.ok(running(waiting))

  const ended = once(server, "exit"), begun = performance.now()
  server.kill("SIGTERM")
  assert.deepEqual(await ended, [0, null])
  assert.ok(performance.now() - begun < 2500, "It ended only when its time was up") // which is after 3 seconds
  await until("Claude Code to end", () => !running(waiting))
})
