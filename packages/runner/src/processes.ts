// Starts a command with everything it starts itself, and ends all of it.
import { execFile, execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"

export interface Tree {
  /** The exit code. Rejects only if the command could not be started. */
  exited: Promise<number>
  /** True: nothing is left running. */
  stop(graceMs: number): Promise<boolean>
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Set in a command's environment, so what it starts can be found later. */
export const markName = "FENIR_COMMAND"

/** Every process whose environment holds the mark. */
function marked(mark: string): Set<number> {
  const line = `${markName}=${mark}`
  if (process.platform === "linux")
    return new Set(fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => {
      try { return fs.readFileSync(`/proc/${p}/environ`, "utf8").split("\0").includes(line) } catch { return false } // ended, or not ours
    }).map(Number))
  return new Set(ps("-axEww", "-o", "pid=,command=").filter((l) => l.includes(line)).map((l) => parseInt(l, 10)))
}
const ps = (...args: string[]) =>
  execFileSync("ps", args, { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n").map((l) => l.trim()).filter(Boolean)

/**
 * On Mac and Linux: what is left of a command. That is its process group, all
 * that descends from it, and all that carries its mark. A program that leaves
 * its group, loses its parent and clears its environment can't be seen from
 * here. Containment is what ends that one on Linux and Windows.
 */
function left(root: number, mark: string): number[] {
  const all = ps("-A", "-o", "pid=,ppid=,pgid=,stat=").map((l) => l.split(/\s+/))
  const found = marked(mark)
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const [pid, parent, group] of all) if (Number(group) === root || Number(pid) === root || found.has(Number(parent))) found.add(Number(pid))
  }
  const ended = new Set(all.filter(([, , , state]) => state!.startsWith("Z")).map(([pid]) => Number(pid)))
  return [...found].filter((pid) => !ended.has(pid) && pid !== process.pid)
}

async function endAll(root: number, mark: string, signal: NodeJS.Signals, ms: number): Promise<boolean> {
  // Kept from one look to the next: one that lost its parent meanwhile is still one of them.
  const told = new Set<number>()
  for (const end = Date.now() + ms; ;) {
    const now = left(root, mark)
    for (const pid of now) if (!told.has(pid)) {
      told.add(pid)
      try { process.kill(pid, signal) } catch { /* it just ended */ }
    }
    // Looked at again until nothing is found: one may have started another just before it was told.
    if (!now.length && ![...told].some(alive)) return true
    if (Date.now() >= end) return false
    await wait(50)
  }
}
function alive(pid: number): boolean {
  try { process.kill(pid, 0) } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH" }
  if (process.platform === "win32") return true
  // One that ended but wasn't collected yet still counts for the signal.
  try { return !ps("-o", "stat=", "-p", String(pid))[0]?.startsWith("Z") } catch { return false }
}

export function startTree(o: { file: string; args: string[]; cwd: string; env: Record<string, string>; mark: string; output: number }): Tree {
  const windows = process.platform === "win32"
  const child = spawn(o.file, o.args, {
    cwd: o.cwd, env: { ...o.env, [markName]: o.mark }, detached: !windows, windowsHide: true, stdio: ["ignore", o.output, o.output],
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
        const refused = await new Promise<string | undefined>((r) => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, (e, _, said) => r(e ? said : undefined)))
        if (refused === undefined) return true
        // It may not end what runs as the sandbox's account. That ends with the
        // sandbox's own program, a moment later, so those it names are watched.
        const named = [...refused.matchAll(/\d+/g)].map(([n]) => Number(n)).filter((n) => n !== process.pid)
        for (const end = Date.now() + graceMs; ; await wait(50)) {
          if (over && !named.some(alive)) return true
          if (Date.now() >= end) return false
        }
      }
      try {
        return (await endAll(pid, o.mark, "SIGTERM", graceMs)) || (await endAll(pid, o.mark, "SIGKILL", 2000))
      } catch { return false } // without a list of processes, nobody can say
    },
  }
}
