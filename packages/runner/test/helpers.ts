import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { TestContext } from "node:test"
import { pathToFileURL } from "node:url"
import type { Command } from "@fenir/protocol"
import { openRecords, type Records } from "../src/records.ts"

export const windows = process.platform === "win32"
process.env.FENIR_TEST_MANY_RUNNERS = "1" // tests have a runner each, and Windows allows one
export const holderFile = path.join(import.meta.dirname, "..", "src", "holder.ts")
export const fixture = (name: string) => path.join(import.meta.dirname, "fixtures", name)

const folders: string[] = []
// At the very end, since Windows refuses while a database or a program in it is still open.
process.on("exit", () => {
  for (const dir of folders) try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* the system clears its temporary files */ }
})
export function folder(_t: TestContext, at = os.tmpdir()): string {
  let dir = fs.mkdtempSync(path.join(at, "fenir-"))
  // CI's is spelled C:\Users\RUNNER~1, which another account can't look up. A refusal for that reason would prove nothing.
  if (windows) dir = fs.realpathSync.native(dir)
  folders.push(dir)
  return dir
}
/** For what a command in a box works in, or has to be kept out of. On Windows that is in the person's own folder, and CI keeps the other temporary files on a faster disk, where a folder that is closed to everyone can still be opened. */
export const homeFolder = (t: TestContext): string => folder(t, windows ? path.join(os.homedir(), "AppData", "Local", "Temp") : undefined)

/** A shell line that adds one line to a file. */
export const tally = (file: string) => (windows ? `Add-Content -LiteralPath '${file}' -Value x` : `echo x >> '${file}'`)
/** A shell line that runs one of the fixtures with Node. */
export const node = (script: string, ...args: string[]) =>
  `${windows ? "& " : ""}${[process.execPath, fixture(script), ...args].map((a) => `'${a}'`).join(" ")}`
export function lines(file: string): string[] {
  for (let tries = 1; ; tries++) try { return fs.readFileSync(file, "utf8").trim().split(/\s+/).filter(Boolean) } catch (e) {
    const { code } = e as NodeJS.ErrnoException
    if (code === "ENOENT") return []
    if (code !== "EBUSY" || tries === 50) throw e // Windows refuses for as long as a command is writing it
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
  }
}

export function received(dir: string, id: string, command: string, change: Partial<Command> = {}): { records: Records; at: string } {
  const records = openRecords(path.join(dir, "records"))
  records.receive({
    id, space: "s-ana", job: "j1", command, shell: windows ? "powershell" : "bash",
    level: "trusted", hosts: [], timeoutMs: 120_000, ...change,
  })
  return { records, at: records.folder(id) }
}

export async function until(what: string, check: () => unknown, ms = 60_000): Promise<void> {
  for (const end = Date.now() + ms; !(await check());) {
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

export type Point = "after-receive" | "before-claim" | "after-claim" | "preparing" | "before-save"
/** The environment in which our own processes stop at a point and leave a file named "paused" in the command's folder. */
export const pausing = (point?: Point): NodeJS.ProcessEnv => ({
  ...process.env, NODE_OPTIONS: `--import ${pathToFileURL(fixture("pause.ts")).href}`, FENIR_TEST_PAUSE: point ?? "",
})

/** Starts a holder that stops at the named point, and returns once it is there. */
export async function pausedHolder(at: string, point: Point): Promise<ChildProcess> {
  const p = spawn(process.execPath, [holderFile, at], { stdio: "inherit", env: pausing(point) })
  await until(point, () => fs.existsSync(path.join(at, "paused")))
  return p
}

export async function kill(p: ChildProcess): Promise<void> {
  const closed = once(p, "close")
  p.kill("SIGKILL")
  await closed
}

export function running(pid: number): boolean {
  if (windows) return execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/NH"], { encoding: "utf8" }).includes(String(pid))
  try { return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z") } catch { return false }
}

export function memoryMb(pid: number): number {
  const out = windows
    ? execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).WorkingSet64 / 1KB`], { encoding: "utf8" })
    : execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" })
  return Number(out.trim()) / 1024
}

/** A command that prints what it is told to, when it is told to. */
export function speaker(file: string) {
  const add = (line: string) => fs.appendFileSync(file, `${line}\n`)
  return { command: node("says.ts", file), say: (...pieces: (string | Buffer)[]) => { for (const p of pieces) add(Buffer.from(p as string).toString("base64")) }, end: () => add("") }
}
