// SSH runs this on Fenir's computer once a machine let it in, and sends the command only when this ends. It waits until `send` is in
// its folder. Without the folder nobody is there any more. Run as: node gate.ts <its folder> <process number of who waits for it>
import fs from "node:fs"
import path from "node:path"

const [dir, holder] = process.argv.slice(2) as [string, string]
const there = (pid: number) => { try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM" } }
try { fs.writeFileSync(path.join(dir, "met"), "") } catch { /* no room: then it waits until SSH is ended */ }
for (;;) {
  if (fs.existsSync(path.join(dir, "send")) || !fs.existsSync(dir)) break
  if (!there(Number(holder))) { // nobody can say any more that it may begin, so SSH ends before this does
    let ssh: number | undefined
    try { ssh = Number(fs.readFileSync(path.join(dir, "ssh"), "utf8")); process.kill(ssh, "SIGKILL") } catch { /* it ended, or nobody knows which it is, and then it stays as it is */ }
    while (ssh === undefined || there(ssh)) await new Promise((r) => setTimeout(r, 50))
    break
  }
  await new Promise((r) => setTimeout(r, 50))
}
