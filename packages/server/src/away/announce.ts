// Says on the home's network that there is a Fenir here, so that an app finds it
// without an address. What it says isn't secret and lets nobody in.
import { spawn } from "node:child_process"
import os from "node:os"

/** `fresh`: nobody has set it up yet. */
export type Announced = { key: string; port: number; fresh: boolean }
/** Says it until what it gives is called. */
export type Announce = (x: Announced) => () => void

export const announce: Announce = ({ key, port, fresh }) => {
  const name = `Fenir ${key.slice(0, 8)}`, txt = { key, name: os.hostname().replace(/\.local$/, ""), ...(fresh ? { fresh: "1" } : {}) }
  const failed = (e: Error) => console.error(`Apps can't find Fenir by themselves on this network: ${e.message}`)
  // A Mac has its own announcer on that port, and only what goes through it is heard there.
  if (process.platform === "darwin") {
    const p = spawn("/usr/bin/dns-sd", ["-R", name, "_fenir._udp", "local", String(port), ...Object.entries(txt).map(([k, v]) => `${k}=${v}`)], { stdio: "ignore" }).on("error", failed)
    p.unref()
    return () => { p.kill() }
  }
  let over = false, end = () => {}
  import("bonjour-service").then(({ Bonjour }) => {
    if (over) return
    const all = new Bonjour({}, failed)
    all.publish({ name, type: "fenir", protocol: "udp", port, txt })
    end = () => { all.unpublishAll(() => all.destroy()) }
  }).catch(failed)
  return () => { over = true; end() }
}
