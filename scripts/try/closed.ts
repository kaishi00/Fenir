import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ownFolders } from "../../packages/runner/src/containment.ts"
let bad = 0, n = 0
const end = Date.now() + 240_000
for (; Date.now() < end && n < 400; n++) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "fenir-"))), closed = path.join(dir, "closed"), work = path.join(closed, "work")
  fs.mkdirSync(work, { recursive: true })
  const first = execFileSync("icacls", [closed, "/deny", "*S-1-1-0:(OI)(CI)F"], { encoding: "utf8" })
  const r = spawnSync("powershell", ["-NoProfile", "-Command", `${ownFolders(work, path.join(dir, "home"), dir)}\n'ran'; (Get-Location).Path`], { encoding: "utf8" })
  if (r.status !== 1) {
    bad++
    const acl = (p: string) => { const a = spawnSync("icacls", [p], { encoding: "utf8" }); return a.stdout + a.stderr }
    if (bad < 6) console.log(`#${n} at ${new Date().toISOString()} status ${r.status}\nout: ${r.stdout}\nerr: ${r.stderr}\nicacls said: ${first}\nclosed: ${acl(closed)}\nwork: ${acl(work)}\ndir: ${acl(dir)}\nabove: ${acl(path.dirname(dir))}`)
  }
  execFileSync("icacls", [closed, "/remove:d", "*S-1-1-0"])
}
console.log(`RESULT ${process.env.TEMP}: ${bad} of ${n} went wrong`)
