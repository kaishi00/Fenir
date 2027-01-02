// Runs a command where it can read and write its own job and reach the sites it
// was given, and nothing else of this computer's owner. Each holder process
// calls `contain` once, so two commands never share limits.
import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { setTimeout as pause } from "node:timers/promises"
import { checkWindowsDependenciesAsync, getWindowsSandboxUserStatusAsync, resolveSrtWin, SandboxManager, VENDORED_SRT_WIN_EXE } from "@anthropic-ai/sandbox-runtime"
import type { Command } from "@fenir/protocol"
import { hasPublicName, isFenirs, isPublic, openHome, openReach, openWayOut, type Fenir } from "@fenir/home"
import { writeDurable } from "./records.ts"

const windows = process.platform === "win32", mac = process.platform === "darwin"

/**
 * `work` is the job's folder, `home` its own home folder and `temporary` its
 * folder for temporary files. The runner's folder is closed, apart from those
 * three. So is each of `closed`. `space` holds all jobs of one space. `output` is the file it prints to.
 * `web`: it reaches every site outside the home, and not only `hosts`.
 * `out`: what keeps it out of the home, if that is outside this computer.
 * `fenir`: where Fenir is, for a command of someone else than its owner. Nothing opens that computer to it. `door`: where this runner reaches Fenir.
 */
export type Limits = { work: string; home: string; temporary: string; space: string; runner: string; output: string; readable: string[]; closed: string[]; hosts: string[]; web?: boolean; homeClosed: boolean; networks: string[]; out?: string | undefined; fenir?: Fenir | undefined; door?: string | undefined }
export type Contained = {
  file: string; args: string[]; cwd: string; env: Record<string, string>
  /** What it tried and was refused. */
  blocked(): string[]
  close(): Promise<void>
}

/**
 * Set up by scripts/setup/windows.ps1. One for each command at once, 65 at most.
 * They are below 49152, where Windows starts handing out ports to any program.
 */
export const windowsPorts: [number, number] = [47200, 47264]

/** Addresses in the home network and on Tailscale. A site's name can't be used to reach them. */
const localNetworks = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7", "fec0::/10"]

export async function checkContainment(): Promise<{ ok: boolean; missing: string[] }> {
  if (!SandboxManager.isSupportedPlatform()) return { ok: false, missing: ["a supported system"] }
  const { errors } = windows
    ? await checkWindowsDependenciesAsync({ srtWin: resolveSrtWin({ path: VENDORED_SRT_WIN_EXE }), proxyPortRange: windowsPorts })
    : await SandboxManager.checkDependenciesAsync().then((c) => ({ errors: [...c.errors, ...c.warnings.filter((w) => /seccomp/i.test(w))] })) // without it, any socket can be reached
  // Having the programs isn't enough: a container such as Proxmox's can refuse the private spaces they need.
  if (!windows && !mac && errors.length === 0) {
    await promisify(execFile)("bwrap", ["--unshare-user", "--unshare-pid", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"], { timeout: 10_000 })
      .catch((e) => errors.push(`the sandbox doesn't start: ${e.killed ? "no answer in 10 seconds" : e.stderr?.trim() ? `${e.stderr.trim()}. If this computer is a container itself, allow nesting for it` : e.message}`))
  }
  return { ok: errors.length === 0, missing: errors }
}

/** Programs of the sandbox itself that start inside it. */
const helpers = path.join(fs.realpathSync(path.dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/sandbox-runtime")))), "..", "vendor")

/** Extra roots this computer was told to trust, for a network that needs its own. */
const trusted = Object.fromEntries(["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO"]
  .flatMap((name) => { const file = process.env[name]; return file && fs.existsSync(file) ? [[name, file]] : [] })) as Record<string, string>

/**
 * Two runners on one Windows computer would each keep only its own commands
 * apart, so the first to contain one is noted for the whole computer. A second
 * takes over only when the first one's folder is gone.
 */
function onlyRunner(user: string, runner: string): void {
  const file = path.join(process.env.ProgramData ?? "C:\\ProgramData", "fenir-runner.json")
  for (const last of [false, true]) {
    if (writeDurable(file, JSON.stringify({ user, runner }), { exclusive: true })) return
    const first = JSON.parse(fs.readFileSync(file, "utf8")) as { user: string; runner: string }
    if (first.user === user && (first.runner === runner || process.env.FENIR_TEST_MANY_RUNNERS)) return
    if (last || first.user !== user || fs.existsSync(first.runner)) throw new Error(`Another runner already contains commands on this computer, and Windows can't keep the two apart. If it is gone, delete ${file}`)
    fs.rmSync(file, { force: true })
  }
}

/**
 * Windows runs every contained command as one account, and lets that account
 * keep reading each folder it was ever given. So before a command starts, the
 * folders of all other spaces are closed again. No command of another space
 * runs meanwhile: the runner and the holder see to that.
 */
async function closeOtherSpaces(runner: string, space: string): Promise<string> {
  const srtWin = resolveSrtWin({ path: VENDORED_SRT_WIN_EXE })
  const { persistentGrants, sid, realUserSid } = await getWindowsSandboxUserStatusAsync({ srtWin })
  onlyRunner(realUserSid, runner)
  if (persistentGrants?.state === "unknown") throw new Error(`Windows can't say which folders contained commands can read: ${persistentGrants.reason}`)
  const key = (p: string) => p.replace(/^\\\\\?\\/, "").toLowerCase() + "\\"
  const others = (persistentGrants?.roots ?? []).filter((p) => key(p).startsWith(key(runner)) && !key(p).startsWith(key(space)))
  if (others.length) await promisify(execFile)(srtWin.exe, [...srtWin.prependArgs, "acl", "forget", "--json", ...others], { windowsHide: true, timeout: 600_000 })
  if (!sid) throw new Error("Windows can't say which account contained commands run as")
  return sid
}

/** Before a folder is removed, contained commands lose what they were given in it. Otherwise Windows would look for it from then on. */
export async function forgetGrants(folder: string): Promise<void> {
  if (!windows) return
  const srtWin = resolveSrtWin({ path: VENDORED_SRT_WIN_EXE }), key = (p: string) => p.replace(/^\\\\\?\\/, "").toLowerCase() + "\\", own = key(fs.realpathSync.native(folder))
  const { persistentGrants } = await getWindowsSandboxUserStatusAsync({ srtWin }).catch(() => ({ persistentGrants: undefined })) // nothing was ever contained here
  const its = (persistentGrants && "roots" in persistentGrants ? persistentGrants.roots ?? [] : []).filter((p) => key(p).startsWith(own))
  if (!its.length) return
  const done = await permissionTurn()
  try { await promisify(execFile)(srtWin.exe, [...srtWin.prependArgs, "acl", "forget", "--json", ...its], { windowsHide: true, timeout: 600_000 }) } finally { done() }
}

/**
 * On Windows, changing who may use a folder also writes down again what
 * everything inside it had a moment ago, and that can undo what another command
 * was just given there. So these changes take turns on the whole computer. The
 * turn is a name that only one process can hold, and it goes when that ends.
 */
export async function permissionTurn(): Promise<() => void> {
  // Not forever: another program could sit on the name, and going on is wrong only rarely.
  for (const end = Date.now() + 120_000; Date.now() < end; await pause(20 + Math.random() * 40)) {
    const turn = net.createServer((c) => c.destroy())
    turn.listen("\\\\.\\pipe\\fenir-permissions")
    if (await once(turn, "listening").then(() => true, () => false)) return () => { turn.close() }
  }
  return () => {}
}

/**
 * Node and PowerShell look at every folder on the way to a file, and stop at
 * one they may know nothing about. So the account may ask what those folders
 * are. It still can't list them or open anything in them. Each is changed once.
 */
async function openTheWay(own: string, places: string[], account: string): Promise<void> {
  const run = promisify(execFile), options = { windowsHide: true, timeout: 600_000 }
  const inside = own.toLowerCase() + path.sep, above = new Set<string>()
  for (const place of places)
    for (let at = path.dirname(place); at.toLowerCase().startsWith(inside); at = path.dirname(at)) above.add(at)
  for (const at of [...above].sort()) {
    const { stdout } = await run("icacls", [at, "/findsid", `*${account}`], options) // names the folder only when it finds the account there
    if (!stdout.toLowerCase().includes(at.toLowerCase())) await run("icacls", [at, "/grant", `*${account}:(S,RA)`], options)
  }
}

/** Everything on the disk but the system's own folders: homes, other disks, shares, and whatever else was put there. */
function closedFolders(own: string, runner: string, more: string[]): string[] {
  const system = new Set(["bin", "boot", "dev", "etc", "lib", "lib32", "lib64", "libx32", "nix", "opt", "proc", "sbin", "snap", "sys", "usr",
    ...(mac ? ["Applications", "Library", "System", "cores", "private", "var"] : [])])
  const others = fs.readdirSync("/", { withFileTypes: true }).filter((e) => e.isDirectory() && !system.has(e.name)).map((e) => `/${e.name}`)
  // A Mac's own programs read parts of /private/var. Logs, mail and what programs put aside for a person are not among them.
  const inVar = mac ? ["tmp", "log", "mail", "spool", "folders", "root"].map((p) => `/private/var/${p}`) : []
  return [...new Set([...others, own, path.dirname(own), runner, ...more, os.tmpdir(), "/tmp", ...inVar].filter((p) => fs.existsSync(p)).flatMap((p) => [p, fs.realpathSync(p)]))]
    .filter((p) => p !== "/")
}

/** A Mac refuses these to nearly every program, and nothing goes wrong. */
const harmless = /deny\(\d+\) (sysctl-read|file-read-data .*\/\.CFUserTextEncoding$)/

/** Inside closed folders, but tools need them: NixOS keeps all of its programs there. */
const reopened = ["/run/current-system", "/run/systemd/resolve"]

/**
 * Apple's libraries don't go by TMPDIR. All of a person's programs share one folder for temporary files and one
 * for caches, unless a name is set. Then they use what has that name in there, so links to the job's own folder
 * are put there. Real folders wouldn't do: when a command deletes one, macOS makes another that nobody can delete.
 */
async function linkAppleFolders(name: string, temporary: string, links: string[]): Promise<string[]> {
  const shared = []
  for (const kind of ["TEMP", "CACHE"]) {
    const { stdout } = await promisify(execFile)("/usr/bin/getconf", [`DARWIN_USER_${kind}_DIR`])
    shared.push(fs.realpathSync(stdout.trim()))
  }
  for (const at of shared) {
    fs.symlinkSync(temporary, path.join(at, name))
    links.push(path.join(at, name))
  }
  // Where Xcode's tools are. Finding out again takes most of a second each time. A command may never
  // write it, because the person's own programs run what it names.
  const tools = path.join(shared[0]!, "xcrun_db")
  return fs.existsSync(tools) ? [...links, tools] : links
}

/**
 * A Mac's own `git` only looks up the real one, for each home anew. In a box that takes most of a second and prints
 * that it can't note what it found. So there `git` is a line that starts the real one, in the box's own folder.
 */
async function pathWithGit(all: string, temporary: string, made: string[]): Promise<string> {
  const tools = await promisify(execFile)("/usr/bin/xcode-select", ["-p"]).then((r) => r.stdout.trim(), () => ""), real = path.join(tools, "usr/bin/git")
  if (!tools || !fs.existsSync(real)) return all
  const dir = fs.mkdtempSync(path.join(temporary, "git-"))
  made.push(dir)
  fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh\nexec '${real.replaceAll("'", "'\\''")}' "$@"\n`, { mode: 0o755 })
  return all.split(":").flatMap((p) => (p === "/usr/bin" ? [dir, p] : [p])).join(":") // one that the person installed themselves still comes first
}

/** On Windows, what is installed there is open to every account already, and only administrators may change who may use it. */
const everyones = (p: string) => windows && p.toLowerCase().startsWith(`${process.env.ProgramFiles ?? "C:\\Program Files"}\\`.toLowerCase())

/** The sandbox tells programs to go to private addresses directly, where nothing is open. So one that was allowed has to be asked for like any other. */
const onlyOwn = "export NO_PROXY=localhost,127.0.0.1,::1 no_proxy=localhost,127.0.0.1,::1; "

const literal = (p: string) => ({ path: p, literal: true as const })

export async function contain(command: string, shell: Command["shell"], l: Limits): Promise<Contained> {
  if (l.homeClosed && !l.hosts.every(hasPublicName)) throw new Error("Here, a command can only reach sites with a public name")
  // Those the sandbox opens by itself, without asking the filter.
  const here = l.fenir !== undefined && isFenirs(l.fenir, l.door)
  if (here && l.hosts.some((h) => /^(127\..*|(.*\.)?localhost)(:\d+)?$/i.test(h))) throw new Error("Fenir itself runs on this computer, so only its owner's commands can reach what else runs here")
  for (const dir of [l.work, l.home, l.temporary]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Links in the way would name a place twice, once closed and once open.
  const [work, home, temporary, runner] = [l.work, l.home, l.temporary, l.runner].map((p) => fs.realpathSync.native(p)) as [string, string, string, string]
  const own = os.homedir(), id = randomBytes(16).toString("base64url")
  const closed = windows ? [] : closedFolders(own, runner, l.closed) // there it runs as another account, which can read none of this to begin with

  let endTurn = () => {}
  if (windows) {
    // Elsewhere a folder is often open to every account of the computer.
    const ownersHome = fs.realpathSync.native(own)
    if (!runner.toLowerCase().startsWith(ownersHome.toLowerCase() + "\\")) throw new Error("On Windows the runner's folder has to be inside your own user folder")
    const account = await closeOtherSpaces(runner, fs.realpathSync.native(l.space))
    endTurn = await permissionTurn()
    try { await openTheWay(ownersHome, [path.dirname(work), ...l.readable.map((p) => fs.realpathSync.native(p))], account) } catch (e) { endTurn(); throw e }
  }

  // The sandbox's own sockets go here, in a short path, since a socket's can't be long.
  delete process.env.JAVA_TOOL_OPTIONS // the sandbox would hand it on
  const sockets = process.platform === "linux" ? fs.mkdtempSync("/tmp/fenir-") : undefined
  if (sockets) process.env.TMPDIR = sockets
  if (!windows) {
    // The sandbox protects Git hooks, shell profiles and the like where it starts, for programs
    // outside it that would run them later. Nothing outside uses a job's folder, and Git needs them.
    process.chdir(temporary)
    process.env.CLAUDE_CODE_TMPDIR = temporary // otherwise all commands share one
  }
  const links: string[] = [], folders: string[] = [], name = `fenir-${id}`
  // The sandbox hands every connection that it allows on to this, which looks for itself where that goes. Only this computer's own names it would open directly.
  const outside = openHome({ networks: () => l.networks }), named = new Set(l.hosts.map((h) => h.toLowerCase()))
  // What is in the home and its person named stays open to the owner's. Nothing else there does. The sandbox itself opens no name that leads there.
  const open = (name: string, port: number) => !l.homeClosed && !hasPublicName(name) && [name, `${name}:${port}`].some((n) => named.has(n.toLowerCase())), atHome = [...named].some((h) => h !== "*" && !hasPublicName(h) && !net.isIP(h.replace(/:\d+$/, "")))
  // Whatever its person named, and whatever name leads there.
  const fenirs = l.fenir && openReach(outside, { reach: () => ({ home: "others", administer: false }), fenir: () => l.fenir!, here })
  const filter = (l.homeClosed || l.web || atHome || fenirs) && !l.out ? openWayOut({ has: async (ip, name, port) => (await fenirs?.has(ip, name, port) ?? false) || (!open(name, port) && await outside.has(ip, name, port)), named: open }) : undefined
  const close = async () => {
    filter?.close()
    filter?.closeAllConnections()
    for (const link of links) fs.rmSync(link, { force: true })
    for (const dir of folders) try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* the command closed it: it goes with the job */ }
    await SandboxManager.reset()
    if (sockets) fs.rmSync(sockets, { recursive: true, force: true })
  }
  try {
    const apple = mac ? await linkAppleFolders(name, temporary, links) : []
    if (filter) { filter.listen(0, "127.0.0.1"); await once(filter, "listening") }
    const via = l.homeClosed && l.out ? l.out : filter && `http://127.0.0.1:${(filter.address() as net.AddressInfo).port}`
    await SandboxManager.initialize({
      network: { ...(via ? { parentProxy: { http: via, https: via, noProxy: "" } } : {}), allowedDomains: l.hosts, deniedDomains: [], deniedResolvedAddresses: localNetworks, strictAllowlist: !l.web },
      filesystem: {
        denyRead: closed.map(literal),
        // PowerShell can only start in a folder that it can find in the one above, which holds these three alone.
        allowRead: [work, home, temporary, ...apple, ...(windows ? [path.dirname(work)] : []), ...(everyones(helpers) ? [] : [helpers]), ...(sockets ? [sockets] : []), ...Object.values(trusted), ...(windows ? [] : reopened.filter((p) => fs.existsSync(p))), ...l.readable,
          // On a Mac a program that asks what it prints to is refused otherwise, and Node stops at that.
          ...(mac ? [path.join(fs.realpathSync(path.dirname(l.output)), path.basename(l.output))] : [])].map(literal),
        allowWrite: [work, home, temporary].map(literal),
        denyWrite: [],
      },
      // One folder the sandbox opens to every command, whoever it is for. Only a rule for secrets closes it.
      ...(windows ? {} : { credentials: { files: [{ path: "/tmp/claude", mode: "deny" }] } }),
      ...(windows ? { windows: { proxyPortRange: windowsPorts, srtWin: { path: VENDORED_SRT_WIN_EXE } } } : {}),
      // What isn't on the list goes on to the filter, which looks where it leads. This computer's own names would go around that.
    }, l.web ? async ({ host }) => hasPublicName(host) || isPublic(host.replace(/^\[|\]$/g, "")) : undefined, mac).finally(() => endTurn())
    const { argv, env } = await SandboxManager.wrapWithSandboxArgv(windows ? `${ownFolders(work, home, temporary)}\n${command}` : `${onlyOwn}${command}`, shell === "bash" ? "/bin/bash" : "powershell", undefined, undefined, work, { commandId: id })
    return {
      file: argv[0]!, args: argv.slice(1), cwd: work,
      // On Windows this is for the sandbox's own program. The command gets a new one from its account.
      env: windows ? env as Record<string, string> : {
        ...trusted,
        PATH: mac ? await pathWithGit(process.env.PATH ?? "/usr/bin:/bin", temporary, folders) : process.env.PATH ?? "/usr/bin:/bin", HOME: home, TMPDIR: temporary,
        ...(mac ? { CFFIXED_USER_HOME: home, DIRHELPER_USER_DIR_SUFFIX: name } : {}), // the same two, for Apple's libraries
        NODE_USE_ENV_PROXY: "1", // Node's own fetch ignores the proxy without it
        LANG: process.env.LANG ?? (mac ? "en_US.UTF-8" : "C.UTF-8"),
      },
      blocked: () => [...new Set(SandboxManager.getSandboxViolationStore().getViolations().map((v) => v.line).filter((line) => !harmless.test(line)).map((line) => line.replace(/\(\d+\) deny\(\d+\)/, ":")))],
      close,
    }
  } catch (e) {
    await close().catch(() => {})
    throw e
  }
}

/**
 * For PowerShell. The account's own folders are the same for every job, so tools are sent to the job's instead.
 * PowerShell starts in C:\ without a word when it can't reach the job's folder, so it goes there or stops. A
 * refusal ends only that one line, whatever -ErrorAction says, so it is caught.
 */
export function ownFolders(work: string, home: string, temporary: string): string {
  const roaming = path.join(home, "AppData", "Roaming"), local = path.join(home, "AppData", "Local")
  const quote = (p: string) => `'${p.replaceAll("'", "''")}'`
  const set = { USERPROFILE: home, HOME: home, APPDATA: roaming, LOCALAPPDATA: local, TEMP: temporary, TMP: temporary, NODE_USE_ENV_PROXY: "1",
    // pnpm and npm are scripts to PowerShell, and Windows lets a new account run none. Containment is the limit here, not this.
    PSExecutionPolicyPreference: "RemoteSigned" }
  // Made by the command's account: a link the job left in its home must not lead the runner's own hand.
  return [`try { Set-Location -LiteralPath ${quote(work)} -ErrorAction Stop } catch { [Console]::Error.WriteLine("[Fenir] Nothing ran, because the job's folder can't be opened: $_"); exit 1 }`,
    `$null = New-Item -ItemType Directory -Force -Path ${quote(roaming)}, ${quote(local)}`, ...Object.entries(set).map(([k, v]) => `$env:${k} = ${quote(v)}`)].join("\n")
}
