// Fenir's tools on a real Claude plan, on the computer where Fenir runs, as the user it runs as:
//   node scripts/stage3/claude-tools.ts --dir <the server's folder> --space <whose> [--claude <program>] [--model sonnet]
// Worth running with each new version of Claude Code. It takes five short requests of that person's plan, with their yes.
// It reads no chat and changes nothing of Fenir's: it starts Claude Code as Fenir does, in the person's folder, where they are signed in.
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { parseArgs } from "node:util"
import type { AskRequest, Message, Tool } from "../../packages/engine/src/types.ts"
import { openClaude } from "../../packages/server/src/claude.ts"
import type { Access, Server } from "../../packages/server/src/storage.ts"

const { values } = parseArgs({ options: { dir: { type: "string" }, space: { type: "string" }, claude: { type: "string", default: "claude" }, model: { type: "string", default: "sonnet" } } })
if (!values.dir || !values.space || !fs.existsSync(path.join(values.dir, "claude", values.space))) throw new Error("Usage: --dir <the server's folder> --space <the space of someone who is signed in>")
// All that openClaude asks of a server. The real one isn't opened beside the running one.
const server = { dir: values.dir, setting: () => "on", space() {}, db: { prepare: () => ({ get: () => ({ space: values.space, role: "owner" }) }) } } as unknown as Server
const a = { person: "check", space: values.space } as Access, claude = openClaude(server, [values.claude])
const input = { type: "object", properties: { text: { type: "string" } }, required: ["text"] }
const tools: Tool[] = [{ name: "remember", description: "Saves something that the person wants you to remember.", input }, { name: "search_memory", description: "Finds what you remember. Always look here before you say that you don't know.", input }]
// Long enough for the plan to keep it, and new each time, so that an earlier run doesn't count.
const system = `You are a personal assistant. Answer in one short sentence. This is check ${Date.now()}.\n\n${Array.from({ length: 150 }, (_, i) => `${i + 1}. When the person asks about subject ${i + 1}, stay with what is known and say so if you aren't sure.`).join("\n")}`
const messages: Message[] = []
let failed = false
const must = (ok: boolean, what: string) => { console.log(`${ok ? "ok    " : "FAILED"} ${what}`); if (!ok) failed = true }

async function ask(more: Partial<AskRequest> = {}) {
  const from = Date.now(), r = await claude.ask(a, { model: values.model, system, messages, tools, signal: AbortSignal.timeout(90_000), write() {}, heard() {}, ...more })
  console.log(`       ${Date.now() - from} ms, ${JSON.stringify(r.tokens)}, said ${JSON.stringify(r.text)}, called ${JSON.stringify(r.calls.map(({ name, input }) => ({ name, input })))}`)
  messages.push({ from: "model", kept: r.kept })
  return r
}
/** Starts Claude Code with the same words and lets it be. How many requests it makes by itself. */
async function alone(): Promise<number> {
  let args: string[] = [], env: NodeJS.ProcessEnv = {}, pid: number | undefined
  const folder = path.join(path.resolve(values.dir!), "claude", values.space!), seen = path.join(fs.mkdtempSync(path.join(folder, "check-")), "seen.json"), prompt = `${seen}.txt`
  // Takes down how Fenir starts it, so that this can't differ.
  const look = openClaude(server, [process.execPath, "-e", `require("fs").writeFileSync(${JSON.stringify(seen)}, JSON.stringify([process.argv.slice(1), process.env]))`, "--"])
  try {
    await look.ask(a, { model: values.model, system, messages: [], tools, signal: AbortSignal.timeout(20_000), write() {}, heard() {} }).catch(() => {});
    [args, env] = JSON.parse(fs.readFileSync(seen, "utf8"))
    fs.writeFileSync(prompt, system, { mode: 0o600 })
    args[args.indexOf("--system-prompt-file") + 1] = prompt
    env.TMPDIR = env.TEMP = env.TMP = fs.mkdtempSync(path.join(folder, "tmp-")) // the first one took its own along
    const child = spawn(values.claude, args, { cwd: path.join(folder, "work"), env, stdio: ["pipe", "pipe", "ignore"] }), tell = (x: object) => child.stdin.write(`${JSON.stringify(x)}\n`)
    const ended = new Promise((r, no) => { child.on("close", r); child.on("error", no); child.stdin.on("error", () => {}) })
    let begun = 0
    pid = child.pid
    tell({ type: "control_request", request_id: "begin", request: { subtype: "initialize", sdkMcpServers: ["fenir"] } })
    createInterface({ input: child.stdout }).on("line", (line) => {
      const l = JSON.parse(line), m = l.request?.message
      if (l.event?.type === "message_start") begun++
      if (!m) return
      const list = m.method === "tools/list", result = m.method === "initialize" ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fenir", version: "1" } } : list ? { tools: [{ ...tools[0], inputSchema: input }] } : {}
      // The call fails at once, so that nothing but its own limit keeps it from going on.
      tell({ type: "control_response", response: { subtype: "success", request_id: l.request_id, response: { mcp_response: { jsonrpc: "2.0", id: m.id ?? 0, ...(m.method === "tools/call" ? { error: { code: -32000, message: "No." } } : { result }) } } } })
      if (list) tell({ type: "user", message: { role: "user", content: [{ type: "text", text: "Remember that I like green tea. Use your tool." }] } })
    })
    await Promise.race([ended, new Promise((r) => { setTimeout(r, 20_000).unref() })])
    child.kill("SIGKILL")
    await ended
    return begun
  } finally {
    look.close()
    for (const f of [path.dirname(seen), env.TMPDIR, pid && path.join(folder, "claude", "sessions", `${pid}.json`)]) if (f) fs.rmSync(f, { recursive: true, force: true })
  }
}

try {
  messages.push({ from: "person", text: "Please remember that my favorite tea is Gyokuro." })
  const one = await ask()
  must(one.calls.length > 0 && one.calls.every((c) => c.name === "remember" && c.problem === undefined), "it asks for the tool")
  must(!!one.tokens?.input && !!one.tokens.output, "that turn is counted")
  for (const c of one.calls) messages.push({ from: "tool", call: c.id, name: c.name, text: "Saved." })
  const two = await ask()
  must(!two.calls.length && !!two.text && !/<\/?(you|call|result|person)\b/.test(two.text), "it goes on from the result, without tags")
  must((two.tokens?.cached ?? 0) > 0.8 * (one.tokens?.input ?? Infinity), "the plan reuses what it read for the first request")
  messages.push({ from: "person", text: "Which tea do I like best?" })
  const three = await ask({ answerNow: true })
  must(/gyokuro/i.test(three.text) && !three.calls.length, "it knows what was said, and answers without a tool when told to")
  must((three.tokens?.cached ?? 0) > (two.tokens?.cached ?? 0), "the plan reuses the longer chat too")
  const requests = await alone()
  must(requests === 1, `left alone after a call, Claude Code makes no second request (${requests})`)
  must(await claude.signedIn(a, AbortSignal.timeout(30_000)), "the person is still signed in")
} finally { claude.close() }
process.exitCode = failed ? 1 : 0
