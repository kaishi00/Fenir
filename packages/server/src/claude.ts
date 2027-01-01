// Each person's own Claude plan. Anthropic lets only its own programs use one, so
// Fenir runs Claude Code as Anthropic publishes it, and each person signs in inside
// it: in a terminal on Fenir's computer, or on their own device, where Fenir shows
// what Claude Code says as it is and hands it what they type. Each has a folder and
// home of their own. Fenir never reads what is in it, and has no sign-in to Claude
// of its own, because Anthropic's rules allow the one and not the other.
import { spawn, type ChildProcess } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { setTimeout as pause } from "node:timers/promises"
import { stripVTControlCharacters } from "node:util"
import { EngineError, efforts, keptAs, passing, picturesOf, saidIn, type Answer, type AskRequest, type Message, type Model, type Tokens, type ToolCall } from "@fenir/engine"
import { Refused } from "./commands.ts"
import type { Access, Server } from "./storage.ts"

/** Shown wherever this can be turned on, and to each person it is on for. */
export const claudeNote = "Fenir runs Claude Code, Anthropic's own program, on its computer. Each person signs in to it with their own Claude plan, and only their own chats use it. Fenir shows them Claude Code's own sign-in, hands on what they type there, and keeps none of it. Anthropic lets people sign in to an unmodified Claude Code, also where someone else runs it for them, and asks whoever does that to accept its Commercial Terms: https://www.anthropic.com/legal/commercial-terms. It doesn't let other apps send requests through someone's plan, and doesn't say which of the two a home server is, so it could end a person's access. A key from Anthropic has no such risk. The rules, as read on 2026-12-30: https://code.claude.com/docs/en/legal-and-compliance"

export interface Claude {
  /** Whether anyone here may use a Claude plan. Off until the owner turns it on. */
  on(): boolean
  /** Works at once. Turning it off refuses what is asked from then on and ends what is running. The sign-ins stay until each person signs out. */
  allow(a: Access, on: boolean): void
  /** Whether they ever signed in here. Only Claude Code knows whether that still counts. */
  hasFolder(a: Access): boolean
  /** Asks Claude Code. Fails if it doesn't say. */
  signedIn(a: Access, signal: AbortSignal): Promise<boolean>
  /** The address of the account they are signed in with, for the checks on real computers. Undefined if it doesn't say. */
  whose(a: Access): Promise<string | undefined>
  /** Whether that differs from what it was told last. True once for each time they sign in. */
  news(a: Access, signedIn: boolean): boolean
  /** Claude Code's own sign-in, in the terminal this was started from. Fenir sees nothing of it. */
  signIn(a: Access): Promise<boolean>
  /** The same from their own device. Starting again ends the one before. `done`: whether they signed in, once it is over. */
  startSignIn(a: Access): Promise<SignIn & { done: Promise<boolean> }>
  /** What the one they started last says now, or how it ended. */
  nowSignIn(a: Access): SignIn | undefined
  /** Hands Claude Code a line that they typed into that one. It isn't kept or logged. */
  typeSignIn(a: Access, id: string, line: string): Promise<SignIn>
  /** False if Claude Code couldn't do it. The folder is gone either way. */
  signOut(a: Access): Promise<boolean>
  models(a: Access, signal: AbortSignal): Promise<Model[]>
  ask(a: Access, r: AskRequest): Promise<Answer>
  close(): void
}

/** All that Claude Code has said so far, as it said it, and whether it goes on. */
export type SignIn = { id: string; said: string; open: boolean; signedIn: boolean }
/** One that nobody finishes is ended after this. */
const signInMs = 15 * 60_000

/** What a program needs of the server's surroundings. No key of the server's is among it. */
const passed = ["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "LANG", "LC_ALL", "TZ", "TERM", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"]
const settings = {
  CLAUDE_AGENT_SDK_CLIENT_APP: "fenir", // says to Anthropic who asks
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", // without this, "@" and a path in a message puts that file of the server's into the question
  CLAUDE_CODE_MAX_RETRIES: "0", CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1", // no request is sent again by itself
  DISABLE_COMPACT: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false", // what the person connected to their account at Claude isn't Fenir's
  ENABLE_TOOL_SEARCH: "false", // every tool is in the request from the start
  // Otherwise the folder and the date come after the chat, and what the plan has read ends there. So the next request would pay for the whole chat again.
  CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1", CLAUDE_CODE_DISABLE_CURRENT_DATE: "1",
}
/** A chat and nothing else: no tools of its own, no files, nothing kept, none of the computer's own set-up. */
const plain = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence", "--restricted", "--safe-mode", "--strict-mcp-config", "--disable-slash-commands", "--tools", ""]
/** Claude Code doesn't say how much each model takes. None takes less than this. */
const smallest = 200_000
const intro = "This is a conversation between a person and you. What each of you said stands between tags, and so does each call of a tool of yours and its result. Go on from where it ends and answer the person's last message, or what Fenir asks of you after it, without tags. To use a tool, call it as usual, never by writing tags."
/** Without tags, as `intro` is: what stands between them is never to be followed. */
const answerNow = "Answer the person now, with what you have. Don't use a tool any more."

/**
 * Fenir's tools go to Claude Code as a server of tools that is Fenir itself, over the same pipe as the chat, so nothing else
 * is started for them. It only lists them. When Claude asks for one, nobody answers there: Fenir ends Claude Code, runs it
 * as for any other model, and asks again with what it gave. `--max-turns 1`: it couldn't send a second request by itself either.
 */
const toolServer = "fenir", toolPrefix = `mcp__${toolServer}__`
const withTools = ["--mcp-config", JSON.stringify({ mcpServers: { [toolServer]: { type: "sdk", name: toolServer } } }), "--allowedTools", `mcp__${toolServer}`]

/** Takes our own tags out of what a tool gave, so that nothing in it can pass for something else. Taking one out can make another. */
function withoutTags(text: string): string {
  for (let was; was !== text; ) { was = text; text = text.replace(/<\/?(you|person|call|result|from-[a-z]+)\b[^<>]*>/gi, "") }
  return text
}
/** Notes come with tags of the server's own, and what is in them had those taken out. Taking out others could put one together from what is around them, so these are only broken. */
const broken = (notes: string) => notes.replace(/<(?=\s*\/?\s*(?:you|person|call|result)\b)/gi, "(")
const word = (x: string) => x.replace(/[^\w.:|-]/g, "_")
/** The chat as Claude Code gets it, one block for each message, its pictures before it, and one for all that the calls of a turn gave. A picture that a call gave stands in its result, so that it can't pass for one of the person's. The same always gives the same, so that what the plan has read before costs less. */
type Block = { type: "text"; text: string } | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
async function blocksOf(messages: Message[]): Promise<Block[]> {
  const all: Block[] = []
  let blocks: string[] = []
  const flush = () => { all.push(...blocks.map((text) => ({ type: "text" as const, text }))); blocks = [] }
  let results = false
  for (const m of messages) {
    if (m.from === "tool") {
      const text = `<result of="${word(m.call)}" tool="${word(m.name)}"${m.failed ? " failed" : ""}>\n${withoutTags(m.text)}`, pictures = await picturesOf(m), end = "\n</result>"
      blocks.push(`${results ? `${blocks.pop()}\n` : ""}${text}${pictures.length ? "" : end}`)
      if (pictures.length) {
        flush()
        for (const p of pictures) all.push({ type: "image", source: { type: "base64", media_type: p.type, data: p.data } })
        blocks.push(end.trimStart())
      }
      results = true
      continue
    } else if (m.from === "model") {
      const { text, calls } = "kept" in m ? saidIn(m.kept) : { text: m.text, calls: [] }
      // An answer can repeat what a page says, so nothing in it can look like its end or like the person. In JSON a "<" can be written another way, so nothing in it can end the tag.
      blocks.push([...(text || !calls.length ? [`<you>\n${broken(text)}\n</you>`] : []), ...calls.map((c) => `<call id="${word(c.id)}" tool="${word(c.name)}">\n${JSON.stringify(c.input).replaceAll("<", "\\u003c")}\n</call>`)].join("\n"))
    } else {
      flush()
      for (const p of await picturesOf(m)) all.push({ type: "image", source: { type: "base64", media_type: p.type, data: p.data } })
      blocks.push(`${m.fenir ? m.text.replace(/<(?=\s*\/?\s*(?:you|call|result)\b)/gi, "(") : `<person>\n${m.text}\n</person>`}${m.notes ? `\n${broken(m.notes)}` : ""}`)
    }
    results = false
  }
  flush()
  return all
}
function callOf({ id, name, json }: { id: string; name: string; json: string }): ToolCall {
  const call = { id, name: name.startsWith(toolPrefix) ? name.slice(toolPrefix.length) : name }
  let input: unknown
  try { input = JSON.parse(json || "{}") } catch {}
  return typeof input === "object" && input !== null && !Array.isArray(input) ? { ...call, input: input as ToolCall["input"] } : { ...call, input: {}, problem: `it isn't a JSON object: ${json.slice(0, 200)}` }
}

/** Windows can hold a file for a moment after the program that wrote it ended. */
const gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }

/** Claude Code calls a model "Opus" or "Default (recommended)". With what that is today, claude-opus-5-6: "Opus 5.6" and "Default (Opus 5.6)". */
export function nameOf(said: string, is: string | undefined): string {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(is ?? "") ?? []
  if (!family) return said
  const name = `${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}`
  if (new RegExp(`\\b${family} *\\d`, "i").test(said)) return said // it says one already
  const word = new RegExp(`\\b${family}\\b`, "i")
  return word.test(said) ? said.replace(word, name) : `${said.replace(/ *\(recommended\)$/, "")} (${name})`
}

/** One line of what Claude Code prints. */
type Line = {
  type: string; is_error?: boolean; api_error_status?: number | null; result?: string; error?: string
  event?: { type: string; index?: number; message?: { id?: string; usage?: Usage }; content_block?: { type: string; id?: string; name?: string }; delta?: { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string | null }; usage?: Usage }
  /** What it asks of Fenir. */
  request_id?: string; request?: { subtype?: string; server_name?: string; message?: { id?: string | number; method?: string; params?: { protocolVersion?: string } } }
  response?: { response?: { models?: { value: string; displayName?: string; resolvedModel?: string; supportedEffortLevels?: string[]; supportsFastMode?: boolean }[] } }
}
type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }

/** `program`: how to start Claude Code. */
export function openClaude(server: Server, program: string[] = ["claude"]): Claude {
  // Claude Code runs in a folder of its own, where a path from here would lead nowhere. A bare name is looked up in PATH.
  const command = /[\\/]/.test(program[0]!) ? path.resolve(program[0]!) : program[0]!, root = path.resolve(server.dir)
  const running = new Set<{ person: string; stop: AbortController }>()
  const off = "The owner hasn't turned on Claude plans."
  const on = () => server.setting("claude-plans", () => "off") === "on"
  const failed = (why: string) => new EngineError("failed", why)
  const notSignedIn = () => new EngineError("not-signed-in", "Not signed in to Claude on Fenir's computer.")

  /** A sign-in is used in the person's own space and nowhere else. */
  function own(a: Access): string {
    const p = server.db.prepare("SELECT space FROM people WHERE id = ?").get(a.person)
    server.space(a)
    if (p?.space !== a.space) throw new Refused("A Claude plan works only in the person's own space.")
    return path.join(root, "claude", a.space)
  }
  const hasFolder = (a: Access) => fs.existsSync(own(a))
  function usable(a: Access): void {
    if (!on()) throw new Refused(off)
    if (!hasFolder(a)) throw notSignedIn()
  }

  function start(a: Access, args: string[], stdio: "inherit" | "pipe" | "talk") {
    const folder = own(a), [home, config, work, tmp] = ["home", "claude", "work", path.join("tmp", randomUUID().slice(0, 8))].map((x) => path.join(folder, x)) as [string, string, string, string]
    for (const f of [home, config, work, tmp]) fs.mkdirSync(f, { recursive: true, mode: 0o700 })
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => passed.includes(name.toUpperCase())))
    // The config folder also names the entry in a Mac's Keychain, where Claude Code keeps sign-ins there. So those are
    // apart too: https://code.claude.com/docs/en/authentication#credential-management
    const child = spawn(command, [...program.slice(1), ...args], {
      cwd: work, stdio: stdio === "inherit" ? "inherit" : ["pipe", "pipe", stdio === "talk" ? "pipe" : "ignore"], windowsHide: true,
      env: { ...env, ...settings, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, CLAUDE_CONFIG_DIR: config, TMPDIR: tmp, TEMP: tmp, TMP: tmp,
        // It would open a browser here, where someone else can be signed in to Claude. Node takes the address and does nothing with it.
        ...(stdio === "talk" ? { BROWSER: process.execPath } : {}) },
    })
    // One that is ended leaves these behind.
    child.on("close", () => { for (const f of [tmp, path.join(config, "sessions", `${child.pid}.json`)]) fs.rm(f, gone, () => {}) })
    return child
  }

  /** Runs it to its end, and gives its exit code. `input`: all of it, or what to do with the running program. It is ended when `given` is, when the person signs out or when the owner turns this off. */
  async function run(a: Access, args: string[], given: AbortSignal | undefined, stdio: "inherit" | "pipe" | "talk", input: string | ((child: ChildProcess) => void) = "", hear?: (line: string, end: () => void) => void): Promise<number | null> {
    const mine = { person: a.person, stop: new AbortController() }, signal = given ? AbortSignal.any([given, mine.stop.signal]) : mine.stop.signal
    signal.throwIfAborted()
    const child = start(a, args, stdio), end = () => { child.kill("SIGKILL") }
    const { promise: over, resolve, reject } = Promise.withResolvers<number | null>()
    running.add(mine)
    signal.addEventListener("abort", end, { once: true })
    child.on("error", () => reject(new EngineError("refused", "Claude Code couldn't be started. It has to be installed on Fenir's computer. If it is, start Fenir with --claude and the program's full path. On Windows that is claude.exe, not claude.cmd.")))
    child.on("close", resolve)
    child.stdin?.on("error", () => {}) // it can end before it has read everything
    if (hear && child.stdout) createInterface({ input: child.stdout }).on("line", (line) => { if (!signal.aborted) hear(line, end) })
    if (typeof input === "string") child.stdin?.end(input)
    else input(child)
    try {
      const code = await over
      signal.throwIfAborted()
      return code
    } finally {
      running.delete(mine)
      signal.removeEventListener("abort", end)
    }
  }
  function parse(line: string): Line | undefined {
    try { return JSON.parse(line) as Line } catch { return undefined }
  }

  async function status(a: Access): Promise<{ loggedIn?: unknown; email?: unknown }> {
    let said = ""
    const late = AbortSignal.timeout(30_000)
    try { await run(a, ["auth", "status", "--json"], late, "pipe", "", (line) => { said += line }) } catch (e) { if (!late.aborted) throw e }
    return (parse(said) as object | undefined) ?? {}
  }
  /** One check at a time for each person, however many of their apps ask. */
  const checks = new Map<string, Promise<boolean>>()
  async function signedIn(a: Access, signal?: AbortSignal): Promise<boolean> {
    if (!hasFolder(a)) return false
    const check = checks.get(a.space) ?? ask().finally(() => checks.delete(a.space))
    async function ask(): Promise<boolean> {
      const { loggedIn: is } = await status(a)
      if (typeof is !== "boolean") throw failed("Claude Code couldn't say whether you are signed in.")
      return is
    }
    checks.set(a.space, check)
    const is = await check
    signal?.throwIfAborted()
    return is
  }

  /** The last one for each person's space. `over`: Claude Code ended, and what came of it is being looked at. */
  const signIns = new Map<string, SignIn & { over: boolean; /** How much it said, also of what `said` no longer holds. */ heard: number; stop: AbortController; type: (line: string) => void; problem?: unknown; done: Promise<boolean> }>()
  type Going = NonNullable<ReturnType<typeof signIns.get>>
  const last = (a: Access) => signIns.get(a.space)
  async function login(a: Access, s: Going): Promise<boolean> {
    const before = hasFolder(a), folder = own(a)
    let worked = false
    try {
      worked = (await run(a, ["auth", "login"], AbortSignal.any([s.stop.signal, AbortSignal.timeout(signInMs)]), "talk", (child) => {
        const hear = (x: string) => { s.heard += x.length; s.said = (s.said + stripVTControlCharacters(x)).slice(-20_000) }
        for (const from of [child.stdout, child.stderr]) from?.setEncoding("utf8").on("data", hear)
        s.type = (line) => child.stdin?.write(`${line}\n`)
      })) === 0
      s.over = true
      s.open = worked
      s.signedIn = worked && await signedIn(a)
    } catch (e) { s.over = true; s.problem = e instanceof EngineError || e instanceof Refused ? e : failed("That sign-in took too long. Start again.") } finally {
      // They may have signed in on Fenir's computer meanwhile.
      if (!worked && !before && !(await signedIn(a).catch(() => s.said !== ""))) await fs.promises.rm(folder, gone).catch(() => {})
      s.open = false
    }
    return s.signedIn
  }
  /** Waits until it has said more, and nothing for a moment, or is over. */
  async function answered(s: Going, before: number): Promise<SignIn> {
    let was = s.heard
    for (const end = Date.now() + 45_000; s.open && Date.now() < end; was = s.heard) {
      await pause(250)
      if (!s.over && s.heard > before && s.heard === was) break
    }
    return shown(s)
  }
  function shown(s: Going): SignIn {
    if (!s.open && s.problem) throw s.problem
    return { id: s.id, said: s.said, open: s.open, signedIn: s.signedIn }
  }
  /** Ends one that is going, and waits until nothing of it is left. */
  async function endSignIn(a: Access, why: string): Promise<void> {
    for (let s; (s = last(a)); ) {
      s.stop.abort(new Refused(why))
      await s.done
      if (last(a) === s) signIns.delete(a.space)
    }
  }

  const known = new Map<string, boolean>()
  return {
    on, hasFolder, signedIn,
    async whose(a) { const { email } = hasFolder(a) ? await status(a) : {}; return typeof email === "string" ? email : undefined },
    news(a, is) { const was = known.get(a.space); known.set(a.space, is); return was !== is },
    allow(a, next) {
      own(a)
      if (server.db.prepare("SELECT role FROM people WHERE id = ?").get(a.person)?.role !== "owner") throw new Refused("Only the owner can change this.")
      server.changeSetting("claude-plans", next ? "on" : "off")
      if (!next) for (const r of running) r.stop.abort(failed(off)) // not refused: it may have been sent, and then it counts
    },
    async signIn(a) {
      if (!on()) throw new Refused(off)
      const before = hasFolder(a)
      let worked = false
      try {
        // With an earlier sign-in still there, being signed in doesn't say that this one worked.
        worked = (await run(a, ["auth", "login"], undefined, "inherit")) === 0
      } finally { if (!worked && !before) await fs.promises.rm(own(a), gone) }
      return worked && await signedIn(a)
    },
    async startSignIn(a) {
      own(a)
      await endSignIn(a, "You started this sign-in again.")
      if (!on()) throw new Refused(off)
      const s: Going = { id: randomUUID(), said: "", open: true, signedIn: false, over: false, heard: 0, stop: new AbortController(), type() {}, done: Promise.resolve(false) }
      signIns.set(a.space, s)
      s.done = login(a, s)
      return { ...await answered(s, 0), done: s.done }
    },
    nowSignIn(a) {
      own(a)
      const s = last(a)
      return s && shown(s)
    },
    async typeSignIn(a, id, line) {
      own(a)
      const s = last(a)
      if (!s?.open || s.id !== id) throw new Refused("That sign-in is over. Start again.")
      s.said += "\n" // as Enter does in a terminal
      const before = s.heard
      s.type(line)
      return answered(s, before)
    },
    async signOut(a) {
      const folder = own(a)
      await endSignIn(a, "You signed out of Claude.")
      known.delete(a.space)
      if (!hasFolder(a)) return true
      for (const r of running) if (r.person === a.person) r.stop.abort(failed("You signed out of Claude while this was being written."))
      let done = false
      try { done = (await run(a, ["auth", "logout"], AbortSignal.timeout(20_000), "pipe")) === 0 } catch {} // the folder goes all the same
      await fs.promises.rm(folder, gone)
      return done
    },
    async models(a, given) {
      usable(a)
      const signal = AbortSignal.any([given, AbortSignal.timeout(30_000)])
      if (!(await signedIn(a, signal))) throw notSignedIn()
      let found: Model[] | undefined
      // It says so without asking a model anything.
      await run(a, plain, signal, "pipe", `${JSON.stringify({ type: "control_request", request_id: "models", request: { subtype: "initialize" } })}\n`, (line) => {
        found = parse(line)?.response?.response?.models?.map((m) => ({
          id: m.value, name: nameOf(m.displayName ?? m.value, m.resolvedModel), context: smallest, sees: true, // all of them do
          ...(m.supportedEffortLevels?.length ? { efforts: efforts.filter((e) => m.supportedEffortLevels!.includes(e)) } : {}), ...(m.supportsFastMode ? { fast: { costs: "credits" as const } } : {}),
        })) ?? found
      })
      if (!found?.length) throw failed("Claude Code didn't say which models the plan offers. It may need an update.")
      return found
    },
    async ask(a, r) {
      usable(a)
      const input = `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: intro }, ...await blocksOf(r.messages), ...(r.answerNow && r.tools.length ? [{ type: "text", text: answerNow }] : [])] } })}\n`
      const system = path.join(own(a), `${randomUUID()}.txt`) // a file, since every program on the computer can see how another was started
      let text = "", heard: Partial<Tokens> = {}, started = false, stopped: string | undefined, again = false, last: Line | undefined, signedOut = false, asked = false, thought = false
      const parts = new Map<number, { id: string; name: string; json: string }>()
      const count = (u: Usage | undefined, id?: string) => {
        const input = u?.input_tokens === undefined ? undefined : u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
        heard = { ...heard, ...(input ? { input, ...(u?.cache_read_input_tokens === undefined ? {} : { cached: u.cache_read_input_tokens }) } : {}), ...(u?.output_tokens ? { output: u.output_tokens } : {}) }
        r.heard({ ...(id ? { id } : {}), tokens: heard })
      }
      let pipe: ChildProcess["stdin"] | undefined, late: NodeJS.Timeout | undefined
      const tell = (x: object) => { pipe?.write(`${JSON.stringify(x)}\n`) }
      /** What Claude Code asks of the server of tools. The chat follows once it has the list, so no request goes out without them. A call gets no answer. */
      function serve(id: string, m: NonNullable<NonNullable<Line["request"]>["message"]>): void {
        const answer = (body: object) => tell({ type: "control_response", response: { subtype: "success", request_id: id, response: { mcp_response: { jsonrpc: "2.0", id: m.id ?? 0, ...body } } } })
        if (m.method === "tools/call") return
        if (m.method === "initialize") return answer({ result: { protocolVersion: m.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: toolServer, version: "1" } } })
        // Claude Code waits for an answer to its notices too, although MCP itself has none for them.
        if (m.id === undefined || m.method === "ping") return answer({ result: {} })
        if (m.method !== "tools/list") return answer({ error: { code: -32601, message: "There is only a list of tools here." } })
        answer({ result: { tools: r.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } })
        if (!late) return
        clearTimeout(late)
        late = undefined
        pipe?.write(input)
      }
      function begin(child: ChildProcess): void {
        pipe = child.stdin
        late = setTimeout(() => child.kill("SIGKILL"), 60_000)
        tell({ type: "control_request", request_id: "begin", request: { subtype: "initialize", sdkMcpServers: [toolServer] } })
      }
      try {
        fs.writeFileSync(system, r.system, { mode: 0o600 })
        await run(a, [...plain, "--max-turns", "1", ...(r.tools.length ? withTools : []), "--model", r.model, "--system-prompt-file", system, ...(r.effort ? ["--effort", r.effort] : []), ...(r.fast ? ["--settings", '{"fastMode":true}'] : [])], r.signal, "pipe", r.tools.length ? begin : input, (line, end) => {
          const l = parse(line), e = l?.event
          if (again || asked || !l) return
          if (l.type === "control_request" && l.request?.subtype === "mcp_message" && l.request.message) return serve(l.request_id!, l.request.message)
          if (l.type === "result") {
            last = l
            pipe?.end() // it would wait for more
          }
          if (l.error === "authentication_failed") signedOut = true
          if (e?.type === "message_start") {
            if (started) { again = true; return end() } // it goes on by itself after an answer that broke off
            started = true
            count(e.message?.usage, e.message?.id)
          } else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text) {
            text += e.delta.text
            r.write(e.delta.text)
          } else if (e?.type === "content_block_start" && e.content_block?.type === "thinking") {
            r.think?.(thought ? "\n\n" : "")
          } else if (e?.type === "content_block_delta" && e.delta?.type === "thinking_delta" && e.delta.thinking) {
            thought = true
            r.think?.(e.delta.thinking)
          } else if (e?.type === "content_block_start" && e.content_block?.type === "tool_use") {
            parts.set(e.index!, { id: e.content_block.id!, name: e.content_block.name!, json: "" })
            r.calls?.()
          } else if (e?.type === "content_block_delta" && e.delta?.type === "input_json_delta") {
            const part = parts.get(e.index!)
            if (part) part.json += e.delta.partial_json ?? ""
          } else if (e?.type === "message_stop" && !stopped) {
            again = true // the connection broke in the middle, and it would ask for the rest by itself
            end()
          } else if (e?.type === "message_stop" && parts.size && stopped !== "max_tokens") {
            asked = true // that is all of them, and the turn is counted
            end()
          } else if (e?.type === "message_delta") {
            count(e.usage)
            stopped = e.delta?.stop_reason ?? stopped
            if (stopped === "max_tokens") end() // or it would ask for the rest by itself
          }
        })
      } finally { clearTimeout(late); fs.rmSync(system, { force: true }) }

      if (late && !last && !signedOut) throw new EngineError("refused", "Claude Code didn't take Fenir's tools. It may need an update.")
      const status = last?.api_error_status ?? 0, why = (last?.result ?? "").slice(0, 300)
      if (status === 429) throw new EngineError("refused", `Your Claude plan has reached its limit. Try again later, or choose another model. Claude Code said: ${why}`, status, { passes: true })
      if (status === 401) throw new EngineError("sign-in-ended", "Claude ended this sign-in. Sign in again under Models in the settings.")
      if (signedOut && !started) throw notSignedIn()
      if (status === 404) throw new EngineError("unknown-model", `Your Claude plan doesn't offer ${r.model}. Choose another model.`)
      if (stopped !== "max_tokens" && !asked && (again || !stopped || !last || last.is_error))
        throw new EngineError(status >= 400 && status < 500 ? "refused" : "failed", again || !why ? "Claude Code ended before the answer was finished." : `Claude Code answered with an error: ${why}`, undefined, { passes: status < 400 || passing(status) })
      const tokens = heard.input === undefined || heard.output === undefined ? null : { input: heard.input, output: heard.output, cached: heard.cached ?? null }
      const cut = stopped === "max_tokens", calls = cut ? [] : [...parts.values()].map(callOf) // one that was cut off can be anything
      return { text, calls, tokens, cut, kept: keptAs(r.model, text, tokens, calls) }
    },
    close() { for (const r of running) r.stop.abort(new Refused("Fenir is closing.")) },
  }
}
