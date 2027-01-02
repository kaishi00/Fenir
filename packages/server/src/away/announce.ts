// Says on the home's network that there is a Fenir here, so that an app finds it
// without an address. What it says isn't secret and lets nobody in.
import { spawn } from "node:child_process"
import type { Socket } from "node:net"
import os from "node:os"

/** `fresh`: nobody has set it up yet. */
export type Announced = { key: string; port: number; fresh: boolean }
/** Says it until what it gives is called, or until it can't any more, which is `failed`. */
export type Announce = (x: Announced, failed: (e: Error) => void) => () => void

/** Runs a program until its stdin ends, which it does too when Fenir is killed. */
export function withUs(program: string, args: string[]) {
  const p = spawn("/bin/sh", ["-c", 'exec 3<&0; "$@" & p=$!; { cat <&3 > /dev/null; kill $p; } & wait $p', "sh", program, ...args], { stdio: ["pipe", "ignore", "ignore"] })
  p.stdin.on("error", () => {})
  ;(p.stdin as Socket).unref()
  p.unref()
  return p
}

export const announce: Announce = ({ key, port, fresh }, failed) => {
  const name = `Fenir ${key.slice(0, 8)}`, txt = { key, name: os.hostname().replace(/\.local$/, ""), ...(fresh ? { fresh: "1" } : {}) }
  let over = false, end = () => {}
  const wrong = (e: Error) => { if (!over) failed(e) }
  // A Mac has its own announcer on that port, and only what goes through it is heard there.
  if (process.platform === "darwin") {
    const p = withUs("/usr/bin/dns-sd", ["-R", name, "_fenir._udp", "local", String(port), ...Object.entries(txt).map(([k, v]) => `${k}=${v}`)]).on("error", wrong).on("exit", () => wrong(new Error("dns-sd ended")))
    end = () => { p.stdin.end() }
  } else import("bonjour-service").then(({ Bonjour }) => {
    if (over) return
    const all = new Bonjour({}, wrong)
    // It hands on only some of what goes wrong. The rest would end Fenir.
    ;(all as unknown as { server: { mdns: NodeJS.EventEmitter } }).server.mdns.on("error", wrong)
    // Apple's devices look for an address only at a name in .local. The computer's own can have other characters, and may be announced
    // by its system already, which Fenir would take back when it ends.
    all.publish({ name, type: "fenir", protocol: "udp", port, txt, host: `fenir-${key.slice(0, 8)}.local` })
    end = () => { all.unpublishAll(() => all.destroy()) }
  }).catch(wrong)
  return () => { over = true; end() }
}
