// Chromium in a box of its own. It sees its programs and one profile, nobody
// else's processes, and no network: the only way out is the household's filter.
// Chromium's own sandbox works inside it, which it doesn't in the one that
// contains commands. The only file that uses playwright-core.
import { execFile } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { chromium, type BrowserContext } from "playwright-core"

export type { BrowserContext, CDPSession, Dialog, Frame, Page } from "playwright-core"

/** What a person's browsers get from the household environment. */
export type Place = {
  /** The person's own folder. Everything that has to outlive a stop is in it. Their commands must not be able to write in its `browser`. */
  folder: string
  /** The socket of the filter that lets this person out, and refuses the home. It speaks HTTP, with CONNECT. */
  wayOut: string
  /** Why this person's work can't be kept apart here, or nothing if it can. Asked before every start. */
  check(): Promise<string | undefined>
}
/** There is no browser, and why. It never runs with less. */
export class NoBrowser extends Error {}

/** Only inside the box, where nothing else is. */
const port = 3128
const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

/** The box's own arguments, up to the program. */
function box(program: string, own: string, wayOut: string): string[] {
  const there = (from: string, to = from) => ["--ro-bind-try", from, to]
  return [
    "--unshare-user", "--unshare-pid", "--unshare-net", "--unshare-ipc", "--unshare-uts", "--unshare-cgroup-try", "--uid", "1000", "--gid", "1000",
    "--hostname", "fenir", "--die-with-parent", "--cap-drop", "ALL", "--clearenv", "--setenv", "HOME", path.join(own, "home"), "--setenv", "PATH", "/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8",
    "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
    "--dir", "/etc", ...there("/etc/fonts"), ...there("/etc/ssl"), ...there("/etc/ld.so.cache"), ...there("/etc/alternatives"),
    "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--ro-bind", program, program,
    ...["data", "home"].flatMap((d) => ["--bind", path.join(own, d), path.join(own, d)]), "--ro-bind", wayOut, "/run/way-out",
  ]
}

/** Why no browser can start on this computer, or nothing. */
export async function checkBox(program: string): Promise<string | undefined> {
  if (process.platform !== "linux") return "Fenir's browser runs on Linux only."
  if (!fs.existsSync(program)) return "Chromium isn't installed."
  const run = promisify(execFile)
  try { await run("socat", ["-V"], { timeout: 10_000 }) } catch { return "socat isn't installed." }
  try { await run("bwrap", ["--unshare-user", "--unshare-pid", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true"], { timeout: 10_000 }) } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "bubblewrap isn't installed." : "This computer doesn't let Fenir build its boxes. If it is a container itself, allow nesting for it."
  }
}

/** `own`: the folder of this one profile. */
export async function startChromium(place: Place, own: string, program = process.env.FENIR_CHROMIUM ?? chromium.executablePath()): Promise<BrowserContext> {
  const why = await place.check() ?? await checkBox(program)
  if (why) throw new NoBrowser(why)
  // A filter that ended can leave its socket behind.
  const filter = net.connect(place.wayOut)
  const there = await once(filter, "connect", { signal: AbortSignal.timeout(3000) }).then(() => true, () => false)
  filter.destroy()
  if (!there) throw new NoBrowser("The filter that keeps the home network closed isn't running.")
  for (const d of ["data", "home"]) fs.mkdirSync(path.join(own, d), { recursive: true, mode: 0o700 })
  // Left behind by one that was killed. Only one runs with this profile, and in a box the number in it could belong to anyone.
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) fs.rmSync(path.join(own, "data", f), { force: true })
  // Not in the person's folder, since it runs outside the box.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-browser-")), start = path.join(outside, "start.sh")
  const inside = `socat TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/way-out & until grep -q ':${port.toString(16).toUpperCase().padStart(4, "0")} ' /proc/net/tcp; do sleep 0.01; done; exec "$@"`
  fs.writeFileSync(start, `#!/bin/sh\nexec bwrap ${[...box(path.dirname(program), own, place.wayOut), "--", "/bin/sh", "-c", inside, "_", program].map(quote).join(" ")} "$@"\n`, { mode: 0o700 })
  try {
    return await chromium.launchPersistentContext(path.join(own, "data"), {
      executablePath: start, headless: true, chromiumSandbox: true, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }, timeout: 30_000,
      viewport: { width: 1280, height: 800 }, acceptDownloads: false,
      args: [`--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>", "--disable-quic", "--webrtc-ip-handling-policy=disable_non_proxied_udp"],
    })
  } catch (e) {
    throw new NoBrowser(/sandbox/i.test((e as Error).message) ? "Chromium's own sandbox doesn't start on this computer." : "Chromium didn't start.", { cause: e })
  } finally { fs.rmSync(outside, { recursive: true, force: true }) }
}
