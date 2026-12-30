// Stands in for Claude Code: node claude-stand-in.ts <log> <what Claude Code gets>.
// It speaks as version 2.1.358 did to a stand-in API, and logs what it was given.
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { text } from "node:stream/consumers"

const [log, ...args] = process.argv.slice(2) as [string, ...string[]]
const config = process.env.CLAUDE_CONFIG_DIR!, saved = path.join(config, ".credentials.json")
const login = fs.existsSync(saved) ? fs.readFileSync(saved, "utf8") : null
const note = (more: object) => fs.appendFileSync(log, `${JSON.stringify({ args, config, login, ...more })}\n`)
const say = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`)
const event = (e: object) => say({ type: "stream_event", event: e })
const after = (ms: number) => new Promise((r) => setTimeout(r, ms))

if (args[0] === "auth") {
  note({})
  if (args[1] === "login" && fs.existsSync(`${log}.cancel`)) process.exit(1)
  if (args[1] === "login") {
    let code = ""
    if (process.env.BROWSER) { // from a person's own device
      note({ browser: process.env.BROWSER })
      process.stdout.write("Opening browser to sign in…\n")
      process.stdout.write("If the browser didn't open, visit:\nhttps://claude.example/oauth/authorize?code=true&state=1\nPaste code here if prompted > ")
      for await (const line of createInterface({ input: process.stdin })) {
        if (line.includes("#")) { code = line; break }
        process.stderr.write("That doesn't look like the full code. Copy all of it, including the # in the middle.\n")
      }
      if (!code) await after(600_000) // it goes on waiting, also when nobody can type any more
      if (!code.startsWith("good")) { process.stderr.write("Couldn't log in: That code wasn't accepted.\n"); process.exit(1) }
      process.stdout.write("Login successful.\n")
    }
    fs.writeFileSync(saved, `login-${code}${randomUUID()}`)
    process.stdin.destroy()
  }
  if (args[1] === "logout") fs.rmSync(saved, { force: true })
  if (args[1] === "status" && fs.existsSync(`${log}.broken`)) process.exit(1)
  if (args[1] === "status") {
    say({ loggedIn: login !== null, ...(login === null ? {} : { email: `${login}@example.com` }) })
    process.exitCode = login === null ? 1 : 0
  }
} else {
  const given = JSON.parse((await text(process.stdin)).trim())
  if (given.type === "control_request") {
    note({ list: true })
    if (fs.existsSync(`${log}.no-list`)) process.exit(1)
    say({ type: "control_response", response: { subtype: "success", request_id: given.request_id, response: { models: [{ value: "sonnet", resolvedModel: "claude-sonnet-5-6", displayName: "Sonnet", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] }, { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", supportsEffort: true, supportedEffortLevels: ["low", "high"], supportsFastMode: true }] } } })
  } else {
    const file = args[args.indexOf("--system-prompt-file") + 1]!, blocks = given.message.content.map((b: { text: string }) => b.text) as string[]
    note({ asked: blocks, system: fs.readFileSync(file, "utf8"), env: process.env, cwd: process.cwd() })
    const ask = /^<person>\n([^]*)\n<\/person>/.exec(blocks.at(-1)!)![1]!
    const failed = (status: number | null, result: string, error?: string) => {
      say({ type: "assistant", message: { model: "<synthetic>" }, ...(error ? { error } : {}) })
      say({ type: "result", subtype: "success", is_error: true, api_error_status: status, result })
      process.exitCode = 1
    }
    const begin = () => event({ type: "message_start", message: { id: "msg_1", usage: { input_tokens: 10, output_tokens: 1, ...(ask === "no cache" ? {} : { cache_read_input_tokens: 3 }), cache_creation_input_tokens: 4 } } })
    const write = (t: string) => event({ type: "content_block_delta", delta: { type: "text_delta", text: t } })
    const stop = (why: string) => event({ type: "message_delta", delta: { stop_reason: why }, usage: { output_tokens: 5 } })
    const errors: Record<string, [number, string]> = { busy: [529, "API Error: 529 busy"], limit: [429, "You've hit your limit"], ended: [401, "Unauthorized"], refuse: [400, "Bad request"], gone: [404, "No such model"] }
    if (!login) failed(null, "Not logged in", "authentication_failed")
    else if (errors[ask]) failed(...errors[ask])
    else {
      begin()
      if (ask === "break off") process.exit(1)
      if (ask === "wait") { write("So far"); await after(60_000) }
      if (ask === "too long") { write("Cut"); stop("max_tokens"); await after(2000); note({ again: true }) }
      const said = ask === "who" ? login : ask.replace(/^say /, "")
      write(said.slice(0, 2))
      write(said.slice(2))
      stop("end_turn")
      say({ type: "result", subtype: "success", is_error: false, api_error_status: null, result: said })
    }
  }
}
