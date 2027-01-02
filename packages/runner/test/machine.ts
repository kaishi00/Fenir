// Another machine to reach over SSH: a real SSH server of this account's own, with a home
// folder of its own, behind a connection that a test can cut.
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import type { TestContext } from "node:test"
import type { MachineAt } from "@fenir/protocol"
import { folder } from "./helpers.ts"

const sshd = ["/usr/sbin/sshd", "/usr/bin/sshd"].find((f) => fs.existsSync(f))
/** Why there can't be one here. */
export const noMachine = process.platform === "win32" || !sshd ? "This computer has no SSH server to try it with" : false

const hostKey = (dir: string, name: string) => {
  const file = path.join(dir, name)
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", file])
  return { file, key: fs.readFileSync(`${file}.pub`, "utf8").trim().split(" ").slice(0, 2).join(" ") }
}

/** `shell`: what answers in place of an ordinary shell. */
export async function machine(t: Pick<TestContext, "after">, o: { shell?: string } = {}) {
  const dir = folder(t as TestContext), home = path.join(dir, "home"), config = path.join(dir, "sshd_config"), allowed = path.join(dir, "allowed")
  fs.mkdirSync(home)
  fs.writeFileSync(allowed, "")
  if (process.getuid?.() === 0) fs.mkdirSync("/run/sshd", { recursive: true })
  let own = hostKey(dir, "first"), server: ReturnType<typeof spawn> | undefined
  let inside = 0

  /** Another test that runs beside this one can take the port in between. Then that one answers and not SSH, so another port is tried. */
  async function start(): Promise<void> {
    for (let i = 0; !await startAt(); i++) if (i > 20) throw new Error("The SSH server didn't start")
  }
  async function startAt(): Promise<boolean> {
    const free = net.createServer().listen(0, "127.0.0.1")
    await once(free, "listening")
    inside = (free.address() as net.AddressInfo).port
    await new Promise((r) => free.close(r))
    fs.writeFileSync(config, [`ListenAddress 127.0.0.1:${inside}`, `HostKey ${own.file}`, `AuthorizedKeysFile ${allowed}`, "StrictModes no", "UsePAM no", "PasswordAuthentication no", "KbdInteractiveAuthentication no", "PermitRootLogin yes", "PidFile none", `SetEnv HOME=${home}`, ...(o.shell ? [`ForceCommand ${o.shell}`] : [])].join("\n"))
    server = spawn(sshd!, ["-D", "-e", "-f", config], { stdio: "ignore" })
    const mine = server, over = once(mine, "exit").then(() => false)
    while (mine.exitCode === null && mine.signalCode === null) {
      const s = net.connect(inside, "127.0.0.1"), says = await Promise.race([once(s, "data").then(([d]) => String(d).startsWith("SSH-"), () => false), over])
      s.destroy()
      if (says) return true
      await new Promise((r) => setTimeout(r, 50))
    }
    return false
  }
  const halt = async () => { if (server && server.exitCode === null && server.signalCode === null) { const over = once(server, "exit"); server.kill("SIGKILL"); await over } }

  const open = new Set<net.Socket>()
  let reachable = true, met = 0, held: (() => void)[] | undefined
  const line = net.createServer((from) => {
    met++
    if (!reachable) return void from.destroy()
    const to = net.connect(inside, "127.0.0.1")
    for (const s of [from, to]) { open.add(s); s.on("error", () => {}); s.on("close", () => { open.delete(s); from.destroy(); to.destroy() }) }
    const join = () => { from.pipe(to).pipe(from) }
    if (held) held.push(join)
    else join()
  }).listen(0, "127.0.0.1")
  await once(line, "listening")
  await start()
  const port = (line.address() as net.AddressInfo).port
  const cut = () => { for (const s of open) s.destroy() }
  t.after(async () => { cut(); line.close(); await halt() })
  return {
    home, port, user: os.userInfo().username,
    get key() { return own.key },
    /** How a command names it. */
    at: (name = "nas"): MachineAt => ({ name, host: "127.0.0.1", port, user: os.userInfo().username, key: own.key }),
    /** Lets in who has this key. */
    let: (line: string) => fs.writeFileSync(allowed, `${line}\n`),
    /** Every connection to it is lost, and with `for good` it can't be reached until it is `back`. */
    cut(forGood = false): void { reachable = !forGood; cut() },
    back(): void { reachable = true },
    /** It answers who comes now only once what this gives is called. */
    hold(): () => void { const all = held = [] as (() => void)[]; return () => { held = undefined; for (const join of all) join() } },
    /** The connections that there are stay open, and nothing comes through them any more. */
    stall(): void { for (const s of open) { s.unpipe(); s.pause() } },
    /** How often someone tried to reach it. */
    met: () => met,
    /** How many connections there are now. */
    open: () => open.size,
    /** It was set up again: another key. */
    async other(): Promise<void> { cut(); await halt(); own = hostKey(dir, "second"); await start() },
    /** The folder of a command there. */
    folder: (id: string) => path.join(home, ".fenir", "commands", id),
  }
}
