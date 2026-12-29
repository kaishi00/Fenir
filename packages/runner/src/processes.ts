// Starts a command with everything it starts itself, and ends all of it.
import { execFile, execFileSync, spawn } from "node:child_process"
import os from "node:os"

export interface Tree {
  /** The exit code. Rejects only if the command could not be started. */
  exited: Promise<number>
  /** True: nothing is left running. */
  stop(graceMs: number): Promise<boolean>
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/**
 * On Mac and Linux the command leads its own process group, which its children
 * join. One that leaves the group on purpose can't be seen from here.
 */
function groupRuns(group: number): boolean {
  try { process.kill(-group, 0) } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ESRCH") return false
  }
  // A process that ended but wasn't collected yet still counts for the signal.
  try {
    return execFileSync("ps", ["-A", "-o", "pgid=,stat="], { encoding: "utf8", maxBuffer: 1 << 26 })
      .split("\n").some((line) => { const [id, state] = line.trim().split(/\s+/); return Number(id) === group && !state?.startsWith("Z") })
  } catch { return true }
}

function signalGroup(group: number, signal: NodeJS.Signals): void {
  try { process.kill(-group, signal) } catch { /* groupRuns says what is left */ }
}

async function groupEnds(group: number, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; groupRuns(group);) {
    if (Date.now() >= end) return false
    await wait(50)
  }
  return true
}

export function startTree(o: { file: string; args: string[]; cwd: string; env: Record<string, string>; output: number }): Tree {
  const windows = process.platform === "win32"
  const child = spawn(o.file, o.args, {
    cwd: o.cwd, env: o.env, detached: !windows, windowsHide: true, stdio: ["ignore", o.output, o.output],
  })
  const { pid } = child
  let over = pid === undefined
  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", (e) => { if (pid === undefined) reject(e) })
    child.on("exit", (code, signal) => {
      over = true
      resolve(code ?? 128 + os.constants.signals[signal!])
    })
  })
  return {
    exited,
    async stop(graceMs) {
      if (pid === undefined) return true
      if (windows) {
        // Windows has no polite way to end a command without a window.
        const ended = await new Promise<boolean>((r) => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, (e) => r(!e)))
        return ended || over
      }
      signalGroup(pid, "SIGTERM")
      if (await groupEnds(pid, graceMs)) return true
      signalGroup(pid, "SIGKILL")
      return groupEnds(pid, 2000)
    },
  }
}
