// Runs a command where it can read and write its own job and reach the sites it
// was given, and nothing else of this computer's owner. Each holder process
// calls `contain` once, so two commands never share limits.
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { SandboxManager } from "@anthropic-ai/sandbox-runtime"
import type { Command } from "@fenir/protocol"

const windows = process.platform === "win32"

/** `work` is the job's folder and `home` its own home folder. The runner's folder is closed, apart from those two. */
export type Limits = { work: string; home: string; runner: string; readable: string[]; hosts: string[] }
export type Contained = {
  file: string; args: string[]; env: Record<string, string>
  /** What it tried and was refused. */
  blocked(): string[]
  close(): Promise<void>
}

/** Set up by scripts/setup/windows.ps1. The usual 10 ports would limit how many commands run at once. */
export const windowsPorts: [number, number] = [60080, 60179]

/** Addresses in the home network and on Tailscale. A site's name can't be used to reach them. */
const localNetworks = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7", "fec0::/10"]

export async function checkContainment(): Promise<{ ok: boolean; missing: string[] }> {
  if (!SandboxManager.isSupportedPlatform()) return { ok: false, missing: ["a supported system"] }
  const { errors } = await SandboxManager.checkDependenciesAsync()
  return { ok: errors.length === 0, missing: errors }
}

/** Programs of the sandbox itself that start inside it. */
const helpers = path.join(fs.realpathSync(path.dirname(fileURLToPath(import.meta.resolve("@anthropic-ai/sandbox-runtime")))), "..", "vendor")

/** Extra roots this computer was told to trust, for a network that needs its own. */
const trusted = Object.fromEntries(["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "GIT_SSL_CAINFO"]
  .flatMap((name) => { const file = process.env[name]; return file && fs.existsSync(file) ? [[name, file]] : [] })) as Record<string, string>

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
    ...(windows ? { windows: { proxyPortRange: windowsPorts } } : {}),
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
