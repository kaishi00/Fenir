// One person's share of a computer that several use, so that one can't take all
// of its memory from the others. On Linux, where the system handed the runner
// its own part of the control groups (scripts/setup/server.sh). Elsewhere, and
// with an older systemd, only the limit for everyone together holds.
import fs from "node:fs"
import path from "node:path"
import { usualPortion, type Portion } from "@fenir/protocol"

/** `lines`: /proc/self/cgroup. The part that belongs to the runner, or undefined if it has none of its own. */
export function ownPart(lines: string, root = "/sys/fs/cgroup"): string | undefined {
  const at = /^0::(\/.+\/.+)$/m.exec(lines)?.[1]
  return at && /^(runner|person-[\w-]+)$/.test(path.posix.basename(at)) ? path.posix.join(root, path.posix.dirname(at)) : undefined
}

/** Puts a process, and what it starts from then on, into this person's share. Says whether it could. */
export function takeShare(space: string, { memory, processes }: Pick<Portion, "memory" | "processes"> = usualPortion, pid = process.pid, part = process.platform === "linux" ? ownPart(fs.readFileSync("/proc/self/cgroup", "utf8")) : undefined): boolean {
  if (!part) return false
  try {
    const mine = path.join(part, `person-${space}`), all = fs.readFileSync(path.join(part, "memory.max"), "utf8").trim()
    fs.writeFileSync(path.join(part, "cgroup.subtree_control"), "+memory +pids")
    fs.mkdirSync(mine, { recursive: true })
    if (all !== "max") fs.writeFileSync(path.join(mine, "memory.max"), memory === null ? "max" : String(Math.floor(Number(all) * memory / 100)))
    fs.writeFileSync(path.join(mine, "pids.max"), processes === null ? "max" : String(processes))
    fs.writeFileSync(path.join(mine, "cgroup.procs"), String(pid))
    return true
  } catch { return false }
}
