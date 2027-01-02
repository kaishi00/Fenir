// Other machines over SSH, with the program and the keys of this computer's owner.
// Nothing of a key leaves this computer. A machine has to show the key that the owner
// saw when they added it, whatever else this computer's SSH knows about its name.
import { spawn, type ChildProcess } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { parseMachineAddress, object, type MachineAddress, type MachineLook, type MachineSuggestion } from "@fenir/protocol"
import { CantDo, type Doing } from "./asks.ts"

const connectSeconds = 15, lookMs = 30_000
/** Fenir's own key, made only when none of the owner's lets it in. */
export const ownKey = (runner: string) => path.join(runner, "ssh", "id_ed25519")
/** In SSH's settings a path is in quotes, and Windows' own slashes would be taken for something else. */
const inSettings = (file: string) => `"${file.replaceAll("\\", "/")}"`

/** The arguments for one connection of its own. `known`: the only file that says which machine it has to be. */
export function sshTo(m: MachineAddress, o: { runner: string; known: string; set?: string[] }): string[] {
  const own = ownKey(o.runner), set = [
    ...o.set ?? [], `UserKnownHostsFile=${inSettings(o.known)}`, `GlobalKnownHostsFile=${inSettings(o.known)}`, "HostKeyAlias=fenir", "StrictHostKeyChecking=yes", "UpdateHostKeys=no", "CheckHostIP=no", "VerifyHostKeyDNS=no", "HashKnownHosts=no",
    "BatchMode=yes", `ConnectTimeout=${connectSeconds}`, "ServerAliveInterval=15", "ServerAliveCountMax=3", "LogLevel=ERROR",
    // Whatever else the owner has set for this name is for their own use of it.
    "ControlMaster=no", "ControlPath=none", "ClearAllForwardings=yes", "ForwardAgent=no", "ForwardX11=no", "PermitLocalCommand=no", "RemoteCommand=none", "RequestTTY=no",
  ]
  return [...set.flatMap((s) => ["-o", s]), ...(fs.existsSync(own) ? ["-i", own] : []), ...(m.user ? ["-l", m.user] : []), ...(m.port ? ["-p", String(m.port)] : []), "--", m.host]
}
/** The file for `known`. */
export function writeKnown(file: string, key: string): void { fs.writeFileSync(file, `fenir ${key}\n`, { mode: 0o600 }) }
export const startSsh = (args: string[], env: Record<string, string> = {}): ChildProcess => spawn("ssh", args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true, cwd: os.homedir(), env: { ...process.env, SSH_ASKPASS_REQUIRE: "never", LC_ALL: "C", ...env } })
/** Whether the shell that `gated` needs starts here. */
export const shellRuns = (shell = process.platform === "win32" ? process.env.ComSpec ?? "cmd.exe" : "/bin/sh"): Promise<boolean> =>
  new Promise((r) => { const c = spawn(shell, process.platform === "win32" ? ["/c", "exit 0"] : ["-c", "exit 0"], { stdio: "ignore", windowsHide: true }); c.on("error", () => r(false)); c.on("exit", (code) => r(code === 0)) })
/** For `set`: SSH runs gate.ts between being let in and sending the command. SSH goes on however that ends, so if it can't do its work,
    the shell itself holds SSH until its folder is gone. The paths come from `env`, so that no shell has to read them. */
export const gated = (dir: string) => ({
  set: ["PermitLocalCommand=yes", `LocalCommand=${process.platform === "win32" ? `""%%FENIR_NODE%%" "%%FENIR_GATE%%" "%%FENIR_AT%%" ${process.pid} || for /L %%i in (0,0,1) do @if exist "%%FENIR_AT%%" (ping -n 2 127.0.0.1 >nul) else exit"`
    : `"$FENIR_NODE" "$FENIR_GATE" "$FENIR_AT" ${process.pid} || while [ -d "$FENIR_AT" ]; do sleep 1; done`}`],
  env: { FENIR_NODE: process.execPath, FENIR_GATE: path.join(import.meta.dirname, "gate.ts"), FENIR_AT: dir, ...(process.platform === "win32" ? {} : { SHELL: "/bin/sh" }) },
})

export const noSsh = "The program ssh isn't installed on Fenir's computer"
/** Why SSH itself failed, for people. */
export function whyNot(said: string, name: string): { why: string; other?: true; denied?: true } {
  if (/IDENTIFICATION HAS CHANGED|Host key verification failed|host key .*(changed|mismatch)/i.test(said))
    return { other: true, why: `${name} shows another identity than when it was added. It may have been set up again, or something else answers in its place. Nothing runs there until you confirm it in Settings, Machines.` }
  if (/Permission denied|Too many authentication failures|no matching .*authentication/i.test(said)) return { denied: true, why: `${name} doesn't let Fenir in. Settings, Machines says how to change that.` }
  const last = said.trim().split("\n").at(-1)?.replace(/^ssh: /, "").trim().slice(0, 200)
  return { why: `${name} can't be reached${last ? ` (${last.replace(/\.$/, "")})` : ""}.` }
}

type Ran = { code: number | null; out: string; said: string }
function run(file: string, args: string[], o: { signal: AbortSignal; input?: string; ms?: number }): Promise<Ran> {
  return new Promise((done, fail) => {
    const child = file === "ssh" ? startSsh(args) : spawn(file, args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true })
    let out = "", said = "", late = false
    const end = () => child.kill("SIGKILL"), timer = setTimeout(() => { late = true; end() }, o.ms ?? lookMs)
    o.signal.addEventListener("abort", end, { once: true })
    child.stdin!.on("error", () => {})
    child.stdin!.end(o.input ?? "")
    child.stdout!.on("data", (d) => { out = (out + d).slice(0, 1 << 16) })
    child.stderr!.on("data", (d) => { said = (said + d).slice(-8000) })
    const over = () => { clearTimeout(timer); o.signal.removeEventListener("abort", end) }
    child.on("error", (e) => { over(); fail((e as NodeJS.ErrnoException).code === "ENOENT" ? new CantDo(noSsh) : e) })
    child.on("close", (code) => { over(); if (o.signal.aborted) fail(new CantDo("This was stopped")); else done({ code: late ? null : code, out: out.replaceAll("\r\n", "\n"), said }) }) // Windows' ssh-keygen ends its lines like that
  })
}

const fingerprint = (key: string) => `SHA256:${createHash("sha256").update(Buffer.from(key.split(" ")[1]!, "base64")).digest("base64").replace(/=+$/, "")}`

/** This computer's own keys, which anyone here can read. */
export function keysHere(): string[] {
  const dir = process.platform === "win32" ? path.join(process.env.ProgramData ?? "C:\\ProgramData", "ssh") : "/etc/ssh"
  try { return fs.readdirSync(dir).filter((f) => /^ssh_host_.*\.pub$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8").split(" ").slice(0, 2).join(" ").trim()) } catch { return [] }
}

/** Whether the owner's own SSH knows this name, and by the same key. */
async function before(m: MachineAddress, key: string, signal: AbortSignal): Promise<"same" | "other" | undefined> {
  const { out } = await run("ssh", ["-G", ...(m.port ? ["-p", String(m.port)] : []), "--", m.host], { signal }), say = (name: string) => new RegExp(`^${name} (.*)$`, "m").exec(out)?.[1]?.trim()
  const host = say("hostname") ?? m.host, port = say("port") ?? "22", files = (say("userknownhostsfile") ?? "~/.ssh/known_hosts").split(" ").map((f) => f.replace(/^~(?=[/\\])/, os.homedir())).filter((f) => fs.existsSync(f))
  let other = false
  for (const f of files) {
    const known = await run("ssh-keygen", ["-F", port === "22" ? host : `[${host}]:${port}`, "-f", f], { signal }).catch(() => undefined)
    for (const line of known?.out.split("\n") ?? []) {
      const words = line.split(" "), at = words[0]?.startsWith("@") ? 2 : 1
      if (line.startsWith("#") || words[at] !== key.split(" ")[0]) continue
      if (words[at + 1] === key.split(" ")[1]) return "same"
      other = true
    }
  }
  return other ? "other" : undefined
}

/** Finds out who answers there, and only then whether it lets Fenir in. Nothing changes on it. */
export async function look(runner: string, m: MachineAddress, signal: AbortSignal, own = keysHere()): Promise<MachineLook> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-ssh-")), known = path.join(dir, "known")
  try {
    // Without signing in, so that nothing is shown to a machine that nobody confirmed.
    const first = await run("ssh", [...sshTo(m, { runner, known, set: ["StrictHostKeyChecking=accept-new", "PreferredAuthentications=none"] }), "exit"], { signal })
    const key = fs.existsSync(known) ? fs.readFileSync(known, "utf8").split("\n")[0]!.split(" ").slice(1, 3).join(" ").trim() : ""
    if (!key) throw new CantDo(whyNot(first.said, m.host).why)
    const seen = await before(m, key, signal), found = { key, fingerprint: fingerprint(key), ...(own.includes(key) ? { here: true as const } : {}), ...(seen ? { before: seen } : {}) }
    const mark = randomBytes(9).toString("hex"), second = await run("ssh", [...sshTo(m, { runner, known }), "sh -s"], { signal, input: `echo "${mark} $(uname -sm 2>/dev/null)"\n` })
    const said = second.out.split("\n").find((l) => l.startsWith(`${mark} `))
    if (said !== undefined) { const system = said.slice(mark.length + 1).trim().slice(0, 100); return { ...found, in: true, ...(system ? { system } : {}) } }
    if (second.code === null) throw new CantDo(`${m.host} answers, but didn't say in time whether it lets Fenir in. Look at it again.`)
    if (second.code === 255) {
      const no = whyNot(second.said, m.host)
      if (!no.denied) throw new CantDo(no.why)
      return { ...found, in: false, line: await ownLine(runner, signal) }
    }
    return { ...found, in: true, plain: true }
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
}

/** The line that lets Fenir's own key in. It is made the first time that it is needed. */
async function ownLine(runner: string, signal: AbortSignal): Promise<string> {
  const file = ownKey(runner)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  if (!fs.existsSync(file)) {
    const { code, said } = await run("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `fenir@${os.hostname()}`, "-f", file], { signal })
    if (code !== 0 && !fs.existsSync(file)) throw new Error(`ssh-keygen: ${said}`)
  }
  return fs.readFileSync(`${file}.pub`, "utf8").trim()
}

/** Names in the owner's SSH settings that are one machine each. Those for Git alone aren't machines to run something on. */
export function suggestions(home = os.homedir()): MachineSuggestion[] {
  const found = new Map<string, MachineSuggestion>(), dir = path.join(home, ".ssh")
  const read = (file: string, depth: number): void => {
    let lines: string[]
    try { lines = fs.readFileSync(file, "utf8").split(/\r?\n/) } catch { return }
    let names: string[] = [], at: string | undefined, user: string | undefined
    const end = () => { if (user !== "git") for (const host of names) if (!found.has(host)) found.set(host, { host, ...(at && at !== host ? { at } : {}) }); names = []; at = user = undefined }
    for (const line of lines) {
      const [, word, rest] = /^\s*(\w+)(?:\s*=\s*|\s+)(.*?)\s*$/.exec(line) ?? []
      if (!word || !rest) continue
      const name = word.toLowerCase(), value = rest.replace(/^"(.*)"$/, "$1")
      if (name === "host" || name === "match") {
        end()
        if (name === "host") names = value.split(/\s+/).filter((h) => { try { return !/[*?!]/.test(h) && parseMachineAddress({ host: h }).host === h } catch { return false } })
      } else if (name === "hostname") at ??= value
      else if (name === "user") user ??= value
      else if (name === "include" && depth < 5) for (const p of value.split(/\s+/)) for (const f of fs.globSync(path.resolve(dir, p.replace(/^~(?=[/\\])/, home)))) read(f, depth + 1)
    }
    end()
  }
  read(path.join(dir, "config"), 0)
  return [...found.values()].filter((s) => !/^(github|gitlab|bitbucket|codeberg)\./.test(s.at ?? s.host)).slice(0, 100)
}

/** What the server asks about machines. Only the owner's own runner does it. */
export function openMachines(o: { dir: string; shared: boolean; /** Else this computer's own keys. */ own?: () => string[] }): { doing: Doing } {
  return {
    async doing(_space, what, { signal }) {
      if (o.shared) throw new CantDo("Only Fenir's owner can use other machines")
      const w = object(what, "what")
      if (w.do === "suggest") return suggestions()
      if (w.do === "look") return look(o.dir, parseMachineAddress(w.machine), signal, o.own?.())
      throw new CantDo("This computer can't do this")
    },
  }
}

