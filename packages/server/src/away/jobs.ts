// What Tailscale needs an administrator for, as jobs with fixed names. A unit that server.sh made starts this as root once
// the server has left a file with a job's name in `jobs` in its folder:
//   node jobs.ts <the server's folder> <the server's port>
// Removing Fenir ends what is passed on with `node jobs.ts --stop <the port>`, which reads and writes nothing in that folder.
// The server isn't trusted here. Only that name counts, nothing in the file is read, and no job does harm in the hands of
// whoever took the server over: Tailscale's SSH, its routes and its DNS aren't turned on, and Fenir's account never gets Tailscale's
// own "operator" right, which could turn them on. What came of a job is in a folder that only an administrator can change.
import { execFile, execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { promisify } from "node:util"
import { object } from "@fenir/protocol"

const run = promisify(execFile)
export const jobs = ["install", "join", "pass-on", "stop"] as const
export type Job = (typeof jobs)[number]
/** `link`: a page of Tailscale's where the owner has to say yes first. `problem`: why it didn't work. */
export type Came = { job: Job; at: number; link?: string; problem?: string }
export type Jobs = { ask(job: Job): void; waits(): boolean; came(): Came | undefined }

const here = path.join(import.meta.dirname, "..", "..", "..", "..")
const unit = "/etc/systemd/system/fenir-away.path", placeOf = (app: string) => `${app}-away`
const folderIn = (data: string) => path.join(data, "jobs")
/** A name that no program has, so that nothing else can go if the folder leads elsewhere. */
const fileOf = (job: Job) => `away-${job}.wanted`
const isLink = (x: string) => /^https:\/\/login\.tailscale\.com\/[\w/?=&.-]+$/.test(x)

/** The server's side. Nothing where nobody would do a job, such as on Windows, a Mac or from Fenir's source. */
export function openJobs(data: string): Jobs | undefined {
  // One that was installed for another folder does nothing for this one.
  try { if (process.platform !== "linux" || !fs.readFileSync(unit, "utf8").includes(`=${folderIn(data)}/`)) return undefined } catch { return undefined }
  const folder = folderIn(data)
  return {
    ask(job) { fs.mkdirSync(folder, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(folder, fileOf(job)), "") },
    waits: () => jobs.some((job) => fs.existsSync(path.join(folder, fileOf(job)))),
    came() { try { return JSON.parse(fs.readFileSync(path.join(placeOf(here), "came.json"), "utf8")) as Came } catch { return undefined } },
  }
}

/** Where Tailscale's command is, since a service has a short PATH. */
export const command = (): string | undefined => (process.platform === "win32" ? [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe")]
  : ["/usr/bin/tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale", "/snap/bin/tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]).find((f) => fs.existsSync(f))

export type Serving = { port: number; ours: boolean }
/** What Tailscale passes on already, by the port it has there. */
export function serving(said: unknown, port: number): Serving[] {
  const { TCP = {}, Web = {}, AllowFunnel = {} } = object(said ?? {}, "serving") as { AllowFunnel?: Record<string, boolean> | null; TCP?: Record<string, { HTTPS?: boolean }>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> }
  return Object.entries(TCP ?? {}).map(([p, how]) => {
    const at = Object.entries(Web ?? {}).filter(([host]) => host.endsWith(`:${p}`)).flatMap(([, w]) => Object.entries(w.Handlers ?? {}))
    return { port: Number(p), ours: how.HTTPS === true && !Object.entries(AllowFunnel ?? {}).some(([host, all]) => all && host.endsWith(`:${p}`)) && at.length === 1 && at[0]![0] === "/" && at[0]![1].Proxy === `http://127.0.0.1:${port}` }
  })
}
/** Another program's own address there stays as it is. */
export const freePort = (all: Serving[]): number => [443, 8443, 10000, ...Array.from({ length: 100 }, (_, i) => 8444 + i)].find((p) => !all.some((x) => x.port === p))!

export type Doing = { tailscale(...args: string[]): Promise<string>; install(): Promise<void>; /** Fenir installed it. */ ours: boolean; port: number }
/** Also what it said when it failed or took too long, since a link can be in it. */
export async function does(job: Job, d: Doing): Promise<{ link?: string }> {
  const all = async () => serving(JSON.parse(await d.tailscale("serve", "status", "--json") || "{}"), d.port)
  if (job === "install") await d.install()
  // It only begins here. Tailscale has the link then, for everyone on this computer, and goes on by itself once someone signed in there.
  // One that was only turned off keeps all that was set there, which Tailscale does only if nothing at all is said.
  if (job === "join") {
    const state = async () => { const s = JSON.parse(await d.tailscale("status", "--json", "--peers=false")) as { BackendState: string; AuthURL?: string }; return { ...s, fine: !!s.AuthURL || /^(Running|Starting|NeedsMachineAuth)$/.test(s.BackendState) } }
    const before = await state()
    if (!before.fine) await d.tailscale("up", ...(before.BackendState === "NeedsLogin" ? ["--accept-dns=false", "--accept-routes=false", "--timeout=10s"] : [])).catch(async (e: unknown) => { if (!(await state()).fine) throw e })
  }
  if (job === "pass-on" && !(await all()).some((x) => x.ours)) {
    const said = await d.tailscale("serve", "--bg", `--https=${freePort(await all())}`, `http://127.0.0.1:${d.port}`).catch((e: Error) => e.message)
    if ((await all()).some((x) => x.ours)) { if (d.ours) await d.tailscale("set", "--auto-update").catch(() => {}); return {} }
    const link = said.match(/https:\/\/\S+/g)?.find(isLink)
    if (link) return { link }
    throw new Error(said.trim() || "Tailscale didn't pass it on.")
  }
  if (job === "stop") for (const x of await all()) if (x.ours) await d.tailscale("serve", `--https=${x.port}`, "off")
  return {}
}

/** Whether Tailscale runs here, which an administrator can change. */
export type Daemon = { on(): boolean; start(): void; stop(): void }
/** That Fenir was passed on, and that Tailscale was off before this started it. It is kept until all is as it should be, so that another try goes on with it. */
export type Mark = { there(): boolean; off(): boolean; wasOff(): void; gone(): void }
/** For whoever removes Fenir: this is over only once Tailscale has ended it, since it would pass Fenir's port on again after its next start.
 *  It waits for that as long as it takes, and starts a Tailscale that was off for as long. `waits`: says what this waits for. */
export async function ends(d: Doing, mark: Mark, daemon: Daemon, waits: () => void, everyMs = 1000): Promise<void> {
  if (!mark.there()) return
  if (!daemon.on()) mark.wasOff()
  for (let tries = 1; ; tries++) {
    try {
      if (!daemon.on()) daemon.start()
      await does("stop", d)
      if (mark.off()) daemon.stop()
      break
    } catch { if (tries === 5) waits(); await wait(Math.min(tries, 30) * everyMs) }
  }
  mark.gone()
}

type Pin = { version: string; files: Record<string, string> }
/** Tailscale's own program for every Linux, the one that Fenir was tried with. It keeps itself up to date from then on. */
async function install(): Promise<void> {
  // One that is there may only not run yet, such as after a try that was cut off.
  const runs = () => { execFileSync("systemctl", ["daemon-reload"]); execFileSync("systemctl", ["enable", "--now", "tailscaled"]) }
  if (command()) return runs()
  const { version, files } = JSON.parse(fs.readFileSync(path.join(here, "scripts", "setup", "tailscale.json"), "utf8")) as Pin, arch = process.arch === "x64" ? "amd64" : process.arch, sum = files[arch]
  if (!sum) throw new Error("There is no Tailscale for this kind of computer.")
  const into = fs.mkdtempSync(path.join(os.tmpdir(), "tailscale-"))
  try {
    const res = await fetch(`https://pkgs.tailscale.com/stable/tailscale_${version}_${arch}.tgz`, { signal: AbortSignal.timeout(600_000) })
    if (!res.ok) throw new Error(`Tailscale couldn't be downloaded (${res.status}).`)
    const got = Buffer.from(await res.arrayBuffer())
    if (createHash("sha256").update(got).digest("hex") !== sum) throw new Error("What was downloaded isn't the Tailscale that Fenir knows.")
    const file = path.join(into, "it.tgz"), from = path.join(into, `tailscale_${version}_${arch}`)
    fs.writeFileSync(file, got)
    execFileSync("tar", ["-xzf", file, "-C", into, "--no-same-owner"])
    // A container often may not make a network of its own. Tailscale can do without one, which is enough to pass Fenir on.
    let flags = ""
    try { fs.closeSync(fs.openSync("/dev/net/tun", "r+")) } catch { flags = "--tun=userspace-networking" }
    if (!fs.existsSync("/etc/default/tailscaled")) fs.writeFileSync("/etc/default/tailscaled", `PORT="41641"\nFLAGS="${flags}"\n`)
    execFileSync("install", ["-m", "644", path.join(from, "systemd", "tailscaled.service"), "/etc/systemd/system/tailscaled.service"])
    execFileSync("install", ["-m", "755", path.join(from, "tailscaled"), "/usr/sbin/tailscaled"])
    execFileSync("install", ["-m", "755", path.join(from, "tailscale"), "/usr/bin/tailscale.new"])
    fs.renameSync("/usr/bin/tailscale.new", "/usr/bin/tailscale") // last and whole, since this is what says that it is there
    fs.writeFileSync(path.join(placeOf(here), "ours"), "")
    runs()
  } finally { fs.rmSync(into, { recursive: true, force: true }) }
}

const ours = () => fs.existsSync(path.join(placeOf(here), "ours"))
const passes = path.join(placeOf(here), "passes")
const daemon: Daemon = {
  on() { try { execFileSync("systemctl", ["is-active", "--quiet", "tailscaled"]); return true } catch { return false } },
  start() { if (command()) execFileSync("systemctl", ["start", "tailscaled"]) },
  stop() { if (command()) execFileSync("systemctl", ["stop", "tailscaled"]) },
}
async function tailscale(...args: string[]): Promise<string> {
  const at = command()
  if (!at) throw new Error("Tailscale isn't on this computer.")
  try { return (await run(at, args, { timeout: 20_000 })).stdout } catch (e) { const x = e as Error & { stdout?: string; stderr?: string }; throw new Error(`${x.stdout ?? ""}\n${x.stderr ?? ""}`.trim() || x.message) }
}

async function main(data: string, port: number): Promise<void> {
  const place = placeOf(here), file = path.join(place, "came.json")
  fs.mkdirSync(place, { recursive: true, mode: 0o755 })
  // `stop` last: whoever asked for it wants the rest to be over.
  for (const job of jobs) {
    const asked = path.join(folderIn(data), fileOf(job))
    if (!fs.existsSync(asked)) continue
    fs.unlinkSync(asked) // asked once, done once. Not with what is in it, if it is a folder
    let came: Came
    try {
      if (job === "pass-on") fs.appendFileSync(passes, "") // what it says stays. Before it is, so that a crash can't hide it
      const it = await does(job, { port, install, tailscale, ours: ours() })
      if (job === "stop") fs.rmSync(passes, { force: true })
      came = { job, at: Date.now(), ...it }
    } catch (e) { came = { job, at: Date.now(), problem: (e as Error).message.slice(0, 1000) } }
    fs.writeFileSync(`${file}.new`, JSON.stringify(came), { mode: 0o644 })
    fs.renameSync(`${file}.new`, file)
    console.log(`${job}: ${came.problem ?? (came.link ? "needs the owner's yes at Tailscale" : "done")}`)
  }
}

if (import.meta.main) {
  const [data, port] = process.argv.slice(2)
  if (!data || !Number(port)) throw new Error("Usage: jobs.ts <the server's folder> <the server's port>")
  if (data === "--stop") await ends({ port: Number(port), install, tailscale: async (...args) => (command() ? tailscale(...args) : "{}"), ours: ours() }, { there: () => fs.existsSync(passes), off: () => fs.readFileSync(passes, "utf8") === "off", wasOff: () => fs.writeFileSync(passes, "off"), gone: () => fs.rmSync(passes, { force: true }) }, daemon, () => console.error("Tailscale doesn't answer, and would pass port 8420 on again later. This goes on by itself once it does, or once Tailscale is removed. \"systemctl status tailscaled\" says more.")) // one that isn't there passes nothing on
  else await main(data, Number(port))
}
