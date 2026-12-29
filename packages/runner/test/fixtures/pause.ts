// Loaded into the runner and its holders with --import. It freezes one of them
// at the exact point the test names, so the test can kill it there, and writes
// down each holder's process id. "preparing" goes on once a file named "resume" is there.
import fs from "node:fs"
import path from "node:path"

const point = process.env.FENIR_TEST_PAUSE
const script = path.basename(process.argv[1] ?? "")
const ours = path.basename(path.dirname(process.argv[1] ?? "")) === "src"

function freeze(folder: string) {
  fs.writeFileSync(path.join(folder, "paused"), "")
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
}
if (ours && (script === "holder.ts" || script === "main.ts")) {
  if (script === "holder.ts") fs.writeFileSync(path.join(process.argv[2]!, "holder.pid"), String(process.pid))
  if (point === "preparing" && script === "holder.ts") {
    const { SandboxManager } = await import("@anthropic-ai/sandbox-runtime")
    const initialize = SandboxManager.initialize
    SandboxManager.initialize = async (...rest) => {
      const at = process.argv[2]!
      fs.writeFileSync(path.join(at, "paused"), "")
      while (!fs.existsSync(path.join(at, "resume"))) await new Promise((r) => setTimeout(r, 50))
      return initialize(...rest)
    }
  }
  const link = fs.linkSync
  fs.linkSync = (from, to) => {
    const name = path.basename(String(to)), folder = path.dirname(String(to))
    if (point === "before-save" && script === "holder.ts" && name === "end.json") freeze(folder)
    if (point === "before-claim" && script === "holder.ts" && name === "claim.json") freeze(folder)
    link(from, to)
    if (point === "after-claim" && name === "claim.json") freeze(folder)
    if (point === "after-receive" && name === "order.json") freeze(folder)
  }
}
