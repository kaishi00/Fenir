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
import { setTimeout as pause } from "node:timers/promises"
import { promisify } from "node:util"
import { chromium, selectors, type BrowserContext, type ConnectOverCDPTransport } from "playwright-core"
import { NoBrowser, type Place } from "./place.ts"
import type { Like } from "./state.ts"
import { placesIn } from "./secrets.ts"

export type { BrowserContext, CDPSession, Dialog, Download, Frame, Locator, Page, Request, Response } from "playwright-core"

/** How a picture's covered places are found. It runs beside the page's own scripts, which can't see or change it. */
let placed: Promise<void> | undefined
const places = () => placed ??= selectors.register("fenir-at", placesIn, { contentScript: true })
const names = new WeakMap<BrowserContext, string>()
let joined = 0
/** What finds them there. Playwright tells pages that it joined only what is registered after that, and takes each name once. */
export const placesOf = (context: BrowserContext): string => names.get(context) ?? "fenir-at"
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
    ...["data", "home", "downloads"].flatMap((d) => ["--bind", path.join(own, d), path.join(own, d)]), "--ro-bind", wayOut, "/run/way-out",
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

/** Why no browser can run here, if none can. */
export const cannot = async (place: Place, program = process.env.FENIR_CHROMIUM ?? chromium.executablePath()): Promise<string | undefined> => await place.check() ?? await checkBox(program)

/** Pages that run already, as in Fenir's app. `over`: how they are driven. `downloads`: where what they offer arrives. */
export async function joinPages(over: ConnectOverCDPTransport, downloads: string): Promise<BrowserContext> {
  // They are a person's real pages, so nothing about them is pretended.
  const browser = await chromium.connectOverCDP(over, { artifactsDir: downloads, isLocal: true, noDefaults: true }), [context] = browser.contexts()
  if (!context) throw new NoBrowser("The app's browser didn't start.")
  // Every browser that is open is told, one after the other, and one that is just ending stops that. It is told no more once it has.
  for (;;) {
    const name = `fenir-at-${++joined}`
    try { await selectors.register(name, placesIn, { contentScript: true }) } catch (e) {
      if (!/closed/.test((e as Error).message) || !browser.isConnected()) throw e
      await pause(20)
      continue
    }
    names.set(context, name)
    return context
  }
}

/** How many dots Chromium draws for each pixel of a page, along each side, so that a live picture can be as sharp as most screens. Pages don't know of it. While nobody watches it costs about 5 MB a browser. */
export const dense = 2

/** `own`: the folder of this one profile. */
export async function startChromium(place: Place & { wayOut: string }, own: string, { program = process.env.FENIR_CHROMIUM ?? chromium.executablePath(), anew = false, like }: { program?: string; /** What was in it before goes. */ anew?: boolean; like?: Like | undefined } = {}): Promise<BrowserContext> {
  const why = await cannot(place, program)
  if (why) throw new NoBrowser(why)
  // A filter that ended can leave its socket behind.
  const filter = net.connect(place.wayOut)
  const there = await once(filter, "connect", { signal: AbortSignal.timeout(3000) }).then(() => true, () => false)
  filter.destroy()
  if (!there) throw new NoBrowser("The filter that keeps the home network closed isn't running.")
  fs.rmSync(path.join(own, "downloads"), { recursive: true, force: true }) // what nobody took before it was stopped
  if (anew) fs.rmSync(path.join(own, "data"), { recursive: true, force: true })
  for (const d of ["data", "home", "downloads"]) fs.mkdirSync(path.join(own, d), { recursive: true, mode: 0o700 })
  // Left behind by one that was killed. Only one runs with this profile, and in a box the number in it could belong to anyone.
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) fs.rmSync(path.join(own, "data", f), { force: true })
  // Not in the person's folder, since it runs outside the box.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-browser-")), start = path.join(outside, "start.sh")
  const inside = `socat TCP-LISTEN:${port},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/run/way-out & until grep -q ':${port.toString(16).toUpperCase().padStart(4, "0")} ' /proc/net/tcp; do sleep 0.01; done; exec "$@"`
  fs.writeFileSync(start, `#!/bin/sh\nexec bwrap ${[...box(path.dirname(program), own, place.wayOut), "--", "/bin/sh", "-c", inside, "_", program].map(quote).join(" ")} "$@"\n`, { mode: 0o700 })
  try {
    await places()
    return await chromium.launchPersistentContext(path.join(own, "data"), {
      executablePath: start, headless: true, chromiumSandbox: true, env: { PATH: process.env.PATH ?? "/usr/bin:/bin" }, timeout: 30_000,
      ...(like ? { userAgent: like.agent, timezoneId: like.zone, locale: like.language.split(",")[0]! } : {}),
      viewport: { width: 1280, height: 800 }, acceptDownloads: true, downloadsPath: path.join(own, "downloads"),
      args: [`--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>", "--disable-quic", "--webrtc-ip-handling-policy=disable_non_proxied_udp", `--force-device-scale-factor=${dense}`],
    })
  } catch (e) {
    throw new NoBrowser(/sandbox/i.test((e as Error).message) ? "Chromium's own sandbox doesn't start on this computer." : "Chromium didn't start.", { cause: e })
  } finally { fs.rmSync(outside, { recursive: true, force: true }) }
}
