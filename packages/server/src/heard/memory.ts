// How much memory this computer could give another program right now, in bytes.
import { execFileSync } from "node:child_process"

/** A Mac keeps what was used before for as long as nobody needs the room, and Node counts only what nothing was ever in. `said`: what its program vm_stat prints. */
export function freeOnMac(said: string): number {
  const size = Number(/page size of (\d+) bytes/.exec(said)?.[1]), pages = ["free", "speculative", "inactive"].map((k) => Number(new RegExp(`^Pages ${k}:\\s+(\\d+)`, "m").exec(said)?.[1]))
  return size * pages.reduce((a, b) => a + b)
}
export function freeMemory(): number {
  if (process.platform === "darwin") try {
    const n = freeOnMac(execFileSync("/usr/bin/vm_stat", { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] }))
    if (Number.isFinite(n)) return n
  } catch { /* then as Node counts it */ }
  return process.availableMemory()
}
