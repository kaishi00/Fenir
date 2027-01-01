// The computer the server is on. It runs commands for the owner without being paired: the server makes a
// runner for it, starts it and ends with it. What a command does goes on meanwhile, and the next one finds it.
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Pairing } from "./pairing.ts"
import type { Server } from "./storage.ts"

const main = path.join(import.meta.dirname, "..", "..", "runner", "src", "main.ts")
const longestWaitMs = 60_000

export function openLocal(server: Server, pairing: Pairing) {
  const dir = path.resolve(server.dir, "runner"), identity = path.join(dir, "identity.json")
  let child: ChildProcess | undefined, timer: NodeJS.Timeout | undefined, waitMs = 1000, closed = false

  function run(): void {
    const begun = Date.now()
    // Apart from the server's own group, so that Ctrl+C in a terminal doesn't end the commands too. It ends when the line to the server does.
    const p = child = spawn(process.execPath, [main, "run", "--dir", dir], { detached: true, windowsHide: true, stdio: ["ignore", "inherit", "inherit", "ipc"] })
    p.unref()
    p.channel?.unref()
    let over = false
    const again = () => {
      if (over || closed) return
      over = true
      if (Date.now() - begun > longestWaitMs) waitMs = 1000
      console.error(`Commands on this computer stopped working. Trying again in ${waitMs / 1000} s`)
      timer = setTimeout(run, waitMs)
      timer.unref()
      waitMs = Math.min(waitMs * 2, longestWaitMs)
    }
    p.on("error", again)
    p.on("exit", again)
  }

  return {
    /** `address`: where the server answers on this computer. */
    start(owner: string, address: string): void {
      if (child || closed) return
      const { secret } = pairing.local(owner, os.hostname(), process.platform)
      if (!secret) return
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      // Beside it first, since a runner may be reading it.
      fs.writeFileSync(`${identity}.new`, JSON.stringify({ address, secret, server: path.resolve(server.dir) }), { mode: 0o600 })
      fs.renameSync(`${identity}.new`, identity)
      run()
    },
    close(): void {
      closed = true
      clearTimeout(timer)
      if (child?.connected) child.disconnect()
    },
  }
}
