// Git and GitHub's own program, as this computer's owner has them, for what happens to a
// repository outside of a box. Nothing here runs in a folder that a task works in, and
// nothing that a task made is ever run: hooks and the like are off, and only bare
// repositories of Fenir's take in what tasks give.
import { spawn } from "node:child_process"
import { CantDo } from "./asks.ts"

/** It ended with an error, and `said` why. `out`: what it had printed beside that. */
export class Failed extends Error {
  said: string
  code: number
  out: string
  constructor(said: string, code: number, out = "") { super(said || `It ended with ${code}`); this.said = said; this.code = code; this.out = out }
}
/** The program isn't on this computer. */
export class Missing extends CantDo {}
/** Addresses can carry a password. */
export const withoutSecrets = (text: string) => text.replace(/(\w+:\/\/)[^\s/@]+@/g, "$1")

/** With all that it started. */
export function endAll(pid: number): void {
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {})
  else try { process.kill(-pid, "SIGKILL") } catch { /* it had ended */ }
}
/** What went wrong, without how far it had come. */
const withoutProgress = (text: string) => text.split(/[\r\n]+/).filter((l) => !/^(remote: )?[A-Z][\w ]+: +(\d+% \(|\d+, done|\d+ \(delta)/.test(l)).join("\n").trim()

/** `to`: takes what it prints, piece by piece, however much that is. `cut`: with more bytes than this, the beginning is enough. `idle`: ends it once it has printed nothing for so long, which needs one that says how far it is. */
type How = { to?: (bytes: Buffer) => Promise<void>; cut?: number; cwd?: string; env?: Record<string, string>; input?: string; signal: AbortSignal; most?: number; ms?: number; idle?: number }
function start(file: string, args: string[], o: How): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_") || name === "GIT_SSL_CAINFO")) as Record<string, string>
  return new Promise((done, fail) => {
    // Without `ms` it takes as long as it takes, such as what goes over a slow connection.
    const signal = o.ms === undefined ? o.signal : AbortSignal.any([o.signal, AbortSignal.timeout(o.ms)])
    if (signal.aborted) return fail(signal.reason)
    const child = spawn(file, args, { ...(o.cwd ? { cwd: o.cwd } : {}), env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", GCM_INTERACTIVE: "never", GH_PROMPT_DISABLED: "1", LC_ALL: "C", ...o.env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" })
    // With what it started, such as ssh, which would go on and keep its output open.
    const end = () => { if (child.pid !== undefined) endAll(child.pid) }, gone = () => { end(); fail(signal.reason) }
    signal.addEventListener("abort", gone, { once: true })
    const out: Buffer[] = [], most = o.cut ?? o.most ?? 16 << 20
    let size = 0, err = "", passed: Promise<unknown> = Promise.resolve()
    child.stdin.on("error", () => {})
    const idle = o.idle === undefined ? undefined : setTimeout(() => { end(); fail(new Failed("The connection stood still", -1)) }, o.idle)
    child.stdin.end(o.input ?? "")
    // Whoever takes it may be gone, and then nobody needs the rest.
    if (o.to) passed = (async () => { for await (const d of child.stdout) await o.to!(d as Buffer) })().then(() => undefined, (e: unknown) => { end(); return e })
    else child.stdout.on("data", (d: Buffer) => { if ((size += d.length) <= most || (o.cut !== undefined && size - d.length < most)) out.push(d); if (size > most) end() })
    child.stderr.on("data", (d) => { idle?.refresh(); err = (err + d).slice(-4000) })
    child.on("error", (e) => fail((e as NodeJS.ErrnoException).code === "ENOENT" ? new Missing(`${file === "git" ? "Git" : `The program ${file}`} isn't installed on this computer`) : e))
    child.on("close", () => { clearTimeout(idle); signal.removeEventListener("abort", gone) })
    child.on("close", (code) => void passed.then((e) => (e !== undefined ? fail(e) : code === 0 || (o.cut !== undefined && size > most) ? done(Buffer.concat(out).toString("utf8")) : fail(size > most ? new CantDo("It is too large to show") : new Failed(withoutSecrets(withoutProgress(err)), code ?? -1, Buffer.concat(out).toString("utf8"))))))
  })
}

/** Without what a repository, or whoever wrote to it, could have it run. */
const quiet = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "commit.gpgSign=false", "submodule.recurse=false", "protocol.allow=never", "gc.auto=0", "maintenance.auto=false"]
/** `reach`: which kinds of address it may use. `own`: with the owner's settings, which hold how they sign in. */
export function git(args: string[], o: How & { reach?: ("https" | "http" | "git" | "ssh" | "file")[]; own?: boolean; set?: string[] }): Promise<string> {
  const set = [...quiet, ...(o.reach ?? []).map((p) => `protocol.${p}.allow=always`), ...o.set ?? []]
  return start("git", [...set.flatMap((s) => ["-c", s]), ...args], { ...o, env: { ...(o.own ? {} : { GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }), ...o.env } })
}
export const gh = (args: string[], o: How) => start("gh", args, o)
/** As one text, or undefined if it isn't so. */
export async function maybe(x: Promise<string>): Promise<string | undefined> { try { return (await x).trim() } catch (e) { if (e instanceof Failed) return undefined; throw e } }
