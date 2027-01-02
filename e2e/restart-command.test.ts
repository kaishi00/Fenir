// A restart while a bot waits for its command: the real server and the real runner as programs, both ended and started again, and a model
// that runs a command anew whenever it hears that one failed. The command has to be run once, and its bot to get what really came of it.
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { test } from "node:test"
import { parseBots, parseModels, parseSteps } from "@fenir/protocol"
import { folder, kill, lines, tally, until, windows } from "../packages/runner/test/helpers.ts"
import { openPairing } from "../packages/server/src/pairing.ts"
import { house } from "./house.ts"

const main = path.join(import.meta.dirname, "..", "packages", "runner", "src", "main.ts")

/** In OpenAI's format. It follows what its tools say, as a bot would. */
async function worker(command: string) {
  const w = { heard: [] as string[], address: "", close: () => { server.closeAllConnections(); server.close() } }
  const server = http.createServer(async (req, res) => {
    let raw = ""
    for await (const part of req) raw += part
    if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); return void res.end(JSON.stringify({ data: [{ id: "small", max_input_tokens: 200_000 }] })) }
    const body = JSON.parse(raw), results = body.messages.filter((m: any) => m.role === "tool").map((m: any) => (typeof m.content === "string" ? m.content : m.content.map((c: any) => c.text).join(""))) as string[], last = results.at(-1)
    if (results.length > w.heard.length) w.heard = results
    const code = /\bcode (?:is )?(f-[0-9a-f]{8})/.exec(last ?? "")?.[1]
    const next = last?.startsWith("Write your last words") ? undefined : last?.startsWith("exit 0") ? { name: "end_task", arguments: '{"how":"done"}' }
      : { name: "run", arguments: JSON.stringify(code ? { code, minutes: 30 } : { command }) }
    const chunk = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ id: "a", object: "chat.completion.chunk", model: "small", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
    res.writeHead(200, { "content-type": "text/event-stream" })
    res.end(`${chunk({ role: "assistant", ...(next && body.tools?.length ? { tool_calls: [{ index: 0, id: `call_${w.heard.length}`, type: "function", function: next }] } : { content: "All good." }) })}${chunk({}, next && body.tools?.length ? "tool_calls" : "stop")}data: [DONE]\n\n`)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  w.address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  return w
}

for (const how of ["stopped", "killed"] as const) test(`the server and its runner ${how} twice while a bot waits: it goes on with the same command and gets its result`, { tags: ["commands.restart"], timeout: 120_000 }, async (t) => {
  const at = folder(t), ran = path.join(at, "ran"), go = path.join(at, "go")
  const w = await worker(`${tally(ran)}; ${windows ? `while (!(Test-Path '${go}')) { Start-Sleep -Milliseconds 200 }` : `while [ ! -e '${go}' ]; do sleep 0.2; done`}; echo really over`)
  t.after(() => w.close())
  const h = await house(t), client = await h.owner("Ana"), dir = path.join(at, "runner")
  let secret = "", runner: ChildProcess
  h.runner = true
  await h.inside((server) => { secret = openPairing(server).handOver() }) // as for a runner with an account of its own
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, "identity.json"), JSON.stringify({ address: h.base, secret }))
  const begin = () => { runner = spawn(process.execPath, [main, "run", "--dir", dir], { stdio: "ignore" }) }
  /** The runner on a server's own computer just ends with its server, and never ends its commands. Only one on another computer takes a SIGTERM for a shutdown. */
  const end = () => Promise.all([how === "killed" ? h.kill() : h.stop(), kill(runner)])
  begin()
  t.after(async () => { fs.writeFileSync(go, ""); if (runner.exitCode === null && runner.signalCode === null) await kill(runner) })
  await client.ok("POST", "/v1/accounts", { id: randomUUID(), kind: "address", provider: "openai", name: "Home server", address: w.address })
  const model = parseModels(await client.ok("GET", "/v1/models")).models[0]!.ref, bot = parseBots(await client.ok("GET", "/v1/bots"))[0]!, task = randomUUID()
  await client.ok("PATCH", `/v1/bots/${bot.id}`, { model, commands: "trusted" })
  await client.ok("POST", "/v1/tasks", { id: task, from: bot.chat, goal: "Build it" })
  await until("it to run", () => fs.existsSync(ran) && lines(ran).length === 1, 30_000)

  // The first time it waits in the call that started it, and then with its code.
  for (const n of [1, 2]) {
    await end()
    await h.start()
    begin()
    await until(`what it hears after restart ${n}`, () => w.heard.length === n, 30_000)
    assert.match(w.heard.at(-1)!, /^Fenir was restarted\. That ended only this wait, and not the command, which (?:goes on by itself|begins by itself or runs already)\. Don't run it again\. To go on waiting for the same one, call this with the code f-[0-9a-f]{8}\.$/)
    await until("it to wait again", async () => (await client.ok("GET", `/v1/chats/${task}/messages`)).messages.at(-1).work?.now?.tool === "run", 30_000)
  }
  fs.writeFileSync(go, "")
  await until("the end of the task", async () => (await client.ok("GET", `/v1/chats/${task}`)).chat.task.state === "done", 60_000)
  assert.match(w.heard[2]!, /^exit 0\n<outside>\nreally over/)
  assert.equal(lines(ran).length, 1, "it was run once")
  const answers = (await client.ok("GET", `/v1/chats/${task}/messages`)).messages.filter((m: any) => m.from === "model"), steps = (await Promise.all(answers.map(async (m: any) => parseSteps(await client.ok("GET", `/v1/chats/${task}/messages/${m.id}/steps`))))).flat().filter((s) => s.kind === "tool" && s.tool === "run")
  assert.deepEqual(steps.map((s) => s.kind === "tool" && [s.failed, s.cut]), [[undefined, "over"], [undefined, "over"], [undefined, undefined]])
})
