// Runs a command where it can read and write its own job and reach the sites it
// was given, and nothing else of this computer's owner. Each holder process
// calls `contain` once, so two commands never share limits.
import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { checkWindowsDependenciesAsync, getWindowsSandboxUserStatusAsync, resolveSrtWin, SandboxManager, VENDORED_SRT_WIN_EXE } from "@anthropic-ai/sandbox-runtime"
import type { Command } from "@fenir/protocol"

const windows = process.platform === "win32"

/** `work` is the job's folder and `home` its own home folder. The runner's folder is closed, apart from those two. `space` holds all jobs of one space. */
export type Limits = { work: string; home: string; space: string; runner: string; readable: string[]; hosts: string[] }
export type Contained = {
  file: string; args: string[]; env: Record<string, string>
  /** What it tried and was refused. */
  blocked(): string[]
  close(): Promise<void>
}

/** Set up by scripts/setup/windows.ps1. One for each command at once: 10 by default, 65 at most. */
export const windowsPorts: [number, number] = [60080, 60144]

/** Addresses in the home network and on Tailscale. A site's name can't be used to reach them. */
const localNetworks = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7", "fec0::/10"]

export async function checkContainment(): Promise<{ ok: boolean; missing: string[] }> {
  if (!SandboxManager.isSupportedPlatform()) return { ok: false, missing: ["a supported system"] }
  const { errors } = windows
    ? await checkWindowsDependenciesAsync({ srtWin: resolveSrtWin({ path: VENDORED_SRT_WIN_EXE }), proxyPortRange: windowsPorts })
    : await SandboxManager.checkDependenciesAsync()
  return { ok: errors.length === 0, missing: errors }
}

/** Programs of the sandbox itself that start inside it. */
const helpers = path.join(fs.realpathSync(path.dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/sandbox-runtime")))), "..", "vendor")

/** Extra roots this computer was told to trust, for a network that needs its own. */
const trusted = Object.fromEntries(["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO"]
  .flatMap((name) => { const file = process.env[name]; return file && fs.existsSync(file) ? [[name, file]] : [] })) as Record<string, string>

/**
 * Windows runs every contained command as one account, and lets that account
 * keep reading each folder it was ever given. So before a command starts, the
 * folders of all other spaces are closed again. No command of another space
 * runs meanwhile: the runner and the holder see to that.
 */
async function closeOtherSpaces(runner: string, space: string): Promise<void> {
  const srtWin = resolveSrtWin({ path: VENDORED_SRT_WIN_EXE })
  const { persistentGrants } = await getWindowsSandboxUserStatusAsync({ srtWin })
  if (persistentGrants?.state === "unknown") throw new Error(`Windows can't say which folders contained commands can read: ${persistentGrants.reason}`)
  const key = (p: string) => p.replace(/^\\\\\?\\/, "").toLowerCase() + "\\"
  const others = (persistentGrants?.roots ?? []).filter((p) => key(p).startsWith(key(runner)) && !key(p).startsWith(key(space)))
  if (others.length) await promisify(execFile)(srtWin.exe, [...srtWin.prependArgs, "acl", "forget", "--json", ...others], { windowsHide: true, timeout: 600_000 })
}

const literal = (p: string) => ({ path: p, literal: true as const })

export async function contain(command: string, shell: Command["shell"], l: Limits): Promise<Contained> {
  const temporary = path.join(l.home, "tmp")
  for (const dir of [l.work, l.home, temporary]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Links in the way would name a place twice, once closed and once open.
  const [work, home, runner] = [l.work, l.home, l.runner].map((p) => fs.realpathSync.native(p)) as [string, string, string]
  const own = os.homedir(), id = randomBytes(16).toString("base64url")
  const closed = windows
    ? [] // it runs as another account there, which can read none of this to begin with
    : [...new Set([own, path.dirname(own), "/root", "/home", "/Users", "/Volumes", "/mnt", "/media", runner, os.tmpdir(), "/tmp", "/var/tmp"])]
        .filter((p) => p !== "/" && fs.existsSync(p))

  if (windows) {
    // Elsewhere a folder is often open to every account of the computer.
    if (!runner.toLowerCase().startsWith(fs.realpathSync.native(own).toLowerCase() + "\\")) throw new Error("On Windows the runner's folder has to be inside your own user folder")
    await closeOtherSpaces(runner, fs.realpathSync.native(l.space))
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
  await SandboxManager.initialize({
    network: { allowedDomains: l.hosts, deniedDomains: [], deniedResolvedAddresses: localNetworks, strictAllowlist: true },
    filesystem: {
      denyRead: closed.map(literal),
      allowRead: [work, home, helpers, ...(sockets ? [sockets] : []), ...Object.values(trusted), ...l.readable].map(literal),
      allowWrite: [work, home].map(literal),
      denyWrite: [],
    },
    // One folder the sandbox opens to every command, whoever it is for. Only a rule for secrets closes it.
    ...(windows ? {} : { credentials: { files: [{ path: "/tmp/claude", mode: "deny" }] } }),
    ...(windows ? { windows: { proxyPortRange: windowsPorts, srtWin: { path: VENDORED_SRT_WIN_EXE } } } : {}),
  }, undefined, process.platform === "darwin")
  const { argv, env } = await SandboxManager.wrapWithSandboxArgv(windows ? `$env:NODE_USE_ENV_PROXY = "1"\n${command}` : command, shell === "bash" ? "/bin/bash" : "powershell", undefined, undefined, work, { commandId: id })
  return {
    file: argv[0]!, args: argv.slice(1),
    // On Windows this is for the sandbox's own program. The command gets a new one from its account.
    env: windows ? env as Record<string, string> : {
      ...trusted,
      PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: home, TMPDIR: temporary,
      NODE_USE_ENV_PROXY: "1", // Node's own fetch ignores the proxy without it
      LANG: process.env.LANG ?? (process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8"),
    },
    blocked: () => [...new Set(SandboxManager.getSandboxViolationStore().getViolations().map((v) => v.line))],
    async close() {
      await SandboxManager.reset()
      if (sockets) fs.rmSync(sockets, { recursive: true, force: true })
    },
  }
}
