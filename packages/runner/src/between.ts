// Between SSH and a machine without an ordinary shell. SSH gets such a command with its start and sends it as soon as the machine
// lets it in. So it connects only to this process, which holds back what it sends from then on until someone here says that it may.
// It is all encrypted, but SSH writes into its log what it sends before it sends it. What the log doesn't show to be from before it
// was let in waits too, such as with a full disk. Without this process there is no connection.
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { Duplex } from "node:stream"
import { startSsh } from "./ssh.ts"

type Said = { host: string; port: string; user: string; jump?: string; command?: string; /** Its `command` gives SSH a connected socket, and ends. */ handsOver?: true; keep: string[] }
/** What the owner's settings say about a name, as `ssh -G` prints it. SSH is told another address here, so it also gets what was set for the real one. */
export function settingsOf(said: string): Said {
  const all = said.split("\n").map((l) => /^(\S+) (.*?)\r?$/.exec(l)).filter((l) => l !== null), one = (name: string) => all.find((l) => l[1] === name)?.[2]
  const host = one("hostname") ?? "", port = one("port") ?? "22", user = one("user") ?? "", real = (s: string) => s.replace(/%[hp]/g, (x) => (x === "%h" ? host : port))
  const jump = one("proxyjump"), command = one("proxycommand"), paths = /^(identityfile|certificatefile|identityagent|pkcs11provider)$/
  return {
    host, port, user, ...(jump && jump !== "none" ? { jump } : {}), ...(command && command !== "none" ? { command, ...(one("proxyusefdpass") === "yes" ? { handsOver: true as const } : {}) } : {}),
    keep: all.flatMap(([, name, v]) => (paths.test(name!) ? [`${name}=${v === "none" ? v : `"${real(v!)}"`}`]
      : /^(user|identitiesonly|ciphers|macs|kexalgorithms|hostkeyalgorithms|pubkeyaccepted(algorithms|keytypes)|requiredrsasize|compression)$/.test(name!) ? [`${name}=${v}`] : [])),
  }
}
/** The way to the machine that SSH itself would take. */
function reach({ host, port, user, jump, command }: Said, name: string): Duplex {
  if (!jump && !command) return net.connect({ host, port: Number(port), noDelay: true })
  const hops = jump?.split(",") ?? [], last = hops.pop()
  const through = command ? spawn(command.replace(/%[hpnr%]/g, (x) => ({ "%h": host, "%p": port, "%n": name, "%r": user })[x] ?? "%"), { shell: true, stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
    : spawn("ssh", ["-o", "BatchMode=yes", "-o", "ClearAllForwardings=yes", ...(hops.length ? ["-J", hops.join(",")] : []), "-W", `[${host}]:${port}`, "--", last!.startsWith("ssh://") ? last! : `ssh://${last}`], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true })
  const way = Duplex.from({ writable: through.stdin, readable: through.stdout } as unknown as NodeJS.ReadableStream) // its types don't know of a pair
  through.on("error", () => way.destroy())
  way.on("close", () => through.kill())
  return way
}

/** Asks whether the command may begin, and fails if it may not. `lost`: whether the connection it is about is gone, so that nobody waits any more. */
type May = (lost: () => boolean) => Promise<void>
type Line = {
  /** For `sshTo`, once `open` gave true. Another identity than the machine's own counts here too. */
  set: string[]
  /** Whether SSH can be started with the command now. */
  open(over: () => boolean): Promise<boolean>
  /** Whether something went to the machine that can have been the command. */
  past(): boolean
  close(): void
}
/** Only SSH itself can take a socket that is handed over. So one connects without a command, and the one with the command goes through that,
    after the answer. If that connection is gone by then, it has no other way. Windows knows neither. */
function through(log: string, may: May, to: (set: string[]) => string[]): Line {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fenir-")), at = path.join(dir, "s"), first = startSsh(["-N", "-E", log, ...to(["LogLevel=DEBUG1", "ControlMaster=yes", `ControlPath="${at}"`])]) // a short path, since a longer one can't be a socket
  let past = false, ended = false
  for (const e of ["error", "exit"]) first.on(e, () => { ended = true })
  first.stdout!.resume()
  first.stderr!.resume()
  return {
    set: ["LogLevel=DEBUG1", `ControlPath="${at}"`, "ProxyCommand=false", "ProxyUseFdpass=no"],
    async open(over) {
      while (!ended && !over() && !fs.existsSync(at)) await new Promise((r) => setTimeout(r, 50)) // it is there once the machine let it in
      if (!ended && !over()) await may(() => ended).then(() => { past = !ended }, () => {})
      return past
    },
    past: () => past,
    close(): void { first.kill(); fs.rmSync(dir, { recursive: true, force: true }) },
  }
}

/** `log`: where SSH writes at LogLevel=DEBUG3. `to`: the arguments for SSH with what is set. */
export async function between(said: Said, name: string, log: string, may: May, to: (set: string[]) => string[]): Promise<Line> {
  if (said.handsOver) return through(log, may, to)
  const server = net.createServer({ noDelay: true })
  let past = false, closed = false, ends = () => {}
  server.once("connection", (from) => {
    server.close() // SSH connects once
    const to = reach(said, name)
    ends = () => { from.destroy(); to.destroy() }
    if (closed) return ends()
    for (const s of [from, to]) { s.on("error", ends); s.on("close", ends) }
    let answered = false, seen = 0, open = false, first = true
    to.on("data", () => { answered = true }) // before the pipe, so that it is known before SSH can read it
    to.pipe(from)
    /** Whether the log shows that what SSH just sent is from before it was let in. */
    const before = (): boolean | undefined => {
      let text = ""
      try { text = fs.readFileSync(log, "utf8") } catch { /* then nothing is shown */ }
      const sent = [...text.matchAll(/send packet: type (\d+)/g)].map((m) => Number(m[1])), more = sent.length > seen
      seen = sent.length
      if (/^(debug\d: )?Authenticat(ed to|ion succeeded)/m.test(text) || sent.some((n) => n >= 80)) return false // from 80 on are those of a connection that was let in
      if (!more && answered) return undefined // the machine may have let it in with that
      answered = false
      return true
    }
    void (async () => {
      for await (const piece of from as AsyncIterable<Buffer>) {
        const early: boolean | undefined = open ? false : before() ?? (first && piece.toString("latin1").startsWith("SSH-2.0-") && piece.indexOf(10) === piece.length - 1 ? true : undefined)
        first = false
        if (early) past = false
        else if (!open) {
          await may(() => from.destroyed)
          open = early === false
          past = true
        }
        if (!to.write(piece)) await once(to, "drain")
      }
      to.end()
    })().catch(ends)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  return {
    set: ["LogLevel=DEBUG3", "HostName=127.0.0.1", `Port=${(server.address() as net.AddressInfo).port}`, "ProxyCommand=none", "ProxyJump=none", "NoHostAuthenticationForLocalhost=no", "CanonicalizeHostname=no", ...said.keep],
    open: async () => true,
    past: () => past,
    close(): void { closed = true; server.close(); ends() },
  }
}
